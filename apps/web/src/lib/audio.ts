import { z } from "zod";

/** The tag an audio file carries on its element, as "cover" marks a cover. */
export const AUDIO_TAG = "audio";

/** The content types an audio upload may have. No ogg: Safari cannot play it. */
export const ALLOWED_AUDIO_TYPES = [
  "audio/mpeg",
  "audio/mp4",
  "audio/x-m4a",
  "audio/wav",
  "audio/x-wav",
] as const;

/** The extensions of those types, for the path an upload is named after. */
export const AUDIO_EXTENSIONS = [".mp3", ".m4a", ".wav"] as const;

/** The largest audio file the upload route will authorise. */
export const MAX_AUDIO_BYTES = 50 * 1024 * 1024;

/** How an audio element plays: a sound effect pulsed once, or saved background audio. */
export const AUDIO_MODES = ["EFFECT", "BACKGROUND"] as const;
export type AudioMode = (typeof AUDIO_MODES)[number];
export const DEFAULT_AUDIO_MODE: AudioMode = "EFFECT";

/** Each mode as the element forms' choice and the element panel name it. */
export const AUDIO_MODE_LABELS: Record<AudioMode, string> = {
  EFFECT: "Effect",
  BACKGROUND: "Background",
};

/** Whether a content type is one of the audio types the app takes. */
export function isAudioType(contentType: string | null | undefined): boolean {
  return (ALLOWED_AUDIO_TYPES as readonly string[]).includes(contentType ?? "");
}

/** Whether an upload's path is an audio file's, by extension, in any case. */
export function isAudioPath(pathname: string): boolean {
  const lower = pathname.toLowerCase();
  return AUDIO_EXTENSIONS.some((extension) => lower.endsWith(extension));
}

/** Playback as every table is told it. startedAt is ISO; null means paused or stopped. */
export const publicAudioSchema = z.object({
  url: z.string(),
  mode: z.enum(AUDIO_MODES),
  startedAt: z.string().nullable(),
  position: z.number().min(0),
  loop: z.boolean(),
  volume: z.number().int().min(0).max(100),
});
export type PublicAudio = z.infer<typeof publicAudioSchema>;

/** scene_elements.playback_info as stored. Every key defaulted, so {} and a partial object both read. */
export const playbackInfoSchema = z.object({
  startedAt: z.string().nullable().default(null),
  position: z.number().min(0).default(0),
  loop: z.boolean().default(false),
  volume: z.number().int().min(0).max(100).default(100),
  forPlayers: z.boolean().default(true),
});
export type PlaybackInfo = z.infer<typeof playbackInfoSchema>;

const DEFAULT_PLAYBACK_INFO: PlaybackInfo = playbackInfoSchema.parse({});

/**
 * The column's value as a PlaybackInfo: the defaults for null or anything
 * unreadable. A partial object keeps the keys that are valid and defaults the
 * rest; this never throws.
 */
export function readPlaybackInfo(value: unknown): PlaybackInfo {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { ...DEFAULT_PLAYBACK_INFO };
  }
  const whole = playbackInfoSchema.safeParse(value);
  if (whole.success) return whole.data;
  const result: Record<string, unknown> = { ...DEFAULT_PLAYBACK_INFO };
  for (const key of Object.keys(DEFAULT_PLAYBACK_INFO) as (keyof PlaybackInfo)[]) {
    if (!(key in value)) continue;
    const field = playbackInfoSchema.shape[key].safeParse((value as Record<string, unknown>)[key]);
    if (field.success) result[key] = field.data;
  }
  return result as PlaybackInfo;
}

/**
 * Where a track is at nowMs. duration in seconds, null while unknown. A track
 * that is not playing stays where it was left; one that has run past its
 * length wraps when it loops and otherwise has ended, back at the start.
 */
export function audioPositionAt(
  audio: Pick<PublicAudio, "startedAt" | "position" | "loop">,
  nowMs: number,
  duration: number | null,
): { position: number; playing: boolean } {
  if (audio.startedAt === null) return { position: audio.position, playing: false };
  const startedMs = Date.parse(audio.startedAt);
  if (Number.isNaN(startedMs)) return { position: audio.position, playing: false };
  const position = audio.position + Math.max(0, nowMs - startedMs) / 1000;
  if (duration === null || duration <= 0 || position < duration) {
    return { position, playing: true };
  }
  if (audio.loop) return { position: position % duration, playing: true };
  return { position: 0, playing: false };
}
