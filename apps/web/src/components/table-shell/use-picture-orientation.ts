"use client";

import { useEffect, useSyncExternalStore } from "react";

export type PictureOrientation = "portrait" | "landscape";

// Each picture's shape once it has loaded, by its address, kept for the
// page's life, so every card of the same picture, and a card drawn again,
// reads it at once. The pictures carry no size of their own in the
// database, so the browser loads one to see; the address is the one the
// card's <img> draws, which the browser's cache serves to both.
const measured = new Map<string, PictureOrientation>();
const loading = new Set<string>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function measure(url: string) {
  if (measured.has(url) || loading.has(url)) return;
  loading.add(url);
  const image = new Image();
  image.onload = () => {
    loading.delete(url);
    measured.set(url, image.naturalWidth > image.naturalHeight ? "landscape" : "portrait");
    for (const listener of listeners) listener();
  };
  // A picture that will not load stays portrait; the next card drawn of it
  // tries again.
  image.onerror = () => {
    loading.delete(url);
  };
  image.src = url;
}

/**
 * Whether a picture is wider than it is tall: "landscape" once it has
 * loaded and is, "portrait" for one as tall as wide or taller, for no
 * picture, and until it has loaded. The server and the first render in the
 * browser both say "portrait", so the page hydrates as it was drawn.
 */
export function usePictureOrientation(url: string | null | undefined): PictureOrientation {
  useEffect(() => {
    if (url) measure(url);
  }, [url]);
  return useSyncExternalStore(
    subscribe,
    () => (url ? measured.get(url) : undefined) ?? "portrait",
    () => "portrait",
  );
}
