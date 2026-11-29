import React, { useState } from 'react';
import { Check, ChevronDown, ChevronRight, Info } from 'lucide-react';

/**
 * Returns an inline style that applies a coloured left-border to a label based
 * on the OCR field's confidence level.  Used only in Variant B (Guided Review).
 *
 * Colour legend:
 *   Green  (#34D399) — high confidence, value present
 *   Amber  (#FBBF24) — medium or low confidence, or uncertain
 *   Red    (#FB7185) — not detected / missing value
 */
function confidenceStyle(ocrField) {
  if (
    !ocrField ||
    ocrField.value === null ||
    ocrField.value === undefined ||
    ocrField.value === ''
  ) {
    return {
      borderLeft: '3px solid #FB7185',
      paddingLeft: '10px',
      background: 'rgba(251,113,133,0.06)',
      borderRadius: '0 6px 6px 0',
    };
  }
  if (ocrField.uncertain || ocrField.confidence_level === 'low') {
    return {
      borderLeft: '3px solid #FBBF24',
      paddingLeft: '10px',
      background: 'rgba(251,191,36,0.06)',
      borderRadius: '0 6px 6px 0',
    };
  }
  if (ocrField.confidence_level === 'medium') {
    return {
      borderLeft: '3px solid #FBBF24',
      paddingLeft: '10px',
      background: 'rgba(251,191,36,0.03)',
      borderRadius: '0 6px 6px 0',
    };
  }
  return {
    borderLeft: '3px solid #34D399',
    paddingLeft: '10px',
    background: 'rgba(52,211,153,0.04)',
    borderRadius: '0 6px 6px 0',
  };
}

/** Returns a human-readable confidence note and an urgency flag for a given OCR field. */
function confidenceNote(ocrField) {
  if (
    !ocrField ||
    ocrField.value === null ||
    ocrField.value === undefined ||
    ocrField.value === ''
  ) {
    return { text: 'Not detected — please enter manually', urgent: true };
  }
  if (ocrField.uncertain || ocrField.confidence_level === 'low') {
    return { text: `${ocrField.confidence_level} confidence · please verify`, urgent: true };
  }
  return { text: `${ocrField.confidence_level} confidence`, urgent: false };
}

/**
 * Guided Bill Review — Variant B of the bill_privacy_flow experiment.
 *
 * Renders an improved bill review experience that:
 * - Highlights merchant name and total amount as the primary fields.
 * - Uses coloured borders to communicate OCR confidence at a glance.
 * - Surfaces a callout for fields that still need user input.
 * - Shows secondary (non-persisted) OCR fields in a collapsible disclosure.
 *
 * All form state, validation, and save logic are owned by the parent
 * BillDetails component and passed as props.  This component is entirely
 * presentational with respect to the bill-save workflow.
 *
 * Props:
 *   details          — current form field values (controlled)
 *   ocrFields        — raw OCR field objects with confidence metadata
 *   backendCategories — list of { id, name } category objects from the API
 *   update           — onChange handler (event => void)
 *   save             — onSubmit handler (event => void) — identical to control
 *   saving           — boolean, true while the API call is in-flight
 *   error            — validation or save error message string
 *   result           — the full OCR result object (for OCR-level warnings)
 *   onCancel         — called when the user clicks Cancel
 */
export default function GuidedBillReview({
  details,
  ocrFields,
  backendCategories,
  update,
  save,
  saving,
  error,
  result,
  onCancel,
}) {
  const [showSecondary, setShowSecondary] = useState(false);

  const merchantNote = confidenceNote(ocrFields.merchant_name);
  const totalNote = confidenceNote(ocrFields.total_amount);
  const dateNote = confidenceNote(ocrFields.bill_date);

  // Track which optional-but-useful selections are still missing.
  const missingSelections = [];
  if (!details.currency) missingSelections.push('Currency');
  if (!details.categoryId) missingSelections.push('Expense category');
  if (!details.payment) missingSelections.push('Payment method');

  return (
    <section className="panel details-form-panel guided-review-panel">
      <div className="form-panel-title">
        <span className="panel-kicker">GUIDED REVIEW</span>
        <h2>Let's make sure everything looks right.</h2>
        <p>
          Fields highlighted in{' '}
          <span style={{ color: '#FB7185', fontWeight: 600 }}>red</span> need
          your attention before saving.
        </p>
      </div>

      <form className="details-form" onSubmit={save}>
        {/* ── Step 01: Key details (required to save) ──────────────────── */}
        <div className="guided-section">
          <div className="guided-section-label">
            <span className="guided-step-number">01</span>
            <span>
              <strong>Key details</strong>
              <span className="guided-step-desc">
                {' '}· Merchant and total are required to save
              </span>
            </span>
          </div>

          <label style={confidenceStyle(ocrFields.merchant_name)}>
            Merchant name
            {merchantNote.urgent && (
              <span className="guided-urgent-badge">Needs attention</span>
            )}
            <input
              name="merchant"
              value={details.merchant}
              placeholder="Enter merchant name"
              onChange={update}
            />
            <span
              className="field-confidence"
              style={merchantNote.urgent ? { color: '#FBBF24' } : {}}
            >
              {merchantNote.text}
            </span>
          </label>

          <label style={confidenceStyle(ocrFields.total_amount)}>
            Total amount
            {totalNote.urgent && (
              <span className="guided-urgent-badge">Needs attention</span>
            )}
            <input
              name="amount"
              inputMode="decimal"
              value={details.amount}
              placeholder="Enter total"
              onChange={update}
            />
            <span
              className="field-confidence"
              style={totalNote.urgent ? { color: '#FBBF24' } : {}}
            >
              {totalNote.text}
            </span>
          </label>
        </div>

        {/* ── Step 02: Bill date ───────────────────────────────────────── */}
        <div className="guided-section">
          <div className="guided-section-label">
            <span className="guided-step-number">02</span>
            <span>
              <strong>Bill date</strong>
              <span className="guided-step-desc">
                {' '}· OCR can misread faded or handwritten dates — please confirm
              </span>
            </span>
          </div>

          <label style={confidenceStyle(ocrFields.bill_date)}>
            Bill date
            <input
              name="date"
              type="date"
              value={details.date}
              onChange={update}
            />
            <span
              className="field-confidence"
              style={dateNote.urgent ? { color: '#FBBF24' } : {}}
            >
              {dateNote.text}
            </span>
          </label>
        </div>

        {/* ── Step 03: Currency, category & payment ────────────────────── */}
        <div className="guided-section">
          <div className="guided-section-label">
            <span className="guided-step-number">03</span>
            <span>
              <strong>Currency, category &amp; payment</strong>
              <span className="guided-step-desc">
                {' '}· Currency is required · others are optional
              </span>
            </span>
          </div>

          {missingSelections.length > 0 && (
            <div className="guided-missing-banner" role="note">
              <Info size={14} />
              <p>
                <strong>A few more details would help:</strong>{' '}
                {missingSelections.join(', ')}.{' '}
                These are optional but make your expense history more useful.
              </p>
            </div>
          )}

          <div className="form-row">
            <label
              style={
                !details.currency ? confidenceStyle(null) : {}
              }
            >
              Currency
              {!details.currency && (
                <span className="guided-urgent-badge">Required</span>
              )}
              <select name="currency" value={details.currency} onChange={update}>
                <option value="">Choose currency</option>
                <option value="INR">INR · ₹</option>
                <option value="USD">USD · $</option>
                <option value="EUR">EUR · €</option>
                <option value="GBP">GBP · £</option>
              </select>
              <span className="field-confidence">
                {!details.currency
                  ? 'Required — please select'
                  : ocrFields.currency?.confidence_level
                  ? `${ocrFields.currency.confidence_level} confidence`
                  : 'Manually selected'}
              </span>
            </label>

            <label>
              Expense category
              <select name="categoryId" value={details.categoryId} onChange={update}>
                <option value="">Choose category (optional)</option>
                {backendCategories.map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label>
            Payment method
            <select name="payment" value={details.payment} onChange={update}>
              <option value="">Choose payment method (optional)</option>
              <option>UPI</option>
              <option>Credit card</option>
              <option>Debit card</option>
              <option>Cash</option>
              <option>Other</option>
            </select>
          </label>
        </div>

        {/* ── Secondary fields (not persisted) — collapsible ───────────── */}
        <div className="guided-secondary">
          <button
            type="button"
            className="guided-secondary-toggle"
            onClick={() => setShowSecondary((s) => !s)}
            aria-expanded={showSecondary}
          >
            {showSecondary ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            Additional extracted fields (not saved to your bill)
          </button>

          {showSecondary && (
            <div className="guided-secondary-content">
              <p className="field-storage-note">
                These values were extracted from your bill image but are not
                stored by the current bill schema.
              </p>
              <div className="form-row">
                <label>
                  Subtotal
                  <input
                    name="subtotal"
                    inputMode="decimal"
                    value={details.subtotal}
                    placeholder="Not detected"
                    onChange={update}
                  />
                </label>
                <label>
                  Tax / GST
                  <input
                    name="tax"
                    inputMode="decimal"
                    value={details.tax}
                    placeholder="Not detected"
                    onChange={update}
                  />
                </label>
              </div>
              <div className="form-row">
                <label>
                  Invoice number
                  <input
                    name="invoiceNumber"
                    value={details.invoiceNumber}
                    placeholder="Not detected"
                    onChange={update}
                  />
                </label>
                <label>
                  Phone number
                  <input
                    name="phoneNumber"
                    value={details.phoneNumber}
                    placeholder="Not detected"
                    onChange={update}
                  />
                </label>
              </div>
            </div>
          )}
        </div>

        {result.warnings?.length > 0 && (
          <div className="inline-warning">
            <Info size={15} />
            {result.warnings.join(' ')}
          </div>
        )}

        {error && (
          <div className="inline-warning" role="alert">
            <Info size={15} />
            {error}
          </div>
        )}

        <div className="details-form-actions">
          <button
            type="button"
            className="button button-quiet"
            onClick={onCancel}
          >
            Cancel
          </button>
          <button
            type="submit"
            className="button button-primary"
            disabled={saving}
          >
            <Check size={16} />
            {saving ? 'Saving…' : 'Confirm & save bill'}
          </button>
        </div>
      </form>
    </section>
  );
}
