# Audio Elements Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A sixth element kind, Audio, whose file the storyteller plays from the run screen for every table, as a pulsed sound effect or as saved background audio.

**Architecture:** Playback state for every audio element reduces to one shape, `PublicAudio`. Background audio saves it on `scene_elements` and sends it inside the scene-element message; an effect sends the same shape as a pulse and saves nothing but its settings. Every table mounts one `AudioPlayerProvider`, which hands the set of tracks that should be sounding to one Web Audio engine; pills and cards only read and command it.

**Tech Stack:** Next.js 16 server actions, Drizzle, Postgres (dbmate), Chakra UI v3, lucide-react, MQTT, Web Audio API, vitest. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-14-audio-elements-design.md`. Read it with this plan.

## Global Constraints

- Read `apps/web/docs/standards.md` and `db/README.md` before the first task.
- **Never commit or push.** This repo's rule overrides the usual commit step: leave every task's work in the tree.
- Every exported function in an `actions.ts` is named `sa_…` and opens with `const user = await requireAccount()`. Client components import their action directly; never pass one as a prop.
- One-time migrations: `just new <name>`, idempotent SQL, nothing under `-- migrate:down`. Never `DROP … CASCADE`. A view is edited in `db/views/` and wrapped with `just view <file>`.
- Format with `npx prettier --print-width 100 --write <files>`.
- Tests assert behaviour. Never assert tooltip text or other copy; locate controls by accessible name only. Tests never sign in as an `@irun.games` account.
- A component or actions file one page uses sits beside its `page.tsx`; nothing under `components/` imports `@/app/`.
- No look-and-feel change to any existing element kind's pill, card or row.
- Accepted audio types: `audio/mpeg`, `audio/mp4`, `audio/x-m4a`, `audio/wav`, `audio/x-wav`. Limit 50 MB. No ogg.
- Volume is an integer 0 to 100 everywhere it is stored or sent.
- Run from the repo root: `just test` (whole suite), `npm run -w apps/web test -- <path>` (one file; check `apps/web/package.json` for the script name), `just migrate`.

## Review Focus

1. **iPhone and iPad Safari:** a sound that arrives after the unlocking click must play, and both volume controls must change loudness. Tests use a fake `AudioContext`; nothing here proves it on a device. Task 7's engine primes its element pool inside the click for this reason; say in the hand-off that it is unverified on iOS.
2. **Hiding a playing background element** must not interrupt the sound or send its name. Tests in Tasks 5 and 9.
3. **`scene.changed` for the same scene** (stacks, view, status, a player saving scene text) must not stop audio. Test in Task 9.
4. **A track that ended while nobody was looking** (not looping, `startedAt` long past) must read as stopped on load, not restart. Test in Task 2.
5. **An audio file must never become a cover or count as a picture.** Tests in Task 3.

---

### Task 1: Database

**Files:**
- Create (via `just new`): `db/migrations/*_add_audio_elements.sql`
- Modify: `db/views/v_scene_elements.sql`, then `just view v_scene_elements`
- Modify: `apps/web/src/db/schema.ts` (`elements` near line 721, `sceneElements` near line 1123, and the `vSceneElements` view definition)
- Modify: `db/custom/create_elements_table.sql`, `db/custom/create_scene_elements_table.sql`, `db/custom/create_attachment_uses_table.sql` so a fresh build matches

**Produces:** columns below; Drizzle fields `elements.audioMode` and `sceneElements.playbackInfo` (`jsonb("playback_info")`, nullable, untyped as `statBlocks` is).

- [ ] **Step 1:** Find how `elements_kind` is declared in `db/custom/create_elements_table.sql` (enum type or CHECK on a varchar; the Drizzle column is `varchar`). Add `AUDIO` after `EPHEMERA` the matching way (`ALTER TYPE … ADD VALUE IF NOT EXISTS 'AUDIO'`, which must sit in its own migration file outside a transaction block if it is a real enum: add `-- migrate:up transaction:false` to that file).
- [ ] **Step 2:** In the migration, following `db/migrations/20261213220504_add_story_scenes_element_view.sql` for form (IF NOT EXISTS, constraints in a `DO` block, a `COMMENT ON COLUMN` each):

```sql
ALTER TABLE elements ADD COLUMN IF NOT EXISTS audio_mode varchar;
-- elements_audio_mode_check:
--   CHECK ((kind = 'AUDIO') = (audio_mode IS NOT NULL)
--          AND (audio_mode IS NULL OR audio_mode IN ('EFFECT','BACKGROUND')))
-- One object, or NULL for a link never played: see the spec's table of keys.
ALTER TABLE scene_elements ADD COLUMN IF NOT EXISTS playback_info jsonb;
CREATE UNIQUE INDEX IF NOT EXISTS attachment_uses_one_audio_idx
    ON attachment_uses (kind, id_external) WHERE tags @> '{audio}';
```

  Copy the column list and predicate style of `attachment_uses_one_cover_idx` (`db/custom/create_attachment_uses_table.sql:73`) for the index.
- [ ] **Step 3:** Add `playback_info` and `audio_mode` to `db/views/v_scene_elements.sql`, run `just view v_scene_elements`, check the generated migration drops and recreates only that view. Check whether any other view or function reads `v_scene_elements` (`grep -rn v_scene_elements db/views db/functions db/procedures`) and recreate it deliberately if so.
- [ ] **Step 4:** Mirror the columns in `schema.ts`, each with a one-line comment pointing at the migration, as its neighbours do.
- [ ] **Step 5:** `just migrate`, then `just redo` to prove the migration is idempotent. Expected: both succeed. `just test` still passes.

---

### Task 2: Shared audio library

**Files:**
- Create: `apps/web/src/lib/audio.ts`, `apps/web/src/lib/audio.test.ts`
- Modify: `apps/web/src/lib/elements.ts`, `apps/web/src/lib/attachments.ts`, `apps/web/src/lib/image-uploads.ts`, `apps/web/src/lib/attachment-schemas.ts` (+ their tests)

**Produces:**

```ts
// lib/audio.ts
export const AUDIO_TAG = "audio";
export const ALLOWED_AUDIO_TYPES = ["audio/mpeg","audio/mp4","audio/x-m4a","audio/wav","audio/x-wav"] as const;
export const AUDIO_EXTENSIONS = [".mp3", ".m4a", ".wav"] as const;
export const MAX_AUDIO_BYTES = 50 * 1024 * 1024;
export const AUDIO_MODES = ["EFFECT", "BACKGROUND"] as const;
export type AudioMode = (typeof AUDIO_MODES)[number];
export const DEFAULT_AUDIO_MODE: AudioMode = "EFFECT";
export function isAudioType(contentType: string | null | undefined): boolean;
export function isAudioPath(pathname: string): boolean;        // by AUDIO_EXTENSIONS, case-insensitive
/** Playback as every table is told it. startedAt is ISO; null means paused or stopped. */
export const publicAudioSchema = z.object({
  url: z.string(), mode: z.enum(AUDIO_MODES),
  startedAt: z.string().nullable(), position: z.number().min(0),
  loop: z.boolean(), volume: z.number().int().min(0).max(100),
});
export type PublicAudio = z.infer<typeof publicAudioSchema>;
/** scene_elements.playback_info as stored. Every key defaulted, so {} and a partial object both read. */
export const playbackInfoSchema = z.object({
  startedAt: z.string().nullable().default(null), position: z.number().min(0).default(0),
  loop: z.boolean().default(false), volume: z.number().int().min(0).max(100).default(100),
  forPlayers: z.boolean().default(true),
});
export type PlaybackInfo = z.infer<typeof playbackInfoSchema>;
/** The column's value as a PlaybackInfo: the defaults for null or anything unreadable. */
export function readPlaybackInfo(value: unknown): PlaybackInfo;
/** Where a track is at nowMs. duration in seconds, null while unknown. */
export function audioPositionAt(
  audio: Pick<PublicAudio, "startedAt" | "position" | "loop">,
  nowMs: number, duration: number | null,
): { position: number; playing: boolean };
// lib/attachments.ts
export function isAudio(attachment: { contentType?: string | null }): boolean;
```

- [ ] **Step 1: Failing tests** in `audio.test.ts`:

```ts
const at = (s: string) => Date.parse(s);
it("is paused where it was left", () =>
  expect(audioPositionAt({ startedAt: null, position: 12, loop: false }, at("2026-01-01T00:01:00Z"), 60))
    .toEqual({ position: 12, playing: false }));
it("advances from the start time", () =>
  expect(audioPositionAt({ startedAt: "2026-01-01T00:00:00Z", position: 5, loop: false }, at("2026-01-01T00:00:10Z"), 60))
    .toEqual({ position: 15, playing: true }));
it("has ended when past the length and not looping", () =>
  expect(audioPositionAt({ startedAt: "2026-01-01T00:00:00Z", position: 0, loop: false }, at("2026-01-01T01:00:00Z"), 60))
    .toEqual({ position: 0, playing: false }));
it("wraps when looping", () =>
  expect(audioPositionAt({ startedAt: "2026-01-01T00:00:00Z", position: 0, loop: true }, at("2026-01-01T00:02:10Z"), 60))
    .toEqual({ position: 10, playing: true }));
it("keeps playing while the length is unknown", () =>
  expect(audioPositionAt({ startedAt: "2026-01-01T00:00:00Z", position: 0, loop: false }, at("2026-01-01T00:00:10Z"), null).playing)
    .toBe(true));
it("never reads a clock behind the start as negative", () =>
  expect(audioPositionAt({ startedAt: "2026-01-01T00:00:10Z", position: 3, loop: false }, at("2026-01-01T00:00:00Z"), 60).position)
    .toBe(3));
```

  Plus: `readPlaybackInfo(null)` and `readPlaybackInfo("junk")` both equal `{ startedAt: null, position: 0, loop: false, volume: 100, forPlayers: true }`; `readPlaybackInfo({ loop: true })` keeps the other defaults. `isAudioPath("a/B.MP3")` true, `isAudioPath("a/b.ogg")` false; `isAudioType("audio/x-m4a")` true, `isAudioType(null)` false.
- [ ] **Step 2:** Run; expect failures for missing exports.
- [ ] **Step 3:** Implement `lib/audio.ts`.
- [ ] **Step 4:** `lib/elements.ts`: append `"AUDIO"` to `ELEMENT_KINDS` and `AUDIO: "Audio"` to `ELEMENT_KIND_LABELS`; add `audioMode: AudioMode | null` to `ElementFormFields` and to `elementColumns` (null unless `kind === "AUDIO"`). `tsc` will list every `Record<ElementKind, …>` that needs an entry (icons, columns): give Audio the lucide `Music` icon wherever a kind has one.
- [ ] **Step 5:** `lib/image-uploads.ts`: `maxUploadBytes` returns `MAX_AUDIO_BYTES` and `allowedUploadTypes` returns `[...ALLOWED_AUDIO_TYPES]` for a non-avatar path where `isAudioPath`. Add tests beside the PDF ones: an avatar path ending `.mp3` still gets image types and 2 MB.
- [ ] **Step 6:** `lib/attachment-schemas.ts`: `attachmentFileSchema`'s 10 MB refine exempts `isAudioType(contentType)` as it does a PDF. Test: `{ contentType: "audio/mpeg", byteSize: 40 MB }` parses; `{ contentType: "image/png", byteSize: 11 MB }` still fails.
- [ ] **Step 7:** Run the four test files and `npx tsc --noEmit -p apps/web`. Expected: pass, no type errors.

---

### Task 3: Audio attachments on the server

**Files:**
- Modify: `apps/web/src/db/covers.ts`, `apps/web/src/db/attachment-url.ts` (~line 196), `apps/web/src/db/scene-items.ts` (~lines 253-256), `apps/web/src/components/uploads/actions.ts` (+ `actions.test.ts`)
- Create: `apps/web/src/db/element-audio.ts`

**Consumes:** `AUDIO_TAG`, `ALLOWED_AUDIO_TYPES`, `isAudioType` (Task 2).

**Produces:**

```ts
// db/covers.ts — attachmentIsPicture now also excludes ALLOWED_AUDIO_TYPES
// db/element-audio.ts
/** SQL: the READY url of the element's audio-tagged ELEMENT use, or null. elementSource is a table alias, as elementCover takes. */
export function elementAudioUrl(elementSource: string): SQL<string | null>;
/** Gives the element this file as its audio, taking the tag off any other. Inside the caller's transaction. */
export async function setElementAudio(tx: Executor, idElement: number, idAttachment: number): Promise<void>;
// components/uploads/actions.ts
export async function sa_setElementAudio(idElement: number, idAttachment: number | null):
  Promise<{ ok: true } | { ok: false; error: string }>;
```

- [ ] **Step 1: Failing DB tests** (`db-suite.ts` harness, throwaway story and element):
  - `sa_createAttachment({ kind: "ELEMENT", contentType: "audio/mpeg", … })` succeeds for an `AUDIO` element and its use is tagged `audio`, never `cover`; the element's `coverUrl` stays null.
  - the same on a `STORY_SCENE`, `STORY_SESSION`, `SCENE_ELEMENT` or `DECK_CARD` holder throws.
  - an audio file in the story pool has `storyResource` false and is absent from `sa_listStoryResources`.
  - the element's picture count (`elementPictureCount`) does not count the audio file.
  - `sa_setElementAudio` with a second file moves the tag; with `null` clears it; with a picture's id, or another story's file, is refused.
- [ ] **Step 2:** Run; expect failures.
- [ ] **Step 3:** Implement. In `sa_createAttachment`: audio is allowed for `STORY` and `ELEMENT` only; on `ELEMENT` it calls `setElementAudio` in the same transaction and skips `coverFirstPicture`. Widen the three "not a PDF" predicates to exclude audio (prefer importing `attachmentIsPicture` over repeating it). `sa_setElementAudio` authorises through `holderStory` as its neighbours do, then calls `publishElementChanged`.
- [ ] **Step 4:** `sa_listAttachments` and the story pool listing return audio rows with their `contentType`; confirm with a test that an audio row is listed for the story pool.
- [ ] **Step 5:** Run the uploads tests and the whole suite. Expected: pass.

---

### Task 4: Element forms and the audio file field

**Files:**
- Modify: `apps/web/src/lib/element-schemas.ts`, `apps/web/src/components/prep/element-kind-select.tsx`, `apps/web/src/components/prep/actions.ts`, `apps/web/src/components/elements/actions.ts`, `apps/web/src/components/scene-elements/actions.ts`, `apps/web/src/components/run/run-element-form.tsx`, `run-new-element-popover.tsx`, `run-element-panel.tsx`, `run-element-detail.tsx`, `apps/web/src/app/(app)/(nav)/stories/[id]/library/prep-create-dialog.tsx`, `apps/web/src/components/uploads/use-attachment-uploads.ts`, `attachment-card.tsx`, `run-library-attachments.tsx`
- Create: `apps/web/src/components/uploads/element-audio-field.tsx` (+ test)

**Consumes:** Task 2 and 3 exports.

**Produces:** `elementSchema` gains `audioMode: z.enum(AUDIO_MODES).nullable()`, refined so it is required when `kind === "AUDIO"` and forced null otherwise. `<ElementAudioField idElement={number | null} idStory={number} />`: shows the element's audio file by name, uploads one, or picks one from the story's pool; before the element exists it holds the uploaded attachment's id for the create action to claim, as the picture field does for a create form.

- [ ] **Step 1: Failing tests:**
  - schema: `kind: "AUDIO"` with `audioMode: null` fails; `kind: "PERSON"` with `audioMode: "EFFECT"` parses to `audioMode: null`.
  - actions (DB): creating an `AUDIO` element through the prep action and through `sa_createSceneElement` stores `audio_mode`; changing an element's kind away from `AUDIO` nulls it.
  - field (component): choosing a file calls the upload with an audio accept list; a file in the pool that is not audio is not offered.
- [ ] **Step 2:** Run; expect failures.
- [ ] **Step 3:** Implement the schema change and thread `audioMode` through `elementColumns` callers.
- [ ] **Step 4:** Forms: when the kind select reads Audio, show an "Effect / Background" choice (two buttons with `role="radio"` in a `role="radiogroup"`, per standards) defaulting to `DEFAULT_AUDIO_MODE`, and the `ElementAudioField`. Every other kind's form is unchanged.
- [ ] **Step 5:** `use-attachment-uploads.ts`: accept list and size limit take audio for `kind === "STORY"` (unless `picturesOnly`) and for the audio field's own uploads; the per-file `validate` keeps pictures at 10 MB.
- [ ] **Step 6:** `attachment-card.tsx` and `run-library-attachments.tsx`: an audio file draws the lucide `Music` icon where a PDF draws its preview, offers no cover, no annotate and no "share with players" control. Follow each existing `isPdf` branch.
- [ ] **Step 7:** Run the touched tests, `tsc`, and the style-prop-order scan (`src/test/style-prop-order.test.ts`). Expected: pass.

---

### Task 5: Read models and messages

**Files:**
- Modify: `apps/web/src/lib/realtime/events.ts` (+ test), `apps/web/src/db/scene-items.ts`, `apps/web/src/db/scene-space.ts`, `apps/web/src/lib/scene-elements.ts`, `apps/web/src/lib/play-scene.ts` (+ test), `apps/web/src/lib/realtime/publish-scene.ts`, `apps/web/src/components/play/actions.ts` (`sa_getPlayScene`)

**Consumes:** `publicAudioSchema`, `PublicAudio`, `elementAudioUrl`.

**Produces:**

```ts
// events.ts
publicSceneElementSchema: + audio: publicAudioSchema.optional()
export const SCENE_ELEMENT_PULSES = ["preview.open", "preview.close", "audio.state"] as const;
export function pulsedAudioOf(custom: ScenePulseCustom): PublicAudio | null;   // parses custom.audio
// new union member:
{ ...base, type: "scene_audio.changed", idStoryScene: number, idSceneElement: number, audio: PublicAudio | null }
export function toPublicAudio(link: SceneElementRow, mode: AudioMode, url: string): PublicAudio;
// lib/play-scene.ts
PlayScene: + hiddenAudio: { idSceneElement: number; audio: PublicAudio }[]
// lib/scene-elements.ts — SceneItem (the storyteller's):
audio?: PublicAudio & { forPlayers: boolean } | null;   // null: an AUDIO element with no file
```

Rules the code must hold:
- A link's public `audio` is set only when the element is `AUDIO`, has a file, and its playback info's `forPlayers` is true. For an `EFFECT` element `startedAt` is always null in a read (its playing is never saved).
- `hiddenAudio` lists the current scene's `INVISIBLE` links whose element is `BACKGROUND`, `forPlayers` true and `startedAt` not null (`playback_info->>'startedAt' IS NOT NULL` in SQL; the rest read through `readPlaybackInfo`).
- `publishSceneElement`: for a hidden link, publish `scene_audio.changed` (the audio, or null when it does not qualify) **before** `scene_element.removed`; for a shown link, publish `scene_element.upserted` then `scene_audio.changed` with null. `publishSceneElementRemoved` (a real removal) also publishes `scene_audio.changed` with null.
- `applyStoryEvent`: `scene_audio.changed` for the current scene upserts or removes one `hiddenAudio` entry and never asks for a refetch; for another scene it is ignored.

- [ ] **Step 1: Failing tests:**
  - `events.test.ts`: `scene_audio.changed` parses; `toPublicElement`/`toPublicSceneElement` output for a hidden-capable link contains no `name` leak (assert the `scene_audio.changed` object's keys are exactly `v, at, idStory, type, idStoryScene, idSceneElement, audio`).
  - `play-scene.test.ts`: apply `scene_audio.changed` add, replace, null; a different scene's is ignored.
  - DB test for `sa_getPlayScene`: a hidden playing background link appears in `hiddenAudio` and not in `items`; with `forPlayers` false it appears in neither and a shown link's `audio` is undefined; an effect link's `audio.startedAt` is null.
  - DB test for the storyteller's read (`spaceFor`): `audio.forPlayers` reflects the stored value, and a link with a null `playback_info` reads as the defaults.
- [ ] **Step 2:** Run; expect failures.
- [ ] **Step 3:** Implement. `storyEventTitle` gets a case for the new type.
- [ ] **Step 4:** Run the touched tests and the whole suite. Expected: pass.

---

### Task 6: Playback actions

**Files:**
- Create: `apps/web/src/db/scene-audio.ts`
- Modify: `apps/web/src/components/scene-elements/actions.ts` (+ test), `apps/web/src/components/sessions/actions.ts` (`sa_suspendInactiveSession`, ~line 202), `apps/web/src/components/status/actions.ts` (`sa_setRowStatus`, the session branch), and the action that moves a session to another scene (find it: `grep -rn "publishSceneChanged" apps/web/src --include=actions.ts`)

**Produces:**

```ts
// components/scene-elements/actions.ts
export type SceneAudioChange = {
  playing?: boolean;      // true: play from `position` (or the saved one); false: pause
  position?: number;      // seconds; with playing absent, a seek that keeps the play state
  loop?: boolean; volume?: number; forPlayers?: boolean;
};
export type SetSceneElementAudioResult =
  | { ok: true; audio: PublicAudio & { forPlayers: boolean } }
  | { ok: false; error: string };
export async function sa_setSceneElementAudio(
  idStory: number, idStoryScene: number, idSceneElement: number, change: SceneAudioChange,
): Promise<SetSceneElementAudioResult>;
// db/scene-audio.ts
/** Writes every playing link as paused where it now stands. Returns the links it paused. */
export async function pauseSceneAudio(tx: Executor, idStoryScene: number): Promise<number[]>;
export async function pauseStoryAudio(tx: Executor, idStory: number): Promise<number[]>;
```

Behaviour:
- Guards are `writableScene` and `linkIn`, as `sa_pulseSceneElement` has. Refuse a link whose element is not `AUDIO` or has no file. Validate `change` with zod (`position >= 0`, `volume` int 0-100).
- `loop`, `volume`, `forPlayers` are written for both modes; an effect's stored `startedAt` stays null and its `position` 0.
- Every write reads the link `FOR UPDATE` in a transaction, applies the change to `readPlaybackInfo(row.playbackInfo)` in TypeScript and writes the whole object back, so two quick changes cannot drop each other's keys.
- **BACKGROUND:** play sets `startedAt` to now and `position`; pause sets `startedAt` null and `position` to where it stood (`position + (now − startedAt)`; the client may send `position` to be exact); a seek while playing resets both. Then `publishLater(() => publishSceneElement(…))`.
- **EFFECT:** nothing about playing is written. When `playing` or `position` is in the change, or `loop`/`volume` changed, and `forPlayers` is true, publish a pulse `{ action: "audio.state", audio }` through `publishSceneElementPulse`, with `startedAt` now when playing. The returned `audio` carries the same state for the run screen to hold.
- Turning `forPlayers` off publishes a stop to the players: for background, `publishSceneElement` (its `audio` is now absent); for an effect, a pulse with `startedAt: null`.
- `pauseStoryAudio` is called where a session becomes `SUSPENDED` or `DONE`; `pauseSceneAudio` for the scene being left when the session moves to another.

- [ ] **Step 1: Failing DB tests** (mock the publisher as `actions.test.ts` already does):
  - background play then pause 0 s apart leaves `playback_info.startedAt` null and `position` equal to the position sent.
  - background play publishes `publishSceneElement`; effect play leaves `playback_info.startedAt` null and publishes a pulse whose `custom.audio.startedAt` is not null.
  - effect play with `forPlayers` false publishes nothing and still returns `ok` with the state.
  - a `COMPLETE` scene is refused; a non-audio element is refused; `volume: 101` is refused.
  - suspending a session pauses a playing link of the story; moving the session to another scene pauses the links of the scene left and not those of another story.
- [ ] **Step 2:** Run; expect failures.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the touched tests and the whole suite. Expected: pass.

---

### Task 7: The audio engine and provider

**Files:**
- Create: `apps/web/src/lib/audio-engine.ts`, `apps/web/src/lib/audio-engine.test.ts`, `apps/web/src/components/audio/audio-player.tsx`, `apps/web/src/components/audio/audio-player.test.tsx`, `apps/web/src/test/fake-audio.ts`

**Consumes:** `PublicAudio`, `audioPositionAt`.

**Produces:**

```ts
// lib/audio-engine.ts — no React
export type AudioTrack = { key: string; audio: PublicAudio; hidden: boolean };
export type TrackProgress = { position: number; duration: number | null; playing: boolean };
export class AudioEngine {
  constructor(deps?: { createContext?: () => AudioContext; createElement?: () => HTMLAudioElement; now?: () => number });
  readonly locked: boolean;                       // true until unlock() has run inside a user gesture
  unlock(): Promise<void>;
  sync(tracks: AudioTrack[]): void;               // the full set that should exist; anything else is stopped
  setLocalVolume(key: string, level: number): void;   // 0..1, this device's own, multiplied with audio.volume/100
  setHiddenMuted(muted: boolean): void;
  setDeviceMuted(muted: boolean): void;
  progress(key: string): TrackProgress | null;
  subscribe(listener: () => void): () => void;    // fires on lock change, track start/stop/end, metadata
  dispose(): void;
}
// components/audio/audio-player.tsx — "use client"
export function AudioPlayerProvider(props: { tracks: AudioTrack[]; children: ReactNode }): JSX.Element;
export function useAudioPlayer(): {
  locked: boolean; unlock: () => void;
  hiddenPlaying: boolean; hiddenMuted: boolean; setHiddenMuted: (m: boolean) => void;
  deviceMuted: boolean; setDeviceMuted: (m: boolean) => void;
  localVolume: (key: string) => number; setLocalVolume: (key: string, level: number) => void;
};
export function useTrackProgress(key: string): TrackProgress | null;   // re-renders about 4 times a second while playing
```

How the engine is built (this is the part the tests do not determine):
- One `AudioContext`. Each track is an `HTMLAudioElement` (`crossOrigin = "anonymous"`, `preload = "auto"`) routed `createMediaElementSource → GainNode → destination`. Loudness is set on the gain node only, never on `element.volume`, because iOS Safari ignores that.
- A pool of 6 elements is created on construction. `unlock()` resumes the context and calls `play()` then `pause()` on every pooled element inside the same user gesture, which is what lets iOS start them later without another click. A seventh simultaneous track takes the element of the oldest track that is not looping; if all are looping it is not played.
- `sync` diffs by `key`: a new track takes a pooled element, sets `src`, waits for `loadedmetadata`, seeks to `audioPositionAt(audio, now(), duration).position` and plays if that says playing; a known track re-seeks only when its `startedAt`/`position` pair changed, or when it has drifted more than 1 second; `loop` and `volume` changes apply in place; a missing key is paused and its element returned to the pool.
- While `locked`, `sync` records the tracks and plays nothing; `unlock()` then starts them at their current positions.
- A `play()` promise rejecting with `NotAllowedError` sets `locked` back to true and notifies.
- `hiddenMuted` zeroes the gain of tracks with `hidden: true`; `deviceMuted` zeroes every gain. `hiddenMuted` is kept in `sessionStorage` (`storyteller.audio.hiddenMuted`) and `deviceMuted` in `localStorage` (`storyteller.audio.deviceMuted`) by the provider, read after mount.
- The provider creates one engine per mount, calls `engine.sync(tracks)` in an effect on every change, and disposes it on unmount.

- [ ] **Step 1:** Write `test/fake-audio.ts`: a fake `AudioContext` (state, `resume`, `createGain` returning `{ gain: { value } }`, `createMediaElementSource`) and a fake element (`play`, `pause`, `currentTime`, `duration`, `loop`, `src`, events) that record calls.
- [ ] **Step 2: Failing engine tests:**
  - locked: `sync` with a playing track calls no `play`; after `unlock()` it plays at the position for the fake clock.
  - a track with `startedAt` 10 s ago and `position` 5 seeks to 15.
  - a not-looping track whose time is past its duration is not played.
  - removing a key pauses its element; the same key hidden then shown (same `startedAt`) calls neither `pause` nor a seek.
  - gain is `volume/100 × localVolume`; `setHiddenMuted(true)` zeroes only hidden tracks; `setDeviceMuted(true)` zeroes all.
  - seven playing tracks, the first not looping: the first is stopped.
  - a rejected `play()` (`NotAllowedError`) flips `locked` to true.
- [ ] **Step 3:** Run; expect failures.
- [ ] **Step 4:** Implement the engine, then the provider and hooks. Provider test: `hiddenPlaying` is true only while a hidden track is playing.
- [ ] **Step 5:** Run the two test files and `tsc`. Expected: pass.

---

### Task 8: The controls, and the run screen

**Files:**
- Create: `apps/web/src/components/audio/audio-controls.tsx` (+ test), `apps/web/src/components/run/use-run-audio.ts` (+ test), `apps/web/src/components/audio/device-mute-button.tsx`
- Modify: `apps/web/src/components/run/run-play-pill.tsx`, `run-play-card.tsx`, `run-library-list.tsx`, `run-element-panel.tsx`, `apps/web/src/components/table-shell/use-scene-items.ts`, `table-shell.tsx`, `apps/web/src/app/(app)/stories/[id]/run/run-table.tsx`, `run-table-header.tsx`, and the live-edit table (`live-table.tsx`; find with `grep -rn "live-table" apps/web/src`)

**Consumes:** `sa_setSceneElementAudio`, `AudioPlayerProvider`, `useAudioPlayer`, `useTrackProgress`, `SceneItem.audio`.

**Produces:**

```ts
// audio-controls.tsx — presentation only; draws
// [play/pause] [progress, seekable or read-only] [m:ss / m:ss] [loop] [volume]
export function AudioControls(props: {
  progress: TrackProgress | null;
  loop: boolean; volume: number;                 // 0..100
  size?: "pill" | "card";
  disabled?: boolean;                            // no file yet
  onPlayPause?: () => void;                      // absent: no play button (players)
  onSeek?: (seconds: number) => void;            // absent: read-only bar
  onLoop?: (loop: boolean) => void;              // absent: loop shown, not pressable
  onVolume: (volume: number) => void;
  forPlayers?: { value: boolean; onChange: (v: boolean) => void };   // the run screen's switch
}): JSX.Element;
// use-run-audio.ts
/** The run screen's audio: one item's state and its commands, and the tracks for the provider. */
export function useRunAudio(args: { idStory: number; idStoryScene: number | null; local: boolean }): {
  tracks: AudioTrack[];
  controlsFor: (item: SceneItem | LibraryItem) => Omit<Parameters<typeof AudioControls>[0], "size"> | null;
};
```

Behaviour:
- Buttons are `IconButtonWithTooltip` with lucide `Play`, `Pause`, `Repeat`, `Volume2`/`VolumeX`; loop is `aria-pressed`; the bar is a Chakra `Slider` named "Position", volume a `Slider` named "Volume" in a popover on the pill size and inline on the card size.
- `useRunAudio` holds each scene link's audio state in memory, seeded from `SceneItem.audio`, changed optimistically and reconciled with the action's answer (`useOptimisticAction`); a refusal puts it back and shows the error inline. An effect's playing lives only here. Every item with state, playing or not, is in `tracks` (the engine decides what sounds), with `key = String(idSceneElement)`.
- The run screen always plays what it commands, whatever `forPlayers` says.
- `local: true` (the live-edit page, a `COMPLETE` scene, a library row not in the scene, no scene on the table) never calls the action: commands change memory only, with `key = "local:" + idElement`.
- Leaving a scene on the run screen clears the in-memory state (the server pauses it, Task 6).
- `DeviceMuteButton` (a speaker toggle wired to `deviceMuted`) goes in `run-table-header.tsx`.
- Audio pills and cards show the controls under the name; a card keeps its cover. No other kind's pill or card changes.

- [ ] **Step 1: Failing tests:**
  - `AudioControls`: without `onPlayPause` there is no button named Play or Pause; with `disabled` the play button is `aria-disabled` and pressing it calls nothing; pressing loop calls `onLoop(true)`.
  - `useRunAudio`: play on a background link calls `sa_setSceneElementAudio` with `{ playing: true }` and its track reads playing before the action answers; a refusal puts it back; with `local: true` no action is called and the track still plays; turning off `forPlayers` keeps the run screen's track playing.
  - `run-play-pill.test.tsx`: an `AUDIO` item renders a Play button; a `PERSON` item renders none.
- [ ] **Step 2:** Run; expect failures.
- [ ] **Step 3:** Implement the controls, the hook, then wire the pill, card, library row and panel. Mount `AudioPlayerProvider` in `run-table.tsx` and the live-edit table, above the play space.
- [ ] **Step 4:** Run the touched tests, the hydration guard (`style-prop-order`), `tsc`. Expected: pass.

---

### Task 9: The players' table

**Files:**
- Create: `apps/web/src/components/audio/audio-symbol.tsx` (+ test), `apps/web/src/components/play/use-play-audio.ts` (+ test)
- Modify: `apps/web/src/components/play/play-pill.tsx`, `play-card.tsx`, `play-header.tsx`, `use-play-scene.ts`, `apps/web/src/app/(app)/stories/[id]/play/play-table.tsx`

**Consumes:** `PlayScene.hiddenAudio`, `pulsedAudioOf`, `AudioPlayerProvider`, `AudioControls`.

**Produces:**

```ts
// use-play-audio.ts
/** The tracks a players' table should be sounding: shown links' audio, hidden audio, and effects heard by pulse. */
export function usePlayAudio(scene: PlayScene): {
  tracks: AudioTrack[];
  onPulse: (event: ScenePulseEvent) => void;     // takes audio.state; ignores every other action
};
// audio-symbol.tsx
/** The speaker: asks for the unlocking click while locked; otherwise mutes and unmutes hidden audio. Draws nothing when neither applies, unless `always`. */
export function AudioSymbol(props: { always?: boolean }): JSX.Element | null;
```

Behaviour:
- Tracks: every item with `sceneElement.audio` (`hidden: false`), every `hiddenAudio` entry (`hidden: true`), and every effect state received by `audio.state` pulse, keyed by `String(idSceneElement)`; a pulse for a link not among the scene's items is `hidden: true`. A pulse with `startedAt: null` stops that effect.
- Effect states are dropped when the scene's `idStoryScene` changes. They are **not** dropped when `scene.changed` arrives for the same scene, nor when a link leaves `items` while `hiddenAudio` names it.
- `AudioSymbol` shows while `locked` and there is at least one track that should be playing, or while `hiddenPlaying`. It sits in `play-header.tsx`'s right-hand group.
- The play pill and card draw `AudioControls` with `onVolume` (the player's own, `setLocalVolume`) and no `onPlayPause`, `onSeek`, `onLoop` or `forPlayers`.
- `play-table.tsx` chains `onPulse` with its existing picture pulse handler.

- [ ] **Step 1: Failing tests:**
  - `use-play-audio`: a shown link's audio is a track; moving it to `hiddenAudio` keeps the same key with `hidden: true`; an `audio.state` pulse adds an effect track; a pulse with `startedAt: null` removes it; re-rendering with the same `idStoryScene` keeps effect tracks; a new `idStoryScene` drops them.
  - `AudioSymbol`: renders nothing with no hidden audio and unlocked; while locked with a playing track, pressing it calls `unlock`; with hidden audio playing, pressing it sets `hiddenMuted` and it reads `aria-pressed`.
  - `play-pill.test.tsx`: an audio item has a Volume control and no Play button.
- [ ] **Step 2:** Run; expect failures.
- [ ] **Step 3:** Implement and wire.
- [ ] **Step 4:** Run the touched tests and `play-table.test.tsx`. Expected: pass.

---

### Task 10: The display table

**Files:**
- Modify: `apps/web/src/app/(app)/stories/[id]/table/passive-table.tsx`, `passive-pill.tsx`, `passive-table.test.tsx`

**Consumes:** `usePlayAudio`, `AudioPlayerProvider`, `AudioSymbol`, `useTrackProgress`.

- [ ] **Step 1: Failing tests:** the table renders the speaker for a guest with no account whenever any track exists (`<AudioSymbol always />` semantics: here it is the device's only audio control, so pressing it while unlocked toggles `deviceMuted`, not `hiddenMuted`); an audio pill shows a progress bar and no Volume control.
- [ ] **Step 2:** Run; expect failures.
- [ ] **Step 3:** Implement: mount the provider with `usePlayAudio(scene).tracks`; place the speaker in the upper right beside the existing eye, visible to guests too; give `AudioSymbol` a `mutes?: "hidden" | "device"` prop (default `"hidden"`) for this. `PassivePill` draws a read-only progress bar for an audio item. Update the table's doc comment, which says nothing on it is pressed.
- [ ] **Step 4:** Run `passive-table.test.tsx` and the Task 9 symbol test. Expected: pass.

---

### Task 11: Whole-feature verification

- [ ] **Step 1:** `just test`. Expected: all pass. `npx tsc --noEmit -p apps/web` and the workspace's lint script: clean.
- [ ] **Step 2:** `npx prettier --print-width 100 --check` over every file touched.
- [ ] **Step 3:** In the browser, on local story 40418 only (the sandbox story; never another): create an Audio element of each mode with a short mp3, play each from the run screen with the play page open in a second window and the display table in a third. Check: the unlocking click, hide-while-playing, loop switched mid-play, reload of the play page mid-track, scene change, "Play for players" off, "Mute this device". Record what was seen and what could not be checked (iOS).
- [ ] **Step 4:** Update `apps/web/docs/standards.md` where it lists what `table-shell` and the tables share, with one line on `components/audio/`.
