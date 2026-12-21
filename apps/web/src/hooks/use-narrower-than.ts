import { useCallback, useSyncExternalStore } from "react";

/**
 * Whether the window is narrower than `rem` root ems, kept up as it is
 * resized. For a layout that draws different controls below a width rather
 * than hiding one of two copies: a control with state of its own (a menu, a
 * status chip, a field being edited) is then on the page once.
 *
 * False on the server and until the page has hydrated, so the wide layout
 * is what the server sends; false too where the browser has no matchMedia.
 */
export function useNarrowerThan(rem: number): boolean {
  // Just under the width, so a window of exactly `rem` counts as wide, as
  // Chakra's own breakpoints count it.
  const query = `(max-width: ${rem - 0.01}rem)`;
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (typeof window.matchMedia !== "function") return () => {};
      const list = window.matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => typeof window.matchMedia === "function" && window.matchMedia(query).matches,
    () => false,
  );
}
