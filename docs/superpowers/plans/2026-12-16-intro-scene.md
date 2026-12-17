# Intro Scene Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An INTRO kind of scene that the storyteller starts from the run page's Scene menu and that shows, on every table, a recap of the previous session above its stacks.

**Architecture:** `story_scenes.kind` marks the scene; the table loaders only carry the kind. A shared recap panel in `components/storyboard/` loads itself through `sa_getIntroRecap`, which reuses the storyboard's queries and access rules moved to `db/storyboard.ts`. Starting an intro is one transaction in `components/run/actions.ts` that can copy the previous intro's links through a copy helper extracted from `sa_copySceneElements`.

**Tech Stack:** Next.js App Router, Chakra UI v3, Drizzle, Postgres with dbmate, `node:test` + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-16-intro-scene-design.md`. Read it first; this plan argues from it.

## Global Constraints

- Read `apps/web/docs/standards.md` before touching `apps/web`, and copy the file it names for each pattern.
- **Never `git commit` or push.** Each task ends with its tests passing and the work left in the tree.
- Every exported server action is named `sa_…`, opens with its gate (`requireAccount()` or `requireUser()`) as its first statement, and checks the story's ownership or access before reading or writing.
- Client components import their server action directly; never pass one as a prop.
- `components/` never imports from `@/app/`. A file only one page uses sits beside that `page.tsx`.
- Migrations: `just new <name>`, idempotent, nothing under `-- migrate:down`, never `DROP … CASCADE`. Views: edit `db/views/<view>.sql`, then `just make_view <view>` (see `db/README.md`), then `just migrate`.
- Kind values are exactly `'STANDARD'` and `'INTRO'`. The intro's title is exactly `Introduction`.
- Tests: behavior only, located by accessible name; never assert tooltip text or other copy. Database tests use `describeWithDb` with a test user of their own and fixtures they remove; never an `@irun.games` account.
- Format touched files with `npx prettier --write --print-width 100 <files>`.
- Chakra style props on any one element keep the order used elsewhere for the same set of props (`src/test/style-prop-order.test.ts` guards it).
- Comments say why, in prose, with no analogies.
- The storyboard page must look and behave as before, apart from an intro's card appearing first in its lane as Scene 0.
- Browser checks use local story 40418 only.

## Review Focus

1. **Scene number 0 read as absent.** Any `sceneNumber ? … : …` or `|| null` drops Scene 0; the intro must show "Scene 0" and sort first. Test in Task 1 (view) and Task 8 (card).
2. **Nothing to recap.** An intro in the story's first session, or after a session with no scenes, or whose own session was deleted, must load with stacks only and no error. Tests in Task 7.
3. **Two starts at once.** A double press or a second tab must leave one intro in the session and answer the loser with the existing one. Test in Task 5.
4. **Nothing to copy.** `copyPrevious: true` when the previous session has no intro, or its intro has no links, still makes the intro, with the story's standard tags. Test in Task 5.
5. **A player's recap leaking prep.** With the previous session not DONE a player and a guest get `session: null`; with it DONE they get only COMPLETE scenes and never an INTRO card. Tests in Task 7.

---

### Task 1: The `kind` column, one intro per session, and scene 0

**Files:**
- Create: `db/migrations/<stamp>_add_story_scenes_kind.sql` (via `just new add_story_scenes_kind`)
- Modify: `db/views/v_story_scenes.sql`, then `just make_view v_story_scenes`
- Modify: `apps/web/src/db/schema.ts` (`storyScenes`, `vStoryScenes`), `apps/web/src/lib/scenes.ts`
- Test: `apps/web/src/db/scene-kind.test.ts` (new), `apps/web/src/db/views.test.ts` (existing, must pass)

**Interfaces:**
- Produces: column `story_scenes.kind`, an enum made by the metatable's kind feature (`p_kind_values := ARRAY['STANDARD', 'INTRO']`), NOT NULL, default `'STANDARD'`; unique index `story_scenes_one_intro_per_session` on `(id_story_session) WHERE kind = 'INTRO'`; `v_story_scenes.kind`; `storyScenes.kind`, `vStoryScenes.kind`; in `lib/scenes.ts`:
  ```ts
  export const SCENE_KINDS = ["STANDARD", "INTRO"] as const;
  export type SceneKind = (typeof SCENE_KINDS)[number];
  export const SCENE_KIND_INTRO: SceneKind = "INTRO";
  export const INTRO_SCENE_TITLE = "Introduction";
  ```

- [ ] **Step 1: Write the failing test** in `scene-kind.test.ts` with `describeWithDb`. Fixtures: one story, one session, inserted through Drizzle. Tests:
  - `"an intro scene is scene 0 of its session from the moment it is made"`: insert an INTRO scene (PENDING) in the session; `v_story_scenes.scene_number` is `0`.
  - `"standard scenes are numbered from 1 without the intro"`: with the intro present, complete two STANDARD scenes in order; their numbers are `1` and `2`; an uncompleted STANDARD scene is `null`.
  - `"an intro with no session has no number"`: INTRO with `id_story_session` null is `null`.
  - `"a session takes one intro"`: a second INTRO insert in the same session rejects with Postgres code `23505`; two INTRO scenes with a null session are both accepted.
  - `"a kind outside the list is refused"`: `kind: 'OTHER'` rejects with `22P02` (not a value of the enum).
- [ ] **Step 2:** `just test --test-name-pattern "scene 0|numbered from 1|one intro|outside the list|no number"`. Expected: FAIL, column `kind` does not exist.
- [ ] **Step 3: Write the migration**, copying the shape of `db/migrations/20261213220504_add_story_scenes_element_view.sql`: the column through `_p_set_and_update_table_features` with `p_kind_values`, as `db/migrations/20261201010043_do_custom_create_decks_table.sql` declares `decks.kind`, NOT NULL with the default, `CREATE UNIQUE INDEX IF NOT EXISTS story_scenes_one_intro_per_session ON story_scenes (id_story_session) WHERE kind = 'INTRO'`, and a `COMMENT ON COLUMN`.
- [ ] **Step 4: Edit `db/views/v_story_scenes.sql`.** Add `sc.kind` / `s.kind` to both column lists and the header comment's `scene_number` paragraph. Replace the `scene_number` expression with:
  ```sql
  CASE
      WHEN s.kind = 'INTRO' AND s.id_story_session IS NOT NULL THEN 0
      WHEN s.kind <> 'INTRO' AND s.completed_at IS NOT NULL
          THEN row_number()
               OVER (PARTITION BY s.id_story_session, s.kind ORDER BY s.completed_at, s.id_story_scene)
      END AS scene_number,
  ```
  Before rebuilding, list what depends on the view (`just psql -c "select dependent.relname from pg_depend d join pg_rewrite r on r.oid = d.objid join pg_class dependent on dependent.oid = r.ev_class where d.refobjid = 'irun.v_story_scenes'::regclass and dependent.relname <> 'v_story_scenes'"`); if anything does, the generated migration drops and recreates it by name. Then `just make_view v_story_scenes` and `just migrate`.
- [ ] **Step 5:** Add `kind` to `storyScenes` (declared as `decks.kind` is in `schema.ts`) and `vStoryScenes` in `schema.ts`, and the constants to `lib/scenes.ts`.
- [ ] **Step 6:** `just test --test-name-pattern "scene 0|numbered from 1|one intro|outside the list|no number"` and `just test src/db/views.test.ts`. Expected: PASS.
- [ ] **Step 7:** Grep `sceneNumber` in `apps/web/src` (non-test) and fix any truthiness test to a `=== null` / `!== null` test. Known readers: `storyboard/scene-card.tsx` (already `=== null`), `library/prep-scenes.tsx`, `lib/scenes.ts`, `components/prep/actions.ts`, `scenes/[idScene]/preview/actions.ts`. Add one unit test beside any helper changed, asserting 0 is formatted as a number.

---

### Task 2: The table's scene carries its kind

**Files:**
- Modify: `apps/web/src/db/scenes.ts`, `apps/web/src/lib/run.ts`, `apps/web/src/lib/play-scene.ts`, `apps/web/src/db/scene-space.ts` (`spaceFor`), `apps/web/src/components/play/actions.ts` (`sa_getPlayScene`), `apps/web/src/components/run/actions.ts` (`sa_listRunScenes`)
- Test: the existing action test files beside each (`components/run/actions.test.ts`, `components/play/actions.test.ts`, `db/scene-space.test.ts`)

**Interfaces:**
- Consumes: `SceneKind` from Task 1.
- Produces: `NewScene.kind?: SceneKind` (omitted writes the default); `RunScene.kind?: SceneKind`; `PlayScene["scene"]` gains `kind?: SceneKind`. Absent reads as STANDARD everywhere.

- [ ] **Step 1: Failing tests.** In each of the three test files add `"answers an intro scene with its kind"`: make a scene with `createScene({ …, kind: "INTRO" })`, load it (`spaceFor`, `sa_getPlayScene` with a session on it, `sa_listRunScenes`), expect `kind` to be `"INTRO"`; and a standard scene's to be `"STANDARD"`.
- [ ] **Step 2:** Run those three files. Expected: FAIL (`kind` not accepted / undefined).
- [ ] **Step 3:** Implement: `createScene` passes `kind` through; the three loaders select `storyScenes.kind` (`vStoryScenes.kind` in `sa_listRunScenes`) and return it. Add the optional fields to the two types with a docblock in the style of `wideTags`.
- [ ] **Step 4:** Run the three files, then `npm run typecheck -w apps/web`. Expected: PASS, no type errors.

---

### Task 3: An intro stays in the session it was made in

**Files:**
- Modify: `apps/web/src/components/prep/actions.ts` (`sa_updateStoryScene`, `sa_getStorySceneForEdit`), `apps/web/src/app/(app)/(nav)/stories/[id]/scene-form.tsx`, `apps/web/src/components/run/actions.ts` (`putSessionOn`)
- Test: `components/prep/actions.test.ts`, `components/run/actions.test.ts`, the scene form's test file

**Interfaces:**
- Produces: `sa_getStorySceneForEdit` answers the scene's `kind`; nothing new exported.

- [ ] **Step 1: Failing tests.**
  - prep: `"refuses to move an intro scene to another session"`: `sa_updateStoryScene` on an INTRO with a different `idStorySession` answers `{ ok: false, errors: { idStorySession: <any string> } }` and the row's session is unchanged; the same call with its own session and a new title succeeds.
  - run (`sa_duplicateLiveScene` is in `components/live/actions.ts`; put its test beside it): `"loads an orphaned intro without taking the session when the session has one"`: session S has intro A; intro B has a null session; `sa_loadRunScene(story, B)` answers `ok: true`, B's `id_story_session` stays null, S's `id_story_scene` is B. And `"gives an orphaned intro the session when it has none"`: with no intro in S, B's session becomes S.
  - form: `"an intro scene's session cannot be chosen"`: rendered with `kind: "INTRO"`, the session select is disabled.
  - run: `"a duplicate of an intro is a standard scene"` against `sa_duplicateLiveScene`.
- [ ] **Step 2:** Run. Expected: the first three FAIL (the second with a `23505` error); the duplicate test may already pass, in which case keep it as a guard.
- [ ] **Step 3:** Implement. In `putSessionOn`, the UPDATE that assigns `idStorySession` gains a condition: not an INTRO, or no other scene of this session is an INTRO (a `notExists` subquery in the same UPDATE, so it holds inside the transaction). In `sa_updateStoryScene`, compare the parsed session with the stored one for an INTRO and answer the field error before writing. The form disables the select from the `kind` it is given. If the duplicate copies `kind`, make it write STANDARD.
- [ ] **Step 4:** Run the three files. Expected: PASS.

---

### Task 4: The copy of a scene's links, usable inside a transaction

**Files:**
- Create: `apps/web/src/db/copy-scene-links.ts`
- Modify: `apps/web/src/components/scene-elements/actions.ts` (`sa_copySceneElements` calls the helper)
- Test: `apps/web/src/db/copy-scene-links.test.ts` (new); `components/scene-elements/actions.test.ts` must pass unchanged

**Interfaces:**
- Produces:
  ```ts
  /**
   * Copies links of one scene into another of the same story, as
   * sa_copySceneElements describes. `idSceneElements` null copies every link.
   * Answers the new links' ids in the source links' order. Checks nothing
   * about who is asking: the caller has.
   */
  export async function copySceneLinks(
    tx: Tx,
    args: {
      idStory: number;
      idTargetScene: number;
      idSourceScene: number;
      idSceneElements: number[] | null;
      userId: string;
    },
  ): Promise<number[]>;
  ```
  `Tx` is imported from `@/db/decks`, which already exports it.

- [ ] **Step 1: Failing test** `"copies every link of a scene into the stack of the same name"`: source scene with stacks `["", "NPCs"]` and one link in each; target with the same tags; `copySceneLinks(tx, { …, idSceneElements: null })` returns two ids and each copy's tag equals its source's. Second test `"copies nothing from a scene with no links"` returns `[]`.
- [ ] **Step 2:** Run. Expected: FAIL, module not found.
- [ ] **Step 3:** Move the body of `sa_copySceneElements` that follows its checks (the read of the source links, `copiedTags`, the inserts and the pictures) into `copySceneLinks`, unchanged in behavior. The action keeps every check, its transaction, the publishing, and its result shape.
- [ ] **Step 4:** Run the new file and `components/scene-elements/actions.test.ts`. Expected: PASS, with no edit to the existing test file.

---

### Task 5: Starting an intro

**Files:**
- Modify: `apps/web/src/components/run/actions.ts`
- Test: `apps/web/src/components/run/actions.test.ts`

**Interfaces:**
- Consumes: `createScene` with `kind` (Task 2), `copySceneLinks` (Task 4), `putSessionOn`, `playingSession`, `ownedStory`, `spaceFor`.
- Produces:
  ```ts
  export type IntroState = {
    existing: { idStoryScene: number } | null;
    previous: { idStoryScene: number; elementCount: number } | null;
  };
  /** Null for anyone but the storyteller, and with no session being played. */
  export async function sa_getIntroState(idStory: number): Promise<IntroState | null>;

  export type StartIntroSceneResult =
    | { ok: true; space: RunPlaySpace }
    | { ok: false; existing: number }
    | { ok: false; error: string };
  export async function sa_startIntroScene(
    idStory: number,
    input: { copyPrevious: boolean },
  ): Promise<StartIntroSceneResult>;
  ```
- The previous session is the story's session ordered just before the playing one by `(created_at, id_story_session)`, the order `v_story_sessions.session_number` counts in. `previous` is null when that session has no INTRO scene or the intro has no links.

- [ ] **Step 1: Failing tests.**
  - `"starts an intro scene in the session being played, active and titled Introduction"`: result `ok: true`; the row has `kind` INTRO, `status` ACTIVE, the session's id, `scene_title` equal to `INTRO_SCENE_TITLE`; the session's `id_story_scene` is it.
  - `"answers with the existing intro and makes nothing when the session has one"`: second call answers `{ ok: false, existing: <first id> }`; the story still has one INTRO.
  - `"two starts at once leave one intro"`: `Promise.all` of two calls; exactly one is `ok: true`, the other `{ ok: false, existing }` naming the same scene.
  - `"copies the previous intro's links, stacks and element view when asked"`: previous session's intro has tags `["", "Handouts"]`, `wide_tags ["Handouts"]`, `element_view 'CARD'`, `card_size 'LARGE'` and two links; with `copyPrevious: true` the new intro has those four values and two links in the same stacks.
  - `"makes the intro with the story's standard tags when there is nothing to copy"`: `copyPrevious: true` with no previous intro, and again with a previous intro that has no links; both `ok: true`.
  - `"refuses with no session being played"` and `"refuses anyone but the storyteller"`: `{ ok: false, error }`, nothing inserted.
  - `sa_getIntroState`: null with no session; `existing` set once started; `previous` with `elementCount: 2` in the copy fixture, null when the previous intro has no links.
- [ ] **Step 2:** Run the file with `--test-name-pattern "intro"`. Expected: FAIL, not exported.
- [ ] **Step 3:** Implement both. `sa_startIntroScene` validates `input` with zod, looks for the session's intro first, then in one `db.transaction`: `createScene` (INTRO, `INTRO_SCENE_TITLE`, the session), when copying an UPDATE of the new row's `tags`, `wideTags`, `elementView`, `cardSize` from the previous intro followed by `copySceneLinks(…, idSceneElements: null)`, then `putSessionOn`. Catch Postgres `23505` on `story_scenes_one_intro_per_session`, read the session's intro and answer `{ ok: false, existing }`. Publish exactly as `sa_createRunScene` does.
- [ ] **Step 4:** Run. Expected: PASS.

---

### Task 6: Move the storyboard's shared pieces (no behavior change)

**Files:**
- Create: `apps/web/src/db/storyboard.ts`, `apps/web/src/components/storyboard/actions.ts`, `apps/web/src/components/storyboard/scene-card.tsx`, `apps/web/src/components/storyboard/scene-elements-panel.tsx`
- Modify: `apps/web/src/app/(app)/(nav)/stories/[id]/storyboard/actions.ts`, `storyboard.tsx`, their tests' import paths, `apps/web/src/test/guest-gate.test.ts` only if it names a moved action
- Delete: the two moved component files from the storyboard page's folder (they are moved, not removed: `git mv`)

**Interfaces:**
- Produces from `db/storyboard.ts`: `openBoard(userId, idStory)`, `type Board`, `sceneRows(board, where, offset?, limit?)`, `card(board, row)`, each as it is today.
- Produces from `components/storyboard/actions.ts`: `sa_getStoryboardScene(idStoryScene)` as it is today.
- `SceneCard` and `SceneElementsPanel` keep their props.

- [ ] **Step 1:** `git mv` the two components and move the helpers and `sa_getStoryboardScene`; fix imports. The page's `actions.ts` keeps `sa_getStoryboard`, `sa_getStoryboardSessions`, `sa_getStoryboardUnplayed` and `sessionsPage`.
- [ ] **Step 2:** `just test --test-name-pattern "toryboard|SceneCard|architecture"` and `npm run typecheck -w apps/web`. Expected: PASS with only import paths edited in tests. `git diff --stat -M` shows the two components as renames.

---

### Task 7: The recap's data

**Files:**
- Modify: `apps/web/src/components/storyboard/actions.ts`, `apps/web/src/lib/storyboard.ts`, `apps/web/src/test/guest-gate.test.ts`
- Test: `apps/web/src/components/storyboard/actions.test.ts` (new)

**Interfaces:**
- Consumes: `openBoard`, `sceneRows`, `card` (Task 6); `sa_setRowStatus` from `@/components/status/actions`; `publishSceneChanged`, `publishLater`.
- Produces, type in `lib/storyboard.ts`:
  ```ts
  export type IntroRecap = {
    isStoryteller: boolean;
    session: (StoryboardSession & { link: string | null }) | null;
  };
  ```
  and in the actions file:
  ```ts
  export async function sa_getIntroRecap(
    idStory: number,
    idStoryScene: number,
  ): Promise<IntroRecap | null>;

  ```
  There is no finish action: the recap's finish buttons call the existing `sa_setRowStatus(table, id, status)` from `@/components/status/actions` directly, as the status pill does. It already refuses a row of a story the caller does not tell, checks the workflow, and publishes the change to every table. (`docs/standards.md` forbids one `sa_` action calling another, which is why no wrapper is made.)
- Both `sa_getIntroRecap` and `sa_getStoryboardScene` open with `requireUser()` and are added to `GUEST_ACTIONS` with a line in that set's comment: a guest seated at the story (`storyAccess` answers "player") reads the recap as a player does.

- [ ] **Step 1: Failing tests.** Fixtures: a storyteller, a player with a seat, a guest with a seat, a signed-in stranger; a public story for the public-reader cases. Session 1 with scenes A (COMPLETE), B (ACTIVE), an INTRO, and summary, notes, lingering questions and link set; session 2 with an INTRO `I2`.
  - `"the storyteller gets the previous session with every scene but its intro"`: `session.idStorySession` is session 1; cards are A then B; `link` is the stored value; `isStoryteller` true.
  - `"a player gets nothing while the previous session is not done"`: `session` null. Same for the guest.
  - `"a player gets only the completed scenes of a done session"`: session 1 DONE; cards are `[A]`; notes, lingering questions and link present. Same for the guest.
  - `"a public reader gets the summary without the table's notes, questions and link"`.
  - `"a stranger to a private story gets null"`.
  - `"no recap for the first session's intro"`, `"no recap for an intro with no session"`, `"null for a standard scene"`, `"null for another story's scene"`.
  - `"a previous session with no scenes has no cards"`: `session.scenes` is `[]`.
  - `"finishing a scene from the recap completes it"`: `sa_setRowStatus("story_scenes", B, "COMPLETE")` as the storyteller answers `ok: true`; a player's recap then lists A and B. `"finishing the session lets the players see the recap"`: with session 1 not DONE a player's recap is null; after `sa_setRowStatus("story_sessions", <session 1>, "DONE")` it is session 1.
- [ ] **Step 2:** Run the new file. Expected: FAIL, not exported.
- [ ] **Step 3:** Implement. `sa_getIntroRecap`: `openBoard`; read the scene (this story, kind INTRO) and its session; find the previous session by `(created_at, id_story_session)`; for a non-storyteller require DONE; cards from `sceneRows(board, and(eq(vStoryScenes.idStorySession, prev), ne(vStoryScenes.kind, "INTRO")))` mapped through `card`; `notes`, `lingeringQuestions` and `link` nulled unless `board.atTheTable`.
- [ ] **Step 4:** Run the new file and `src/test/guest-gate.test.ts`. Expected: PASS.

---

### Task 7b: Ending an old session leaves the live table's guests alone

Added during execution. `sa_setRowStatus` removes every guest seated at a story, and deletes those seated nowhere else, whenever any of the story's sessions is moved to DONE. It does not check that the ended session is the one being played. The recap's finish button ends the previous session while the current one is being played, so without this task it would sign out the guests at the live table.

**Files:**
- Modify: `apps/web/src/components/status/actions.ts` (`sa_setRowStatus`)
- Test: the test file beside it (`apps/web/src/components/status/actions.test.ts`)

**Interfaces:**
- Produces: nothing new. Behavior: moving a session to DONE removes the story's guests as today, except when the story is being played on a different session than the one ended; then no guest is removed.
- "Being played on a different session" is read before the move, the way `stopsSound` already reads it in the same function: `(await currentScene(row.idStory))?.idStorySession` is a session id other than `rowId`. When it is null (nothing is being played) or equals `rowId`, guests are removed as today.

- [ ] **Step 1: Failing test** `"ending an earlier session leaves the guests of the session being played"`: a story with an old session left SUSPENDED and a current session OPEN that the story points at; a guest seated at the story. `sa_setRowStatus("story_sessions", <old>, "DONE")` answers `ok: true` and the guest still has their seat and their user row. Find how the file's existing tests make a guest and assert on `removeGuestsFrom` (a mock of `@/lib/guests`, or real rows); follow that, and assert on whichever the file already asserts on.
- [ ] **Step 2:** Run the file. Expected: the new test FAILS (the guest is removed).
- [ ] **Step 3: Guard tests that must already pass and keep passing:** `"ending the session being played removes its guests"` and `"ending a session while none is being played removes the story's guests"`. Add whichever of the two the file does not already have.
- [ ] **Step 4:** Implement the condition on the existing `removeGuestsFrom` call, and extend the comment above it to say why an earlier session's end spares the guests: their seat is for the sitting being played.
- [ ] **Step 5:** Run the file and the typecheck. Expected: PASS.

---

### Task 8: The recap panel

**Files:**
- Modify: `apps/web/src/components/storyboard/scene-card.tsx` (one optional prop)
- Create: `apps/web/src/components/storyboard/intro-recap.tsx`
- Test: `apps/web/src/components/storyboard/intro-recap.test.tsx` (new), the scene card's existing test

**Interfaces:**
- Consumes: `sa_getIntroRecap`, `sa_setRowStatus` from `@/components/status/actions` (the finish buttons call it directly), `IntroRecap`, `sessionHeading`, `LocalDate`, `SESSION_DONE_STATUS`, `SCENE_LOCKED_STATUS`.
- Produces:
  ```ts
  // scene-card.tsx: drawn in the card's head, under the status line. The storyboard passes none.
  notice?: ReactNode;

  // intro-recap.tsx
  type Props = {
    idStory: number;
    idStoryScene: number;
    /** A change of value reads the recap again. */
    version?: number;
    /** The run page: the storyteller's marks get their finish buttons. */
    canFinish?: boolean;
    /** The display table: no pencil and no marks. */
    readOnly?: boolean;
  };
  export function IntroRecap(props: Props): ReactNode;
  ```

- [ ] **Step 1: Failing tests**, mocking `@/components/storyboard/actions` and `@/components/status/actions` in `before` and importing the component dynamically (pattern: `components/nav/app-header.test.tsx`):
  - `"draws nothing when there is no previous session"`: action answers `{ isStoryteller: true, session: null }`; no region named for the recap is in the document.
  - `"shows the session's details and its scene cards in order"`: headings for the session and for each card title, in the given order.
  - `"the details and the scenes each collapse on their own"`: pressing the details' toggle hides the summary and leaves the cards; pressing the scenes' toggle hides the cards.
  - `"a filled link opens in a new window and an empty one is not drawn"`: a link with `target="_blank"` and the stored `href`; absent when `link` is null.
  - `"tells the storyteller the players see no recap until the session is done"`: session status SUSPENDED, `isStoryteller: true`, `canFinish`: a button named for finishing the session is present and no per-card finish button is. Pressing it calls `sa_setRowStatus("story_sessions", id, "DONE")` and then reads the recap again.
  - `"marks each unfinished scene once the session is done"`: session DONE, cards COMPLETE and ACTIVE: exactly one finish-scene button; pressing it calls `sa_setRowStatus("story_scenes", id, "COMPLETE")`.
  - `"a player sees no marks"` (`isStoryteller: false`) and `"the display table has no marks and no pencil"` (`readOnly`, even with `isStoryteller: true`).
  - `"marks without buttons where the storyteller cannot finish from here"`: `isStoryteller: true`, no `canFinish`: the mark's text region is present, no finish button.
  - `"reads the recap again when version changes"`: rerender with a new `version`; the action is called twice.
  - Scene card: `"shows Scene 0 for an intro card"`: `sceneNumber: 0` renders the same played line a numbered card gets.
- [ ] **Step 2:** Run both files. Expected: FAIL.
- [ ] **Step 3:** Implement. One `Collapsible` each for details and scenes, open at first, state local. Details head: `sessionHeading` and `LocalDate`, the link icon button at the head's end outside the collapsible content. Fields as a labelled list, only those with a value. Cards in `<Flex wrap="wrap" gap="…">` using `SceneCard` with `canEdit={recap.isStoryteller && !readOnly}` and `notice` for a marked card. Load state shaped as `scene-elements-panel.tsx`'s `Load` union; a failed read draws nothing and, for `canFinish`, toasts. A refused finish toasts its `error`.
- [ ] **Step 4:** Run both files and `src/test/style-prop-order.test.ts`. Expected: PASS.

---

### Task 9: The recap on the three tables

**Files:**
- Modify: `apps/web/src/app/(app)/stories/[id]/run/run-table.tsx`, `apps/web/src/components/play/play-space.tsx`, `apps/web/src/app/(app)/stories/[id]/table/passive-table.tsx`, `apps/web/src/components/play/use-play-scene.ts`
- Test: `run-table.test.tsx`, `play-table.test.tsx`, `passive-table.test.tsx`, the hook's test if it has one

**Interfaces:**
- Consumes: `IntroRecap` (Task 8), `kind` on the scene (Task 2).
- Produces: `usePlayScene` also returns `loads: number`, incremented each time `sa_getPlayScene` answers.

- [ ] **Step 1: Failing tests**, with `@/components/storyboard/intro-recap` mocked to a marker element that records its props:
  - run: `"draws the recap above the stacks for an intro scene, with finish buttons"`: marker present with `canFinish: true`, and it precedes the first stack in document order; `"draws no recap for a standard scene"`.
  - play (`variant: "table"` only): marker present with neither `canFinish` nor `readOnly`; absent for the `preview` and `card` variants given an intro scene; `version` grows after a `scene.changed` event.
  - passive: marker present with `readOnly: true`.
- [ ] **Step 2:** Run the three files. Expected: the new tests FAIL.
- [ ] **Step 3:** Implement. Run table: between the title `HStack` and `TableStacks` inside `TablePlaySpace`, `version` from a counter `reloadSpace` bumps. Play space: before the stacks' `Flex`, `variant === "table"` only. Passive table: before its `playStacks` map. All three: only when `scene.kind === SCENE_KIND_INTRO`.
- [ ] **Step 4:** Run the three files. Expected: PASS, with every pre-existing test in them untouched and passing.

---

### Task 10: Intro mode in the Scene menu

**Files:**
- Modify: `apps/web/src/app/(app)/stories/[id]/run/run-scene-select.tsx`
- Create: `apps/web/src/app/(app)/stories/[id]/run/run-intro-dialog.tsx`
- Test: `run-scene-select.test.tsx`, `run-intro-dialog.test.tsx` (new)

**Interfaces:**
- Consumes: `sa_getIntroState`, `sa_startIntroScene`, `sa_loadRunScene`, `IntroState`.
- Produces:
  ```ts
  type RunIntroDialogProps = {
    idStory: number;
    /** What the menu found; null keeps the dialog closed. */
    state: IntroState | null;
    /** The scene the table is on, to tell "already on it" from "switch to it". */
    idCurrentScene: number | null;
    onClose: () => void;
    onLoaded: (space: RunPlaySpace) => void;
  };
  ```
  The dialog shows one of two bodies: the session already has an intro (with a switch button unless `idCurrentScene` is it), or the copy checkbox (checked at first) with Start.

- [ ] **Step 1: Failing tests.**
  - select: `"Intro mode stands between Create new scene and the scene list"` (menu item order by role); `"Intro mode cannot be chosen with no session"` (disabled); `"starts an intro at once when there is none and nothing to copy"`: state `{ existing: null, previous: null }` → `sa_startIntroScene(idStory, { copyPrevious: false })` called, `onLoaded` given its space, no dialog; `"asks before copying the previous intro's elements"`: state with `previous` → dialog open, action not yet called; `"offers the existing intro when the session has one"`: state with `existing` → dialog open; `"offers the existing intro when the start finds one"`: start answers `{ ok: false, existing: 7 }` → dialog open on the existing body.
  - dialog: `"Start copies when the box is left ticked and not when it is cleared"` (two calls, `copyPrevious` true then false); `"Switch puts the table on the existing intro"`: calls `sa_loadRunScene(idStory, existing)` and `onLoaded`; `"no switch when the table is already on it"`: no switch button.
- [ ] **Step 2:** Run both files. Expected: FAIL.
- [ ] **Step 3:** Implement. The menu item uses `value="intro"`, the `Presentation` icon from lucide, `disabled={!hasSession}` with the same `title` text the scene rows use. Failures toast as `load()` does. Extend the component's docblock with a paragraph on Intro mode.
- [ ] **Step 4:** Run both files. Expected: PASS.

---

### Task 11: The whole thing, checked

- [ ] **Step 1:** `just test`. Expected: every suite passes. Paste the summary line.
- [ ] **Step 2:** `npm run typecheck -w apps/web` and `npm run lint -w apps/web`. Expected: clean.
- [ ] **Step 3:** `npx prettier --check --print-width 100` over every file touched. Expected: clean.
- [ ] **Step 4:** `just dev`, then in the browser on story 40418 only: start a session, choose Intro mode, confirm the recap, both collapsibles, a card's pencil, Details, Elements and expand; choose Intro mode again and switch; open `/stories/40418/play` and `/stories/40418/table` in other tabs and compare with the rules in the spec; press a finish button and watch the play tab's recap change without a reload; open the storyboard and confirm the intro is first in its lane as Scene 0 and the board otherwise looks as before. Report what was seen and what could not be checked.
- [ ] **Step 5:** Read the spec's sections once more against the tree and list any requirement with no code. Leave everything uncommitted.
