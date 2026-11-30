import { useEffect, useRef } from 'react';
import { useFlagsmith, useFlags } from '@flagsmith/flagsmith/react';

export const EXPERIMENT_FLAG = 'bill_privacy_flow';
const EXP_ID_KEY = 'billsnap-exp-id';
const API_BASE_URL = process.env.REACT_APP_API_URL || 'http://localhost:8000';

/**
 * Four allowed event names for the bill_privacy_flow experiment.
 * No other strings may be sent to Flagsmith or the experiment tracker.
 */
const SAFE_EVENTS = new Set([
  'bill_uploaded',
  'extraction_completed',
  'review_completed',
  'bill_saved_successfully',
]);

/**
 * Returns a stable anonymous experiment identifier.
 * When the user is authenticated, their Supabase user ID is used instead,
 * which ensures consistent assignment across devices.
 */
export function getOrCreateExperimentId(userId) {
  if (userId) return String(userId);
  try {
    let stored = localStorage.getItem(EXP_ID_KEY);
    if (!stored) {
      stored =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `anon-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      localStorage.setItem(EXP_ID_KEY, stored);
    }
    return stored;
  } catch {
    // localStorage unavailable (private browsing edge case)
    return 'anon-unavailable';
  }
}

/**
 * Sends a privacy-safe event to our secure backend analytics endpoint.
 * Silently catches errors to guarantee user experience is never degraded.
 */
async function sendBackendExperimentEvent(identityId, eventType, eventName, variant) {
  try {
    await fetch(`${API_BASE_URL}/api/experiments/track`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identity_id: identityId,
        event_type: eventType,
        event_name: eventName,
        variant,
      }),
    });
  } catch {
    // Backend tracking failure is non-blocking
  }
}

/**
 * Manages Flagsmith experiment identity, variant assignment, exposure tracking,
 * and privacy-safe conversion events for the bill_privacy_flow A/B experiment.
 *
 * Privacy contract:
 * - Only event NAMES are sent to Flagsmith and backend analytics — never OCR text,
 *   merchant names, amounts, invoice numbers, phone numbers, or any bill data.
 * - Exposure ($flag_exposure) is recorded once per distinct experimentId with its variant.
 * - Conversion events are accepted only if the name is in SAFE_EVENTS.
 *
 * @param {string|null|undefined} userId - Supabase user ID when authenticated.
 */
export function useExperiment(userId) {
  const flagsmith = useFlagsmith();
  const flags = useFlags([EXPERIMENT_FLAG]);
  const identifiedRef = useRef(null);
  const exposedRef = useRef(false);

  const experimentId = getOrCreateExperimentId(userId ?? null);

  /**
   * The assigned variant name: 'control' (Variant A) or 'guided_review' (Variant B).
   * Falls back to 'control' if Flagsmith has not yet loaded or the flag is unconfigured.
   */
  const flagObj = flags[EXPERIMENT_FLAG];
  const variant = flagObj?.variant || (flagObj?.value === 'guided_review' ? 'guided_review' : 'control');

  useEffect(() => {
    // Skip if we already identified with this exact ID in this session.
    if (identifiedRef.current === experimentId) return;
    identifiedRef.current = experimentId;
    exposedRef.current = false;

    flagsmith
      .identify(experimentId)
      .then(() => {
        if (exposedRef.current) return;
        exposedRef.current = true;
        try {
          // Records the reserved $flag_exposure event once per identity.
          // In Flagsmith SDK 12.6.0, trackExposureEvent accepts options object
          // { value: variant, metadata: { experiment_id: ... } } so value is not null!
          const expId = flagObj?.experiment?.id;
          flagsmith.trackExposureEvent(EXPERIMENT_FLAG, {
            value: variant,
            ...(expId ? { metadata: { experiment_id: expId } } : {}),
          });
        } catch {
          // Events pipeline not enabled — silently ignore.
        }

        // Also record exposure in our secure backend analytics
        sendBackendExperimentEvent(experimentId, 'exposure', '$flag_exposure', variant);
      })
      .catch((err) => {
        console.warn(
          '[bill_privacy_flow] flagsmith.identify() failed — defaulting to control variant.',
          err,
        );
      });
  }, [experimentId, flagsmith, variant, flagObj]);

  /**
   * Sends a named experiment conversion event to Flagsmith and backend analytics.
   *
   * Allowed names: bill_uploaded, extraction_completed, review_completed,
   * bill_saved_successfully.
   *
   * Any other name is silently ignored. No payload (value/metadata/traits)
   * is ever attached — only the event name travels to Flagsmith.
   */
  function trackExperimentEvent(eventName) {
    if (!SAFE_EVENTS.has(eventName)) {
      if (process.env.NODE_ENV !== 'production') {
        console.warn(
          `[bill_privacy_flow] Blocked disallowed event name: "${eventName}"`,
        );
      }
      return;
    }
    try {
      flagsmith.trackEvent(eventName);
    } catch {
      // Events pipeline not enabled — silently ignore.
    }

    // Record conversion in backend analytics
    sendBackendExperimentEvent(
      experimentId,
      eventName === 'bill_saved_successfully' ? 'conversion' : 'funnel_step',
      eventName,
      variant
    );
  }

  return { variant, experimentId, trackExperimentEvent };
}
