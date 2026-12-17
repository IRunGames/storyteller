# Intro scene: a "last time" recap at the table

Design, 2026-12-16. Status: awaiting approval. Reviewed once by a builder check.

## Intent

A sitting usually opens with a recap of the one before. Today the storyteller
has nothing at the table for that: the previous session's summary and its
scenes are on the storyboard and the session page, away from the run and play
pages. Intro mode puts them on the table as a scene of its own, so the
storyteller and the players look at the same recap, and the storyteller can
still lay out elements in stacks under it (recurring handouts, the party, a
map).

## What it is

An **intro scene** is a row of `story_scenes` with `kind = 'INTRO'`; every
other scene is `'STANDARD'`. It is an ordinary scene in every respect
(status workflow, stacks, elements, cover, text, chat divider, storyboard
card, Scene menu row) with three differences:

1. On the run page, the play page and the display table
   (`/stories/[id]/table`), above its stacks, it shows a **recap**
   of the previous session: a collapsible details card, then that session's
   scene cards, tiled in played order.
2. A session holds at most one.
3. It is **scene 0** of its session.

"Previous session" always means the session numbered just before the intro
scene's own session (`story_scenes.id_story_session`), in the story's opening
order, as `v_story_sessions.session_number` counts. It is worked out when the
recap is read, never stored.

## Decided with the user

- Intro mode is a line in the run page's Scene menu, below Create new scene
  and above the scene list.
- Choosing it creates the intro scene in the session being played and puts the
  table on it, ACTIVE.
- The recap shows the **previous** session's details and scenes, not the
  current one's.
- A second intro in the same session is not made. The system says the session
  already has one and offers to switch the table to it.
- When the previous session has an intro scene, creating a new one offers to
  duplicate that scene's elements.
- The intro scene is ordinary elsewhere: it has a storyboard card and a row in
  the session's scene lists.
- It is scene 0 of its session.
- `story_scenes.kind`, holding STANDARD or INTRO.
- Approach B below.
- The recap also shows on the display table, read-only; a guest there sees
  what a player sees.
- Players keep the storyboard's rule (session DONE, scenes COMPLETE), and the
  storyteller's panel says what the players cannot see yet.
- The scene cards have a collapsible of their own, beside the details card's.
- The session's link is kept: when it is filled in, it is a link in the upper
  right of the details card.

## Approaches

**A. The recap travels with the scene.** `spaceFor` (storyteller) and
`sa_getPlayScene` (players) load the previous session and its cards when the
scene is an intro. One round trip, but both loaders, `RunPlaySpace`,
`PlayScene` and their large test suites learn about sessions and storyboard
cards, and the storyboard's who-sees-what rules are written a second time for
the player path.

**B. The table carries only the kind; a recap panel loads itself.** (chosen)
The loaders add `kind` to the scene they already return. When it is INTRO, the
run and play pages draw one shared recap panel above the stacks, which calls
its own server action. That action reuses the storyboard's queries and access
rules. Costs one extra fetch when the intro opens. Chosen because the session
and scene visibility rules stay in one place and nothing changes for a
standard scene.

**C. Snapshot the recap into the intro scene's text at creation.** Rejected:
the cards would be dead copies with none of the storyboard card's behavior,
and stale once a scene is edited.

## Database

One-time migrations made with `just new`, idempotent, nothing under
`migrate:down`; see `db/README.md` and
`db/migrations/20261213220504_add_story_scenes_element_view.sql` for the
pattern to copy.

- `story_scenes.kind`, NOT NULL, default `'STANDARD'`, made through the
  `_tables` metatable's kind feature (`p_kind_values := ARRAY['STANDARD',
  'INTRO']`, as `decks.kind` is), so it is an enum the metatable owns. A
  plain varchar named `kind` is refused by the metatable's procedures, which
  treat that name as the table's kind column. With a column comment.
- A partial unique index on `(id_story_session) WHERE kind = 'INTRO'`, so the
  one-per-session rule holds under a race. A scene whose session was deleted
  has a null session and is not held by it.
- `v_story_scenes` rebuilt (`just view v_story_scenes`) with `kind` in both
  column lists and a new `scene_number`:
  - an INTRO scene with a session is `0`, from the moment it is made,
    whatever its status;
  - a STANDARD scene is numbered as today, but among the STANDARD scenes of
    its session only (add `kind` to the window's partition), so the first
    finished standard scene is still 1;
  - an INTRO scene with no session is null, as any unplayed scene.
  No `CASCADE`: check what depends on the view and recreate it deliberately.
- Drizzle: `kind` on `storyScenes` and `vStoryScenes` in `db/schema.ts`;
  `views.test.ts` covers the view's columns.

Because the storyboard orders by `scene_number asc nulls last`, the intro
sorts first in its session's lane with no change there. Callers that read
`sceneNumber` must treat 0 as a number and not as absent (the card's
`sceneNumber === null` test already does; check `prep-scenes.tsx`,
`lib/scenes.ts`, `components/prep/actions.ts` and the preview actions).

## Server

All reads and writes are server actions that check the session and the user
row first, named `sa_…`, as `standards.md` says.

### Kind on the table's scene

`RunScene` and `PlayScene["scene"]` gain `kind`. `spaceFor`,
`sa_getPlayScene` and `sa_listRunScenes` select it. Optional on the type, as
`wideTags` is, so hand-built fixtures need not say; absent reads as STANDARD.
A `SCENE_KINDS` constant and type go in `lib/scenes.ts`.

### Starting an intro (`components/run/actions.ts`)

`sa_getIntroState(idStory)` for the menu item, storyteller only:

```ts
{
  /** The intro scene of the session being played, if it has one. */
  existing: { idStoryScene: number } | null;
  /** The previous session's intro scene, when it has elements to copy. */
  previous: { idStoryScene: number; elementCount: number } | null;
}
```

Null when no session is being played.

`sa_startIntroScene(idStory, { copyPrevious: boolean })`:

- Refused with no session being played, or for anyone but the storyteller.
- When the session already has an intro, nothing is made; the answer is
  `{ ok: false, existing: idStoryScene }` so the client can offer the switch.
  The unique index's violation is caught and answered the same way.
- Otherwise, in one transaction: `createScene` with `kind: 'INTRO'`, the
  title "Introduction" and the session; when `copyPrevious` is true and the
  previous session has an intro, the copy below; then `putSessionOn`. Publishes
  as `sa_createRunScene` does and answers with the play space.

`createScene` (`db/scenes.ts`) takes an optional `kind`.

Switching to the existing intro is the existing `sa_loadRunScene`.

### Copying the previous intro's elements

Every link in the previous intro scene is copied, as `sa_copySceneElements`
copies a link (standing, shown field, label, private notes, link, info shown,
stat blocks as play left them, the link's pictures; never pinned). So that
each lands in the stack it stood in, the new intro first takes the previous
intro's `tags`, `wide_tags`, `element_view` and `card_size` in place of the
story's standard tags. The copy core of `sa_copySceneElements` is extracted
into a `db/` helper that runs in a caller's transaction, and both the action
and `sa_startIntroScene` use it; the action's behavior does not change.

### The recap (`components/storyboard/actions.ts`)

`sa_getIntroRecap(idStory, idStoryScene)`:

```ts
type IntroRecap = {
  isStoryteller: boolean;
  /** The previous session with its cards, or null when there is none to show. */
  session: (StoryboardSession & { link: string | null }) | null;
};
```

- Access is the storyboard's (`openBoard` / `storyAccess`). Null for no
  access, or a scene that is not this story's or not an INTRO.
- `session` is null when the intro has no session, or its session is the
  story's first.
- The storyteller gets the previous session whatever its status, with every
  scene attached to it. Anyone else gets it only when it is DONE, with only
  its completed scenes, and notes, lingering questions and link only at the
  table (not a public reader), exactly as the storyboard does today.
- INTRO scenes are left out of the cards: the recap shows what was played, not
  the previous recap.
- Cards are `StoryboardScene`, in the storyboard's order.
- A guest seated at the story's display table is answered as a player is.
  Today the storyboard's access is account-only (`requireAccount`,
  `storyAccess`), so this action and `sa_getStoryboardScene` (the card's
  Elements panel) take a guest through the rule the display table's own
  reads use, for the story they are seated at and no other, and
  `test/guest-gate.test.ts` gains their entries. The storyboard page itself
  stays account-only.
- For the storyteller, `session.status` and each card's `status` are what the
  panel's "players cannot see this yet" marks are worked out from; nothing
  more is sent.

To share this, the storyboard's query helpers (`openBoard`, `sceneRows`,
`card`, and the session row shape) move from the storyboard page's
`actions.ts` to `db/storyboard.ts`. `sa_getStoryboardScene` moves to
`components/storyboard/actions.ts` with `sa_getIntroRecap`, since the shared
card's Elements panel calls it. The page keeps its own page-only actions.
`components/` never imports from `@/app/`.

## UI

Chakra UI v3, per `standards.md`. No look-and-feel change to the storyboard:
the moved card draws and behaves exactly as before.

### Scene menu (`run-scene-select.tsx`)

A `Menu.Item` "Intro mode" between Create new scene and the separator.
Disabled with no session being played, with the same title text the scene rows
use. On select it calls `sa_getIntroState`, then:

- **Existing intro, table not on it:** a dialog saying this session already
  has an introduction, with Switch to it and Cancel. Switch calls
  `sa_loadRunScene`.
- **Existing intro, table on it:** the same dialog without the switch button,
  saying the table is already on it.
- **No existing, previous intro with elements:** a dialog with one checkbox,
  on by default, to copy the N elements from the last session's introduction,
  and Start.
- **Otherwise:** `sa_startIntroScene` at once, no dialog.

An `{ ok: false, existing }` answer from `sa_startIntroScene` opens the first
dialog. Errors toast as the menu's other actions do. The dialog is its own
file beside the page (`run-intro-dialog.tsx`), since only this page uses it.

### Shared pieces moved to `components/storyboard/`

`scene-card.tsx` and `scene-elements-panel.tsx` move from the storyboard
page's folder, unchanged but for imports, since two pages now use them.

### Recap panel (`components/storyboard/intro-recap.tsx`)

Drawn by the run page, the play page and the display table
(`passive-table.tsx`) above the stacks, when the table's scene is an INTRO.
Props: `idStory`, `idStoryScene`. It fetches `sa_getIntroRecap` on mount,
when the scene changes, and whenever the table reloads its scene on the
story's scene-changed event, so a session or scene the storyteller finishes
reaches the players' recap without a reload. While loading
it holds no layout hostage: the stacks draw at once. With `session: null`, or
on a failed fetch, it draws nothing (a failed fetch also toasts for the
storyteller).

- **Details card.** Collapsible, open at first; open or closed is each
  viewer's own and is not sent to other tables. Its head is the session as the
  Timeline heads it (`sessionHeading`) and its date (`LocalDate`). Inside, a
  labelled list of the fields that have a value: Summary, Notes and Lingering
  questions. When the session's link is filled in, a link icon in the card's
  upper right opens it in a new window; it stays visible with the card
  collapsed. (Nothing in the app writes `story_sessions.link` today; adding a
  field for it is not part of this work.) With no field
  set, only the head shows and there is nothing to collapse.
- **Scene cards.** Under a "Scenes" line that collapses them, open at first
  and each viewer's own as the details card's is: the previous session's
  `SceneCard`s in a wrapping row
  (tiled, not the storyboard's sideways scroller), in order. `canEdit` is
  `isStoryteller`, so the storyteller has the pencil and everyone has Details,
  Elements and expand, as on the storyboard. With no cards, nothing is drawn
  here.

- **What the players cannot see yet (storyteller only).** When the previous
  session is not DONE, the details card says the players see no recap until
  it is. When it is DONE, each card whose scene is not COMPLETE is marked as
  not shown to the players. On the run page each mark has a button beside it
  that finishes the thing it names (the session to DONE, the scene to
  COMPLETE) through the existing workflow actions, which publish as they do
  today; the panel then reads the recap again. The marks are the panel's, in
  a slot the card offers, and the storyboard's own cards do not show them.
- **Display table.** The same panel with `canEdit` false: no pencil and no
  marks. Details, Elements, expand and the two collapsibles work, as they
  change nothing but the viewer's own screen.

A complete intro scene shows its recap under the table's usual locked
treatment, readable.

## Non-goals

- The recap does not update live on other tables when a recap card's words
  are edited; a table sees the change when it next loads the intro, as the
  storyboard does.
- The scene preview page, the live-edit page and the scene edit page draw an
  intro scene as a standard one, without the recap.
- No way to turn a standard scene into an intro or back.
- Duplicate scene on an intro makes a STANDARD copy.
- Nothing about the intro is shown on the waiting room.

## Anti-goals

- A player must never see through the recap anything the storyboard would not
  show them: no unfinished session, no scene that is not complete, no private
  notes.
- A standard scene's loading, drawing and tests must not change beyond
  carrying `kind`.
- The storyboard must look and behave as before, apart from an intro scene's
  card appearing first in its lane as Scene 0.

## Calls made by the designer (not the user's)

- Title "Introduction", editable afterwards like any scene title.
- The intro is 0 from creation, not only once completed, so it always sorts
  first in its lane; standard scenes are numbered without it.
- The card's line reads "Scene 0" by the existing rule; no special wording.
- Intro scenes are left out of recap cards.
- Copying takes every element, and the previous intro's stacks and element
  view with them, behind one checkbox that is on by default.
- The first session's intro has stacks only.
- The details card is open at first.
- The link is shown to those at the table (players and guests), not to a
  public reader, as the session's notes are.
- The marks' finish buttons are on the run page only.
- The display table's cards keep Details, Elements and expand.
- An intro scene stays in the session it was made in: the scene edit form's
  session select is disabled for it and `sa_updateStoryScene` refuses a
  change of session for an INTRO. An intro whose session was deleted has
  none; when it is loaded onto a session that already has an intro,
  `putSessionOn` leaves it without a session instead of assigning this one,
  so the unique index is never hit from there. With no intro in the session
  yet, it is assigned as any scene is.
- The menu item is disabled with no session being played.
- An intro loaded again in a later session keeps its own session, so its
  recap stays that of the session before its own.

## Left to the builder

- Exact placement and spacing of the recap in `run-scene-section` / the play
  space, and the card tile gap, following the surrounding code.
- Dialog wording.
- How the copy core is factored, provided `sa_copySceneElements` behaves as
  before.
- Tests, per `standards.md`: behavior, located by name, no assertions on
  copy. At least: the view's numbering (intro 0, standards from 1, no
  session null); one intro per session, including the race answer; the copy
  keeping stacks; the recap's visibility for storyteller, player, guest and
  public reader; the storyteller's marks; an intro refusing a change of
  session; the menu's four paths.
