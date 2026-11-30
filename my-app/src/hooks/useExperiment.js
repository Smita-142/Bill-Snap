import { useEffect, useRef, useState } from 'react';
import { useFlagsmith, useFlags } from '@flagsmith/flagsmith/react';

export const EXPERIMENT_FLAG = 'bill_privacy_flow';
const EXP_ID_KEY = 'billsnap-exp-id';
const API_BASE_URL = process.env.REACT_APP_API_URL || 'http://localhost:8000';

/** Allowed conversion event names */
const SAFE_EVENTS = new Set([
  'bill_uploaded',
  'extraction_completed',
  'review_completed',
  'bill_saved_successfully',
]);

/** Generate or retrieve a stable experiment identifier */
export function getOrCreateExperimentId(userId) {
  if (userId) return String(userId);
  try {
    let stored = localStorage.getItem(EXP_ID_KEY);
    if (!stored) {
      stored = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `anon-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      localStorage.setItem(EXP_ID_KEY, stored);
    }
    return stored;
  } catch {
    return 'anon-unavailable';
  }
}

/** Send a privacy‑safe backend analytics event */
async function sendBackendExperimentEvent(identityId, eventType, eventName, variant) {
  try {
    const resp = await fetch(`${API_BASE_URL}/api/experiments/track`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identity_id: identityId, event_type: eventType, event_name: eventName, variant }),
    });
    return resp.ok;
  } catch {
    return false;
  }
}

/** Hook that manages experiment exposure and conversion events */
export function useExperiment(userId) {
  const flagsmith = useFlagsmith();
  const flags = useFlags([EXPERIMENT_FLAG]);

  // ----- per‑identity state -------------------------------------------------
  const generationRef = useRef(0); // increments on each identity change
  const exposedRef = useRef(false); // backend exposure succeeded for current generation
  const pendingRef = useRef(false); // request in flight for current generation
  const retryCountRef = useRef(0);
  const maxRetries = 3; // after the initial attempt
  const retryDelay = 1000; // ms
  const retryTimeoutRef = useRef(null);

  const [identifyReady, setIdentifyReady] = useState(false);

  const experimentId = getOrCreateExperimentId(userId ?? null);

  // UI variant (fallback to "control")
  const flagObj = flags[EXPERIMENT_FLAG];
  const variant = flagObj?.variant || (flagObj?.value === 'guided_review' ? 'guided_review' : 'control');

  // ----- identity handling --------------------------------------------------
  useEffect(() => {
    // start a new generation
    generationRef.current += 1;
    const gen = generationRef.current;

    // reset per‑generation refs
    exposedRef.current = false;
    pendingRef.current = false;
    retryCountRef.current = 0;
    setIdentifyReady(false);
    if (retryTimeoutRef.current) {
      clearTimeout(retryTimeoutRef.current);
      retryTimeoutRef.current = null;
    }

    flagsmith
      .identify(experimentId)
      .then(() => {
        if (generationRef.current !== gen) return; // stale callback
        setIdentifyReady(true);
        // trigger SDK auto‑exposure (SDK emits $flag_exposure internally)
        try {
          flagsmith.getExperimentFlag(EXPERIMENT_FLAG);
        } catch {}
      })
      .catch(() => {
        if (generationRef.current !== gen) return;
        console.warn('[bill_privacy_flow] flagsmith.identify() failed – no exposure will be sent');
        setIdentifyReady(false);
      });

    // cleanup on unmount or when identity changes again
    return () => {
      if (retryTimeoutRef.current) {
        clearTimeout(retryTimeoutRef.current);
        retryTimeoutRef.current = null;
      }
      pendingRef.current = false;
    };
  }, [experimentId, flagsmith]);

  // ----- helpers ------------------------------------------------------------
  const getLiveFlag = () => {
    if (typeof flagsmith.getAllFlags !== 'function') return undefined;
    const all = flagsmith.getAllFlags();
    if (!all) return undefined;
    if (typeof all === 'object' && EXPERIMENT_FLAG in all) {
      return all[EXPERIMENT_FLAG];
    }
    if (typeof all === 'object' && 'enabled' in all) {
      return all;
    }
    return undefined;
  };

  const attemptBackendExposure = (gen) => {
    // Guard against duplicate work or concurrent requests
    if (exposedRef.current || pendingRef.current) return;
    const liveFlag = getLiveFlag();
    if (!liveFlag?.enabled || !liveFlag?.experiment?.inExperiment || !liveFlag?.variant) return;

    // Mark pending synchronously to block re‑entrancy
    pendingRef.current = true;
    const send = async () => {
      // Abort if generation changed while waiting
      if (generationRef.current !== gen) {
        pendingRef.current = false;
        return;
      }
      const ok = await sendBackendExperimentEvent(experimentId, 'exposure', '$flag_exposure', liveFlag.variant);
      pendingRef.current = false;
      if (ok) {
        // final generation guard
        if (generationRef.current !== gen) return;
        exposedRef.current = true;
        if (retryTimeoutRef.current) {
          clearTimeout(retryTimeoutRef.current);
          retryTimeoutRef.current = null;
        }
      } else if (retryCountRef.current < maxRetries) {
        retryCountRef.current += 1;
        retryTimeoutRef.current = setTimeout(send, retryDelay);
      }
    };
    send();
  };

  // ----- watch for flag changes after identify completes --------------------
  useEffect(() => {
    if (!identifyReady) return;
    // Prevent duplicate attempts if already exposed or a request is pending
    if (exposedRef.current || pendingRef.current) return;
    // Ensure we have a live flag with required properties before attempting exposure
    const liveFlag = getLiveFlag();
    if (!liveFlag?.enabled || !liveFlag?.experiment?.inExperiment || !liveFlag?.variant) return;
    const gen = generationRef.current;
    attemptBackendExposure(gen);
    // No explicit cleanup – attemptBackendExposure manages its own timer.
  }, [identifyReady, flags]);

  // ----- conversion event handling ------------------------------------------
  function trackExperimentEvent(eventName) {
    if (!SAFE_EVENTS.has(eventName)) {
      if (process.env.NODE_ENV !== 'production') {
        console.warn(`[bill_privacy_flow] Blocked disallowed event name: "${eventName}"`);
      }
      return;
    }
    try {
      flagsmith.trackEvent(eventName);
    } catch {}
    sendBackendExperimentEvent(
      experimentId,
      eventName === 'bill_saved_successfully' ? 'conversion' : 'funnel_step',
      eventName,
      variant,
    );
  }

  return { variant, experimentId, trackExperimentEvent };
}
