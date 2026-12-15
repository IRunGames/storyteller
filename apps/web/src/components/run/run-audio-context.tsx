"use client";

import { createContext, useContext, type ReactNode } from "react";
// A type alone: this module must not load the hook, which imports its
// server action, so that a pill can read the context without it.
import type { RunAudio } from "./use-run-audio";

const RunAudioContext = createContext<RunAudio | null>(null);

/**
 * One provider per storyteller's table, inside its AudioPlayerProvider and
 * around everything that draws audio controls: the pills and cards, their
 * panels and the library. The value is what the table's useRunAudio
 * returns, as SceneItemsProvider's is the table's useSceneItems.
 */
export function RunAudioProvider({ value, children }: { value: RunAudio; children: ReactNode }) {
  return <RunAudioContext.Provider value={value}>{children}</RunAudioContext.Provider>;
}

/** The table's audio, from the nearest RunAudioProvider. */
export function useRunAudioContext(): RunAudio {
  const value = useContext(RunAudioContext);
  if (!value) throw new Error("useRunAudioContext needs a RunAudioProvider around the table.");
  return value;
}
