# Audio elements

## Intent

The storyteller wants sound at the table: short sound effects (a door slam, a
roar) and background audio (music, ambience) that runs under a scene. Audio
is an element like any other, so it is prepared, filed, covered and described
the way people, places and things are, and it is played from the run screen
for everyone at the table.

## Goals

- A sixth element kind, `AUDIO`, with every detail another element has: cover
  and other pictures, title, description, notes, private notes, link, tags.
- Audio files as a third kind of attachment, beside pictures and PDFs.
- An audio element's pill and card, in every view, carry play/pause, a
  progress bar, a volume control and a loop switch.
- Play on the run screen plays the element on the players' screens, unless
  the storyteller switches that off for the element.
- Loop can be switched before playing or while playing.
- A hidden audio element can still play. While one does, the play page shows
  an audio symbol that mutes on a click.
- Several audio elements can play at once.

## Non-goals

- Audio that carries on across a change of scene. Audio stops when the table
  moves to another scene.
- A different audio file for an element in one scene (the way a scene link
  can carry its own cover).
- Playlists, crossfades, fades in or out.
- Sample-exact sync between players. Within a second or so is enough.
- Typed links to audio on other sites. An audio file is uploaded.

## Anti-goals

- A hidden element's name, description or pictures reaching a player because
  its audio is playing.
- A player's volume or mute changing what anyone else hears.

## Constraints

- Browsers refuse to start sound on a page the person has not yet clicked or
  typed on. The play page has to ask for that one click.
- The state topic is readable by every player, so nothing a player may not
  know goes on it (see `toPublicElement` in `lib/realtime/events.ts`).
- House rules in `apps/web/docs/standards.md` and `db/README.md`: server
  actions named `sa_…` that authorise first, one-time migrations through
  `just new`, no `DROP … CASCADE`, Chakra v3, lucide icons, tests on
  behaviour and never on copy.

## Approaches

1. **Saved playback state on the scene link for every audio element.** A late
   joiner hears everything in step. One code path. Costs a migration and
   clock arithmetic.
2. **Pulses only**, as the picture tack is. Least code, but background music
   is silent for anyone who joins late or reloads, and the run screen forgets
   what is playing on a refresh.
3. **Both: pulses for effects, saved state for background.** Each audio
   element is marked as an effect or as background. Two code paths.

**Picked: 3**, by the user.

## Design

### Effect or background

An audio element is one or the other, chosen on its form and changeable
later: a new column `elements.audio_mode`, `EFFECT` or `BACKGROUND`, held by
a CHECK, null for every other kind and required for `AUDIO`. *(My call: on
the element, not the scene link, since a roar is an effect wherever it is
used. A new audio element starts as `EFFECT`.)*

### The file

- The upload route (`app/api/blob/upload/route.ts`, limits in
  `lib/image-uploads.ts`) also accepts `audio/mpeg`, `audio/mp4`,
  `audio/x-m4a`, `audio/wav` and `audio/x-wav`, by the path's
  extension as a PDF's is, up to 50 MB. *(My call on types and size.)* Ogg is left out because
  Safari does not play it.
- An audio attachment is told apart by its content type, as a PDF is
  (`isPdf` in `lib/attachments.ts` gets a sibling `isAudio`). Like a PDF it
  is never a cover, never drawn on, and never shown as a picture. Three
  places hard-code "a picture is whatever is not a PDF" and must exclude
  audio too, or an element's audio file becomes its cover:
  `db/covers.ts` (`coverFirstPicture`), `db/attachment-url.ts` and
  `db/scene-items.ts`. `attachmentFileSchema` in `lib/attachment-schemas.ts`
  caps every non-PDF at 10 MB, and the uploader's accept list and size limit
  are per holder kind (`components/uploads/use-attachment-uploads.ts`).
- Unlike a PDF, audio is accepted in the story's pool and on an `ELEMENT`
  holder, and nowhere else. It can be marked a story resource and shared
  with the players, as a picture can (see "Audio as a story resource").
- An element's audio is its `ELEMENT` attachment use tagged `audio`
  (a constant beside `COVER_TAG`), at most one per element, held by a partial
  unique index as the cover's is. *(My call.)* Attaching a second audio file
  replaces the tag's holder, as choosing a new cover does.
- The element form, the new-element popover and the run panel offer the
  audio file for an `AUDIO` element: upload, or pick one from the story's
  pool. An `AUDIO` element with no file yet is allowed; its controls are
  disabled until it has one.

### Controls

One shared component, used by the run pill, run card, play pill, play card,
the big-text view and the library row:

```
[▶/⏸]  ━━━━━━●────────  1:12 / 3:40   [⟳ loop]  [🔊 ━━●──]
```

- **Run screen:** play/pause, seek on the progress bar, loop and volume all
  act for the table. A switch, "Play for players", on by default and saved
  per scene link, makes them act for the storyteller alone when off.
- **Library and prep (element not in a scene):** the controls audition the
  file locally and send nothing.
- **Play screen, a visible element:** the progress bar follows the table and
  is read-only. Volume and mute are the player's own and stay in their
  browser. Play/pause is not offered to players. *(My call: the storyteller
  runs the table's sound; a player who wants quiet mutes.)*
- **Volume:** the storyteller's level is what each player's audio starts at.
  What a player hears is the storyteller's level times their own.

### Background: saved state

One new column on `scene_elements`, `playback_info jsonb`, null for a link
that has never been played or set (which is every link of an element that is
not audio). It holds one object, read through a zod schema as the link's
`stat_blocks` are, with a missing or unreadable value reading as the
defaults:

| Key | Meaning | Default |
| --- | --- | --- |
| `startedAt` | ISO time, set while playing: the moment the track was at `position`. Null while paused or stopped. | null |
| `position` | Seconds into the track at `startedAt`, or where it is paused. | 0 |
| `loop` | | false |
| `volume` | 0 to 100. | 100 |
| `forPlayers` | The "Play for players" switch. | true |

*(The user's call: one jsonb column, not five columns that would sit unused
on every other link. The database no longer checks the values, so the
server action's schema is the one guard.)*

- A table works out the position as `position + (now − startedAt)`, taken modulo the track's length when looping, and as
  ended when not looping and past the length. Device clocks are trusted;
  a skew of a second is within the goal.
- The run screen writes it through one server action (play, pause, seek,
  loop, volume, for-players), which publishes as below.
- `loop`, `volume` and `forPlayers` are used by effects too, so an
  effect's settings survive a refresh; only an effect's playing is unsaved.
- The public scene-element message (`publicSceneElementSchema`) gains an
  optional `audio` object: the file's address and the four playback fields.
  It is present only while `forPlayers` is on. The players' read
  model (`sceneItems` and `sceneLink` in `db/scene-items.ts`, read by
  `sa_getPlayScene`) returns the same, so a player who loads the page
  mid-track starts in step. The storyteller's read model
  (`db/scene-space.ts`) carries the fields too.
- With `forPlayers` off, the storyteller's own read still returns the
  state, and the run screen plays it locally.

### Effects: pulses

One new action on the existing `scene_element.custom` message,
`audio.state`, carrying the effect's whole playback state (the file's
address, start time, position, loop, volume), so a table treats an effect
and background audio alike. Nothing is written for the playing itself. A table that was not listening does not hear the effect. The
run screen holds an effect's playing state in memory. With "Play for
players" off, no pulse is sent.

### Hidden elements

A hidden link (status `SCENE_ELEMENT_HIDDEN`, `lib/scene-elements.ts`) is
never sent to the players today, and that stays so. Hiding publishes
`scene_element.removed`, the same message a deletion sends, so the player
does not stop a link's audio on `removed` alone: it stops when the hidden
audio list no longer names the link either. For audio:

- **Background:** a new message type, `scene_audio.changed`, carrying only
  `idStoryScene`, `idSceneElement`, the file's address and the playback
  fields. The players' read model returns the same list ("hidden audio") for
  a page load. Hiding a playing element moves it from the element message to
  this one; showing it moves it back; neither interrupts the sound.
- **Effects:** the pulse already names ids and carries the address, so it is
  sent as for a visible element.
- **Known limit:** the file's address includes the uploaded file's name, so
  a player who inspects the page's network traffic can read it. *(My call to
  accept for now; renaming uploads to opaque paths is a separate change.)*

### The audio symbol on the play page

One button in the play header (`play-header.tsx`), a speaker icon:

- Shown whenever hidden audio is playing, or whenever sound is waiting on
  the browser's first click.
- Clicked while sound is blocked, it unlocks sound and starts whatever
  should be playing, at the right position.
- Clicked otherwise, it mutes and unmutes all hidden audio for this player.
  The mute is remembered for the session in the browser.

### Playing it

One player per table, mounted once above the play space so that sound does
not stop when a pill unmounts (a view switch, a stack collapsing, an element
being hidden). It is built on the Web Audio API, because sound must work on
iPhones and iPads, where Safari ignores `volume` on a media element and may
refuse a sound that starts after the unlocking click: one `AudioContext`,
resumed by that click, with a source and a gain node per playing link, keyed
by `idSceneElement`. The controls read and command it through context. The
run screen, the play screen and the display table mount the same player.

- **Display table** (`app/(app)/stories/[id]/table/passive-table.tsx`): it
  plays everything the players hear. It has no header, so the one speaker
  symbol sits in a corner of the table and is its only audio control: it
  takes the unlocking click and then mutes and unmutes all sound on that
  device. Its pills show the progress bar and carry no volume.
- **Mute this device, on the run screen:** a speaker toggle kept in that
  browser alone, which silences the run screen without changing what the
  table hears. It is for a run screen and a display table sharing one
  computer, where the track would otherwise sound twice.
- **Suspending or ending a session** (including by the inactivity check in
  `components/sessions/actions.ts`) writes every playing background link of
  the story as paused, so nothing starts by itself when the scene is next on
  the table. A run tab that is simply closed leaves the state as it is; the
  inactivity check catches it.

- A move to another scene stops and drops every audio element.
  `scene.changed` is also published for the same scene (stacks, element
  view, status, a player saving the scene's text), so the player compares
  `idStoryScene` and stops only on a real move. On the run screen, leaving a
  scene also writes its playing background links as paused.
- A COMPLETE scene refuses every write and the existing pulse
  (`writableScene` in `components/scene-elements/actions.ts`). Audio follows:
  on a complete scene the controls audition locally and reach no one.
- The live-edit page (`/stories/[id]/scenes/[idScene]`) reuses the run table
  without the tack, on purpose. Its audio controls audition locally too and
  write no playback state.
- A link removed from the scene, or an element deleted, stops its audio.

### Audio as a story resource

*(Added after the first build, at the user's request.)*

- An audio file's card carries the two boxes any file has, Story resource
  and Players see it, and the Resources menu lists it. Its row is played,
  not opened in a new tab.
- **At the run table, while what it plays reaches the table** (a session
  being played, on a scene that is not complete): the press puts the file's
  sound into the scene and starts it for everyone, as background audio
  (`sa_addResourceAudio`, then the pill's own play). The story's first Audio
  element that plays the file is used, and its first link to the scene; with
  none, an element is made, named after the file and Background, and linked
  under the scene's first stack. A link made this way is hidden from the
  players unless the file is marked Players see it; they hear it either
  way. A sound already playing is left to play. From there it is an
  ordinary Audio element, with its controls on its pill.
- **Anywhere else** (the run table with no session being played or on a
  complete scene, the story's page, the storyboard, a player's menu for a
  file they see): it plays on that device alone, with play or pause and a
  volume in the menu's preview pane, and sends nothing. It stops when the
  submenu closes.

## Left to the builder

- The migrations' exact form, following `db/README.md`: the enum value, the
  new columns, the `_tables` metatable rows, and recreating the views that
  read `scene_elements` and `elements` without CASCADE.
- Where the new kind needs a label, an icon and a column: `ELEMENT_KINDS`
  in `lib/elements.ts` and whatever lays out from it (the Prep Work board).
- The look of the controls at each card size and in a pill, keeping every
  other element's look unchanged.
- File and component names, and how the work splits into steps.
- Test coverage, in the house style.
