import { useEffect, useRef } from 'react';
import { useFlagsmith, useFlags } from '@flagsmith/flagsmith/react';

export const EXPERIMENT_FLAG = 'bill_privacy_flow';
const EXP_ID_KEY = 'billsnap-exp-id';

/**
 * Four allowed event names for the bill_privacy_flow experiment.
 * No other strings may be sent to Flagsmith from this experiment.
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
 * Manages Flagsmith experiment identity, variant assignment, exposure tracking,
 * and privacy-safe conversion events for the bill_privacy_flow A/B experiment.
 *
 * Privacy contract:
 * - Only event NAMES are sent to Flagsmith — never OCR text, merchant names,
 *   amounts, invoice numbers, phone numbers, or any other bill data.
 * - Exposure ($flag_exposure) is recorded once per distinct experimentId.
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
          // No-op when enableEvents is not set in FlagsmithProvider options.
          flagsmith.trackExposureEvent(EXPERIMENT_FLAG);
        } catch {
          // Events pipeline not enabled — silently ignore.
        }
      })
      .catch((err) => {
        console.warn(
          '[bill_privacy_flow] flagsmith.identify() failed — defaulting to control variant.',
          err,
        );
      });
  }, [experimentId, flagsmith]);

  /**
   * The assigned variant name: 'control' (Variant A) or 'guided_review' (Variant B).
   * Falls back to 'control' if Flagsmith has not yet loaded or the flag is unconfigured.
   */
  const variant = flags[EXPERIMENT_FLAG]?.variant ?? 'control';

  /**
   * Sends a named experiment conversion event to Flagsmith.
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
  }

  return { variant, experimentId, trackExperimentEvent };
}
