"use client";

import { useEffect, useState } from "react";
import { Field, NativeSelect } from "@chakra-ui/react";
import type { SceneSessionOption } from "@/lib/scenes";
import { toaster } from "@/components/ui/toaster";
import { sa_getLiveSceneSession, sa_setLiveSceneSession } from "./actions";

// How many of the story's sittings the select offers, newest first.
const SESSIONS_LIST_SIZE = 10;

type Props = {
  idStory: number;
  idStoryScene: number;
};

type Loaded = { idStorySession: number | null; sessions: SceneSessionOption[] };

/**
 * The session a scene is part of, in the panel behind the scene's title on
 * the scene builder and the run page: a select of the story's sittings with
 * None at its head, saved the moment one is chosen (sa_setLiveSceneSession).
 * It changes at once and goes back, with the reason as a toast, if the
 * action refuses, as it does an introduction a session that already has
 * one. The session's own pointer to the scene it is on is left alone.
 *
 * It reads the scene's session and the story's sittings itself as it is
 * drawn (sa_getLiveSceneSession), so the two pages need hand it nothing but
 * the scene, and each opening of the panel shows what is saved. Disabled
 * until that answer is in.
 *
 * Only the ten most recent sittings are offered, newest first; the one the
 * scene is in stays on the list, at its foot, when it is older than those.
 */
export function SceneSessionSelect({ idStory, idStoryScene }: Props) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    let current = true;
    sa_getLiveSceneSession(idStory, idStoryScene).then(
      (answer) => {
        if (current && answer) setLoaded(answer);
      },
      () => {},
    );
    return () => {
      current = false;
    };
  }, [idStory, idStoryScene]);

  const value = loaded?.idStorySession ?? null;
  const sessions = loaded?.sessions ?? [];
  // Reversed and cut after the labels are made, so each keeps the number
  // its place among all of them gives it.
  const recent = sessions.toReversed().slice(0, SESSIONS_LIST_SIZE);
  const older = sessions.find(
    (session) =>
      session.idStorySession === value && !recent.some((shown) => shown.idStorySession === value),
  );
  const offered = older ? [...recent, older] : recent;

  async function choose(next: number | null) {
    if (!loaded || next === value) return;
    const previous = value;
    const put = (idStorySession: number | null) =>
      setLoaded((now) => now && { ...now, idStorySession });
    put(next);
    try {
      const result = await sa_setLiveSceneSession(idStory, idStoryScene, next);
      if (result.ok) return;
      put(previous);
      toaster.create({ title: result.error, type: "error" });
    } catch {
      put(previous);
      toaster.create({ title: "The session could not be changed. Try again.", type: "error" });
    }
  }

  return (
    // Disabled on the Field, not the NativeSelect.Root: inside a Field the
    // select takes the Field's disabled and ignores its root's.
    <Field.Root disabled={loaded === null}>
      <Field.Label>Session</Field.Label>
      <NativeSelect.Root size="sm">
        <NativeSelect.Field
          // "" is None.
          value={value === null ? "" : String(value)}
          onChange={(event) =>
            void choose(event.target.value === "" ? null : Number(event.target.value))
          }
        >
          <option value="">None</option>
          {offered.map((session) => (
            <option key={session.idStorySession} value={session.idStorySession}>
              {session.label}
            </option>
          ))}
        </NativeSelect.Field>
        <NativeSelect.Indicator />
      </NativeSelect.Root>
    </Field.Root>
  );
}
