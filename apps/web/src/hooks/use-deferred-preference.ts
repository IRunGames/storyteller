import { useEffect, useRef } from "react";
import { useUserPreferences } from "@/components/preferences/user-preferences-provider";
import type { JsonValue } from "@/lib/user-preference-schemas";
import { useLatest } from "./use-latest";

/**
 * How long a view waits after its last change before saving it, so typing
 * into a search box sends one save when the typing pauses rather than one
 * per key.
 */
export const PREFERENCE_SAVE_DELAY_MS = 500;

/**
 * Keeps a view's state among the user's preferences under `key`, for a
 * component that reads the preference once when it mounts and from then on
 * shows its own state: saved a moment after it last changed, and at once
 * when the component unmounts with a change still waiting. Compared as JSON
 * against what was last saved, starting from `initial` (what the component
 * read), so mounting saves nothing and a change undone before the delay
 * saves nothing either. The prep board saves its columns the same way.
 */
export function useDeferredPreference(key: string, value: JsonValue, initial: JsonValue) {
  const preferences = useUserPreferences();
  const savedJson = useRef(JSON.stringify(initial));
  const pending = useRef<{ json: string; value: JsonValue } | null>(null);
  const latest = useLatest(value);
  const save = useLatest(() => {
    if (!pending.current || pending.current.json === savedJson.current) return;
    savedJson.current = pending.current.json;
    void preferences.set(key, pending.current.value);
  });

  const json = JSON.stringify(value);
  useEffect(() => {
    pending.current = { json, value: latest.current };
    if (json === savedJson.current) return;
    const timer = setTimeout(() => save.current(), PREFERENCE_SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [json, latest, save]);
  useEffect(() => () => save.current(), [save]);
}
