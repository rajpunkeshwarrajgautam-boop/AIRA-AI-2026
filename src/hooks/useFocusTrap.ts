/**
 * useFocusTrap — WCAG 2.4.3 Focus Mode (no bypass)
 *
 * Traps keyboard Tab/Shift+Tab focus within a container element while active.
 * Escape key dispatches a custom `focus-trap:escape` event that callers can
 * listen on to close the modal / dismiss the overlay.
 *
 * Usage:
 *   const ref = useRef<HTMLDivElement>(null);
 *   useFocusTrap(ref, isActive);
 */

import { useEffect, useCallback } from 'react';

interface UseFocusTrapOptions {
  /** Whether the trap is active (usually tied to modal open state) */
  isActive: boolean;
  /** Callback fired when Escape key is pressed inside the trap */
  onEscape?: () => void;
  /** Focusable selector — override for custom focusable elements */
  focusableSelector?: string;
}

const DEFAULT_FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
  'area[href]',
  'iframe',
  'object',
  'embed',
  '[contenteditable]',
  'audio[controls]',
  'video[controls]',
].join(', ');

export function useFocusTrap(options: UseFocusTrapOptions): void {
  const { isActive, onEscape, focusableSelector = DEFAULT_FOCUSABLE } = options;

  // Build the combined selector string once per call
  const selector = focusableSelector;

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (!isActive) return;

      // Escape → dispatch custom event for callers to dismiss
      if (e.key === 'Escape') {
        e.preventDefault();
        onEscape?.();
        // Also dispatch a DOM event for listeners that prefer bubbling
        const ref = document.querySelector(`[data-focus-trap-active="${isActive}"]`);
        ref?.dispatchEvent(new CustomEvent('focus-trap:escape', { bubbles: true }));
        return;
      }

      if (e.key !== 'Tab') return;

      const container = e.currentTarget as HTMLElement | null;
      if (!container) return;

      const focusableElements = [
        ...container.querySelectorAll<HTMLElement>(selector),
      ].filter((el) => {
        // Filter out hidden elements
        return el.offsetParent !== null && !el.hasAttribute('disabled');
      });

      if (focusableElements.length === 0) return;

      const firstFocusable = focusableElements[0];
      const lastFocusable = focusableElements[focusableElements.length - 1];

      if (e.shiftKey) {
        // Shift+Tab: if on first element, wrap to last
        if (document.activeElement === firstFocusable) {
          e.preventDefault();
          lastFocusable.focus();
        }
      } else {
        // Tab: if on last element, wrap to first
        if (document.activeElement === lastFocusable) {
          e.preventDefault();
          firstFocusable.focus();
        }
      }
    },
    [isActive, selector, onEscape],
  );

  useEffect(() => {
    if (!isActive) return;

    // Attach the keydown listener to the document so it fires regardless of where focus is
    const handler = handleKeyDown;
    document.addEventListener('keydown', handler);

    return () => {
      document.removeEventListener('keydown', handler);
    };
  }, [isActive, handleKeyDown]);

  // Restore initial focus when trap deactivates
  useEffect(() => {
    if (!isActive) return;

    const triggerElement = document.activeElement as HTMLElement | null;

    return () => {
      // When the trap deactivates, restore focus to the element that triggered it
      if (triggerElement && typeof triggerElement.focus === 'function') {
        // Small delay ensures the modal overlay is unmounted first
        setTimeout(() => triggerElement.focus(), 0);
      }
    };
  }, [isActive]);
}
