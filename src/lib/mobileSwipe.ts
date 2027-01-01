export const MOBILE_TAB_ORDER = ["library", "inspector", "analyzer"] as const;
export type MobileTab = (typeof MOBILE_TAB_ORDER)[number];

export interface SwipeGesture {
  dx: number;
  dy: number;
  durationMs: number;
}

/**
 * Resolves a horizontal touch swipe on the mobile workbench into the next
 * adjacent bottom tab (Library <-> Inspector <-> Analyzer).
 * Swipe left (dx < 0) moves right; swipe right (dx > 0) moves left.
 */
export function resolveMobileTabSwipe(
  currentTab: MobileTab,
  gesture: SwipeGesture
): MobileTab {
  const { dx, dy, durationMs } = gesture;
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);

  if (absX < 56 || absX < absY * 1.4 || durationMs > 700) {
    return currentTab;
  }

  const idx = MOBILE_TAB_ORDER.indexOf(currentTab);
  if (idx < 0) return currentTab;

  const nextIdx = dx < 0 ? idx + 1 : idx - 1;
  if (nextIdx < 0 || nextIdx >= MOBILE_TAB_ORDER.length) {
    return currentTab;
  }
  return MOBILE_TAB_ORDER[nextIdx];
}

/**
 * Returns true if the touch began on a control that consumes horizontal
 * gestures (sliders, text inputs, horizontally scrollable chip strips).
 */
export function shouldIgnoreSwipeTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  let el: HTMLElement | null = target;
  while (el) {
    if (
      el.matches("input, textarea, select, [contenteditable='true'], [data-no-swipe]")
    ) {
      return true;
    }
    if (el.scrollWidth > el.clientWidth + 2) {
      const overflowX = window.getComputedStyle(el).overflowX;
      if (overflowX === "auto" || overflowX === "scroll") {
        return true;
      }
    }
    el = el.parentElement;
  }
  return false;
}
