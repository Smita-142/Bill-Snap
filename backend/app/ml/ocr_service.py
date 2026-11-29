import asyncio
import gc
import io
import logging
import os
import sys
import threading
import time
from pathlib import Path
from typing import Any

# Ensure reliable CPU execution for PaddleX on Windows
os.environ["PADDLE_PDX_ENABLE_MKLDNN_BYDEFAULT"] = "False"
os.environ["PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK"] = "True"

import numpy as np
from PIL import Image, ImageOps

from app.ml.bill_classifier import extract_bill_fields, load_config, score_bill_text
from app.ml.classifier import BillClassifier
from app.ml.extraction_service import extract_fields
from app.ml.image_preprocessing import preprocess_for_ocr, preprocess_image

logger = logging.getLogger(__name__)

_reader: Any | None = None
_reader_lock = threading.RLock()
_inference_lock = threading.Lock()
_loop_semaphores: dict[int, asyncio.Semaphore] = {}
_default_classifier = BillClassifier()


def _get_ocr_semaphore() -> asyncio.Semaphore:
    loop = asyncio.get_running_loop()
    loop_id = id(loop)
    sem = _loop_semaphores.get(loop_id)
    if sem is None:
        sem = asyncio.Semaphore(1)
        _loop_semaphores[loop_id] = sem
    return sem


class OCRServiceError(RuntimeError):
    """Raised when the OCR engine or its model files cannot be used."""


def _init_paddleocr(ocr_cfg: dict[str, Any], lang: str, use_angle_cls: bool):
    try:
        from paddleocr import PaddleOCR
    except ImportError as error:
        logger.exception("ocr.engine.import_failed engine=PaddleOCR")
        raise OCRServiceError(
            "No OCR engine is installed. Install rapidocr-onnxruntime or paddleocr and retry."
        ) from error

    ocr_version = ocr_cfg.get("ocr_version", "PP-OCRv4")
    use_unwarping = bool(ocr_cfg.get("use_doc_unwarping", False))
    use_doc_ori = bool(ocr_cfg.get("use_doc_orientation_classify", False))
    rec_batch_size = int(ocr_cfg.get("text_recognition_batch_size", 16))

    init_kwargs: dict[str, Any] = {
        "lang": lang,
        "ocr_version": ocr_version,
        "use_doc_unwarping": use_unwarping,
        "use_doc_orientation_classify": use_doc_ori,
        "text_recognition_batch_size": rec_batch_size,
    }
    try:
        return PaddleOCR(use_textline_orientation=use_angle_cls, **init_kwargs)
    except (TypeError, ValueError):
        try:
            return PaddleOCR(use_angle_cls=use_angle_cls, **init_kwargs)
        except (TypeError, ValueError):
            return PaddleOCR(use_angle_cls=use_angle_cls, lang=lang)


def _get_reader():
    """Initializes and returns the singleton OCR engine instance (loaded once)."""
    global _reader
    with _reader_lock:
        if _reader is None:
            init_start = time.perf_counter()
            logger.info("ocr.engine.init_started")
            config = load_config()
            ocr_cfg = config.get("ocr", {})
            lang = ocr_cfg.get("language", "en")
            use_angle_cls = bool(ocr_cfg.get("use_angle_cls", True))
            force_paddle = "paddleocr" in sys.modules or os.getenv("OCR_ENGINE", "").lower() == "paddleocr"

            try:
                if not force_paddle:
                    try:
                        from rapidocr_onnxruntime import RapidOCR

                        _reader = RapidOCR(
                            use_det=True,
                            use_cls=False,
                            use_rec=True,
                            intra_op_num_threads=1,
                            inter_op_num_threads=1,
                            det_intra_op_num_threads=1,
                            det_inter_op_num_threads=1,
                            rec_intra_op_num_threads=1,
                            rec_inter_op_num_threads=1,
                        )
                        init_ms = round((time.perf_counter() - init_start) * 1000, 2)
                        logger.info("ocr.engine.initialized engine=RapidOCR lang=%s init_ms=%.2f", lang, init_ms)
                        return _reader
                    except ImportError:
                        logger.info("ocr.engine.rapidocr_unavailable fallback=PaddleOCR")

                _reader = _init_paddleocr(ocr_cfg, lang, use_angle_cls)
                init_ms = round((time.perf_counter() - init_start) * 1000, 2)
                logger.info("ocr.engine.initialized engine=PaddleOCR lang=%s init_ms=%.2f", lang, init_ms)
            except OCRServiceError:
                raise
            except Exception as error:
                logger.exception("ocr.engine.init_failed")
                raise OCRServiceError(
                    f"OCR engine could not initialize its models: {error}"
                ) from error
        return _reader


def _image_array(image_bytes: bytes) -> np.ndarray:
    with Image.open(io.BytesIO(image_bytes)) as source:
        image = ImageOps.exif_transpose(source).convert("RGB")
        return np.asarray(image)


def _recognize_with_reader(reader: Any, img_arr: np.ndarray) -> tuple[list[dict], float]:
    """Runs OCR inference on an RGB numpy image using the reader, handling 3.x predict, 2.x ocr, or mock readtext."""
    t_start = time.perf_counter()
    lines = []

    # 1. Mock support: if reader has readtext (for backwards test mocks)
    if hasattr(reader, "readtext"):
        raw_result = reader.readtext(img_arr, detail=1, paragraph=False)
        for box, text, confidence in raw_result:
            points = [[float(p[0]), float(p[1])] for p in box]
            lines.append(
                {
                    "text": str(text),
                    "bbox": points,
                    "confidence": max(0.0, min(1.0, float(confidence))),
                }
            )
    # 2. PaddleOCR 3.x predict() API
    elif hasattr(reader, "predict"):
        try:
            results = list(
                reader.predict(
                    img_arr,
                    use_doc_unwarping=False,
                    use_doc_orientation_classify=False,
                    use_textline_orientation=False,
                )
            )
        except TypeError:
            results = list(reader.predict(img_arr))
        for res in results:
            # 3.x dict-like result
            if isinstance(res, dict):
                rec_texts = res.get("rec_texts", [])
                rec_scores = res.get("rec_scores", [])
                rec_polys = res.get("rec_polys", [])
                for idx, text in enumerate(rec_texts):
                    score = float(rec_scores[idx]) if idx < len(rec_scores) else 0.8
                    poly = rec_polys[idx] if idx < len(rec_polys) else []
                    if hasattr(poly, "tolist"):
                        poly = poly.tolist()
                    points = [[float(p[0]), float(p[1])] for p in poly] if poly else []
                    lines.append(
                        {
                            "text": str(text),
                            "bbox": points,
                            "confidence": max(0.0, min(1.0, score)),
                        }
                    )
            # 2.x-style nested list from predict fallback
            elif isinstance(res, (list, tuple)):
                for item in res:
                    if isinstance(item, (list, tuple)) and len(item) >= 2:
                        box = item[0]
                        text_score = item[1]
                        text = str(text_score[0]) if isinstance(text_score, (list, tuple)) else str(text_score)
                        score = float(text_score[1]) if isinstance(text_score, (list, tuple)) and len(text_score) > 1 else 0.8
                        points = [[float(p[0]), float(p[1])] for p in box] if isinstance(box, (list, tuple)) else []
                        lines.append(
                            {
                                "text": text,
                                "bbox": points,
                                "confidence": max(0.0, min(1.0, score)),
                            }
                        )
    # 3. PaddleOCR 2.x ocr() API
    elif hasattr(reader, "ocr"):
        raw_result = reader.ocr(img_arr)
        if raw_result and isinstance(raw_result, list):
            page = raw_result[0] if isinstance(raw_result[0], list) else raw_result
            if page:
                for item in page:
                    if isinstance(item, (list, tuple)) and len(item) >= 2:
                        box = item[0]
                        text_score = item[1]
                        text = str(text_score[0]) if isinstance(text_score, (list, tuple)) else str(text_score)
                        score = float(text_score[1]) if isinstance(text_score, (list, tuple)) and len(text_score) > 1 else 0.8
                        points = [[float(p[0]), float(p[1])] for p in box] if isinstance(box, (list, tuple)) else []
                        lines.append(
                            {
                                "text": text,
                                "bbox": points,
                                "confidence": max(0.0, min(1.0, score)),
                            }
                        )
    # 4. RapidOCR ONNX Runtime callable API
    elif callable(reader):
        raw_result, _ = reader(img_arr)
        for item in raw_result or []:
            if isinstance(item, (list, tuple)) and len(item) >= 3:
                box, text, confidence = item[0], item[1], item[2]
                points = [[float(p[0]), float(p[1])] for p in box] if box else []
                lines.append(
                    {
                        "text": str(text),
                        "bbox": points,
                        "confidence": max(0.0, min(1.0, float(confidence))),
                    }
                )

    # Sort lines reading order: top-to-bottom, left-to-right
    lines.sort(
        key=lambda l: (
            min((p[1] for p in l["bbox"]), default=0),
            min((p[0] for p in l["bbox"]), default=0),
        )
    )
    ocr_time_ms = (time.perf_counter() - t_start) * 1000
    return lines, ocr_time_ms


def _extract_sync(image_bytes: bytes) -> dict:
    started = time.perf_counter()
    config = load_config()
    max_long_side = min(int(config.get("ocr", {}).get("max_long_side", 1600)), 1600)
    t_load_ms = 0.0

    # 1. Fast Preprocessing (RGB convert, resize longest side <= 1600, light contrast enhancement)
    t_prep_start = time.perf_counter()
    img_arr_prep, prep_steps = preprocess_for_ocr(
        image_bytes,
        max_long_side=max_long_side,
        enhance_contrast=True,
    )
    preprocessing_ms = (time.perf_counter() - t_prep_start) * 1000
    logger.info(
        "ocr.preprocessing.completed shape=%s steps=%s preprocessing_ms=%.2f",
        getattr(img_arr_prep, "shape", None),
        prep_steps,
        preprocessing_ms,
    )

    # 2. Singleton OCR Inference (serialized to prevent concurrent memory spikes)
    engine_name = "PaddleOCR"
    try:
        with _inference_lock:
            reader = _get_reader()
            if type(reader).__name__ == "RapidOCR":
                engine_name = "RapidOCR"
            lines, ocr_time_ms = _recognize_with_reader(reader, img_arr_prep)
    finally:
        del img_arr_prep
        gc.collect()

    # 4. Text post-processing
    t_post_start = time.perf_counter()
    full_text = "\n".join(l["text"] for l in lines)
    t_post_ms = (time.perf_counter() - t_post_start) * 1000
    logger.info(
        "ocr.extraction.completed lines=%d text_length=%d ocr_ms=%.2f",
        len(lines),
        len(full_text),
        ocr_time_ms,
    )

    # 5. Field extraction
    t_field_start = time.perf_counter()
    extraction = extract_fields(lines)
    fields = extraction.get("fields", {})
    # Augment with regex heuristic field extractor if missing
    heuristic_fields = extract_bill_fields(full_text, [l["text"] for l in lines])
    if fields.get("merchant_name", {}).get("value") is None and heuristic_fields.get("vendor_name"):
        fields["merchant_name"] = {
            "value": heuristic_fields["vendor_name"],
            "confidence": 0.75,
            "confidence_level": "medium",
            "uncertain": False,
            "reason": "Matched vendor name from top lines heuristic",
        }
    if fields.get("total_amount", {}).get("value") is None and heuristic_fields.get("total_amount") is not None:
        fields["total_amount"] = {
            "value": heuristic_fields["total_amount"],
            "confidence": 0.85,
            "confidence_level": "high",
            "uncertain": False,
            "reason": "Extracted total amount from bill keywords and patterns",
        }
    if fields.get("bill_date", {}).get("value") is None and heuristic_fields.get("bill_date"):
        fields["bill_date"] = {
            "value": heuristic_fields["bill_date"],
            "confidence": 0.8,
            "confidence_level": "high",
            "uncertain": False,
            "reason": "Extracted date pattern from bill text",
        }
    if heuristic_fields.get("bill_number"):
        fields["bill_number"] = {
            "value": heuristic_fields["bill_number"],
            "confidence": 0.8,
            "confidence_level": "high",
            "uncertain": False,
            "reason": "Matched bill/invoice number regex heuristic",
        }
    t_field_ms = (time.perf_counter() - t_field_start) * 1000

    # 6. Bill vs non-bill classification
    t_clf_start = time.perf_counter()
    # Keyword/pattern scoring
    bill_score_res = score_bill_text(full_text, config)
    # Comprehensive layout classification
    classification = _default_classifier.classify_image(image_bytes, lines, extraction=extraction)
    # Merge signals and scores
    classification["is_bill"] = bill_score_res["is_bill"]
    classification["keyword_pattern_score"] = bill_score_res["score"]
    classification["matched_signals"] = bill_score_res["matched_signals"]

    # When keyword & pattern analysis confirms a bill and image isn't non-bill (id/bank)
    if bill_score_res["is_bill"] and classification.get("document_type") not in {"identity_document", "bank_statement", "normal_photograph"}:
        if "pattern:gstin" in bill_score_res["matched_signals"] or "keyword:invoice" in bill_score_res["matched_signals"]:
            doc_type = "invoice"
        elif "keyword:receipt" in bill_score_res["matched_signals"]:
            doc_type = "receipt"
        else:
            doc_type = classification.get("document_type") if classification.get("document_type") in {"bill", "receipt", "invoice"} else "bill"
        classification["label"] = "bill"
        classification["status"] = "bill"
        classification["document_type"] = doc_type
        classification["confidence"] = max(classification.get("confidence", 0.0), bill_score_res["score"])
        classification["should_continue_ocr"] = True
        classification["should_continue_field_extraction"] = True
        classification["message"] = f"Valid {doc_type} detected with matched signals: {', '.join(bill_score_res['matched_signals'])}."
    elif not bill_score_res["is_bill"] and classification.get("label") != "bill":
        classification["should_continue_field_extraction"] = False
    t_clf_ms = (time.perf_counter() - t_clf_start) * 1000

    present_fields = [k for k, v in fields.items() if isinstance(v, dict) and v.get("value") is not None]
    logger.info(
        "ocr.classification.completed label=%s document_type=%s confidence=%.3f clf_ms=%.2f",
        classification.get("label"),
        classification.get("document_type"),
        float(classification.get("confidence") or 0.0),
        t_clf_ms,
    )
    logger.info(
        "ocr.fields.completed detected_fields=%s field_ms=%.2f",
        present_fields,
        t_field_ms,
    )

    # Overall OCR confidence
    confidence_values = [l["confidence"] for l in lines]
    ocr_confidence = sum(confidence_values) / len(confidence_values) if confidence_values else 0.0

    warnings = []
    warnings.extend(extraction.get("warnings", []))
    warnings.extend(classification.get("warnings", []))
    if classification.get("label") == "bill":
        for name in ("merchant_name", "bill_date", "total_amount"):
            field = fields.get(name)
            if field and field.get("uncertain"):
                warnings.append(f"Review the {name.replace('_', ' ')}; it could not be identified reliably.")

    total_time_ms = round((time.perf_counter() - started) * 1000, 2)
    timing_breakdown = {
        "image_loading_ms": round(t_load_ms, 2),
        "preprocessing_ms": round(preprocessing_ms, 2),
        "ocr_detection_recognition_ms": round(ocr_time_ms, 2),
        "text_post_processing_ms": round(t_post_ms, 2),
        "field_extraction_ms": round(t_field_ms, 2),
        "document_classification_ms": round(t_clf_ms, 2),
        "total_processing_ms": total_time_ms,
    }

    variant_info = {
        "text": full_text,
        "lines": lines,
        "fields": fields,
        "extraction_warnings": extraction.get("warnings", []),
        "classification": classification,
        "comparison_score": round(0.5 * ocr_confidence + 0.5 * min(len(full_text) / 100, 1.0), 4),
        "ocr_confidence": round(ocr_confidence, 4),
        "processing_time_ms": total_time_ms,
        "timing_breakdown": timing_breakdown,
    }

    gc.collect()

    return {
        "engine": engine_name,
        "languages": [config.get("ocr", {}).get("language", "en")],
        "text": full_text,
        "bounding_boxes": lines,
        "fields": fields,
        "classification": classification,
        "selected_variant": "preprocessed",
        "comparisons": {
            "raw": variant_info,
            "preprocessed": variant_info,
            "preprocessing_steps": prep_steps,
        },
        "warnings": list(dict.fromkeys(warnings)),
        "processing_time_ms": total_time_ms,
        "timing_breakdown": timing_breakdown,
    }


class OCRService:
    async def extract(self, image: bytes) -> dict:
        async with _get_ocr_semaphore():
            return await asyncio.to_thread(_extract_sync, image)


ocr_service = OCRService()
