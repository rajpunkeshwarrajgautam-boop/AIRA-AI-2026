/**
 * useAnnounce — WCAG 4.1.3 Status messages
 *
 * Provides a programmatic way to announce status, success, error, and
 * informational messages to screen readers via an aria-live region.
 *
 * Usage:
 *   const { announce } = useAnnounce();
 *   announce('Search complete', 'status');
 */

import { useCallback } from 'react';

export type LiveRegionPoliteness = 'assertive' | 'polite' | 'off';

interface UseAnnounceReturn {
  /** Announce a message to screen readers */
  announce: (message: string, politeness?: LiveRegionPoliteness) => void;
}

export function useAnnounce(): UseAnnounceReturn {
  const announce = useCallback((message: string, politeness: LiveRegionPoliteness = 'polite') => {
    // Find or create the live region
    let region = document.querySelector(`[data-aria-live-region="${politeness}"]`) as HTMLDivElement;

    if (!region) {
      region = document.createElement('div');
      region.setAttribute('data-aria-live-region', politeness);
      region.setAttribute('role', 'status');
      region.setAttribute('aria-live', politeness);
      region.setAttribute('aria-atomic', 'true');
      region.style.cssText = `
        position: absolute;
        width: 1px;
        height: 1px;
        margin: -1px;
        padding: 0;
        overflow: hidden;
        clip: rect(0, 0, 0, 0);
        white-space: nowrap;
        border: 0;
      `;
      document.body.appendChild(region);
    }

    // Clear and re-set to trigger the announcement
    region.textContent = '';
    // Use requestAnimationFrame to ensure the DOM update is detected
    requestAnimationFrame(() => {
      region.textContent = message;
    });
  }, []);

  return { announce };
}
