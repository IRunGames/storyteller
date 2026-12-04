// Word, within one page, that the story's resources changed: a PDF finished
// uploading, a card's Story resource or Players see it box was pressed, or a
// resource was renamed or removed. The resources menu in the page's header
// reads its list again, so the storyteller sees the change where they made
// it. Other people's pages hear of it over the story's channel instead
// (resources.changed); this is for the page that made the change.

const STORY_RESOURCES_CHANGED = "storyteller:story-resources-changed";

/** Says the story's resources changed, to every resources menu on this page. */
export function announceStoryResourcesChanged(): void {
  // The window's own Event, which is the global one in a browser.
  window.dispatchEvent(new window.Event(STORY_RESOURCES_CHANGED));
}

/** Calls `listener` whenever this page says the resources changed; returns the way to stop. */
export function onStoryResourcesChanged(listener: () => void): () => void {
  window.addEventListener(STORY_RESOURCES_CHANGED, listener);
  return () => window.removeEventListener(STORY_RESOURCES_CHANGED, listener);
}
