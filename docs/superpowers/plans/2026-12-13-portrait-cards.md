# Portrait Cards Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A portrait card as an alternative to the pill, suggested per scene by the storyteller and chosen per story by each signed-in player, who may also choose Big text.

**Architecture:** The suggestion is two columns on `story_scenes`, read into both scene read models and written by one action that publishes "scene changed", as widened stacks are. A player's own choice is a user preference keyed by story. One switch component serves both. Each pill keeps its file; its logic moves to a hook that a card component beside it also draws from. `PlayStackFrame` lays cards out in a wrapping row.

**Tech Stack:** dbmate migration, Drizzle, Next.js server actions, Chakra UI v3, lucide-react, node:test.

**Spec:** `docs/superpowers/specs/2026-12-13-portrait-cards-design.md`

## Global Constraints

- Read `apps/web/docs/standards.md` first; every rule there applies.
- No commits. No new dependency. Prettier `--print-width 100`.
- A table on Pills looks and behaves exactly as before: no pill markup, spacing or test changes beyond what moving logic into a hook needs.
- Tests locate by role and name and never assert copy.
- Chakra style props keep one order wherever the same set recurs (`style-prop-order` test).
- Values: views `PILL`, `CARD` (scene) and `TEXT`, `PILL`, `CARD` (player); sizes `SMALL`, `MEDIUM`, `LARGE`; card widths 8rem, 11rem, 15rem; aspect 5:7; default `PILL` / `MEDIUM`.
- The migration is one-time, idempotent, in `db/migrations` via `just new`, with `-- migrate:down` empty.

## Review Focus

- A player's stored choice for a story names Cards with no size, or junk: reads as following the storyteller, never throws. (Task 1)
- The storyteller picks Cards for the first time on a scene whose stored size is not Medium (set earlier, then back to Pills): the stored size is kept, as the spec says. (Task 2)
- A player on their own pick receives a scene change with a new suggestion: their view does not move. (Task 5)
- A player whose pick is Big text opens `/stories/[id]/play`: sent to the display page; from there Pills comes back without a redirect loop. (Task 5)
- A card with no picture, a very long name, or every button at once at Small: nothing overflows the card or becomes unreachable. (Task 4, checked in the browser)

---

### Task 1: View values

**Files:**
- Create: `apps/web/src/lib/element-view.ts`, `apps/web/src/lib/element-view.test.ts`
- Modify: `apps/web/src/lib/preference-keys.ts` (+ its test's pinned list)

**Interfaces — Produces:**
- `type SceneElementView = "PILL" | "CARD"`, `type CardSize = "SMALL" | "MEDIUM" | "LARGE"`, `type PlayerView = "TEXT" | SceneElementView`
- `type ElementView = { view: SceneElementView; size: CardSize }`; `DEFAULT_ELEMENT_VIEW`
- `CARD_WIDTHS: Record<CardSize, string>`
- `sceneElementViewSchema` (zod: `{ view, size? }`)
- `type PlayerChoice = { view: PlayerView; size: CardSize }`
- `playerChoiceOf(stored: unknown, idStory: number): PlayerChoice | null`
- `withPlayerChoice(stored: unknown, idStory: number, choice: PlayerChoice | null): Record<string, PlayerChoice>`
- `PLAY_ELEMENT_VIEW = "play.elementView"` in `preference-keys.ts`

- [ ] Tests: `playerChoiceOf` answers the story's entry, `null` for none, for another story's, and for junk (`"x"`, `{ "4": { view: "CARD" } }`, `{ "4": { view: "BIG", size: "MEDIUM" } }`); `withPlayerChoice` sets one story's entry keeping the others, and `null` removes it.
- [ ] Run, see them fail; implement; run, see them pass.

### Task 2: The scene's suggestion

**Files:**
- Create: `db/migrations/<stamp>_add_story_scenes_element_view.sql`
- Modify: `apps/web/src/db/schema.ts`, `src/db/story-access.ts` (`OwnedScene.elementView`, `.cardSize`), `src/db/scene-space.ts` (`spaceFor`), `src/lib/run.ts` (`RunPlaySpace.elementView?: ElementView`), `src/lib/play-scene.ts` (`PlayScene.elementView?: ElementView`), `src/components/play/actions.ts` (`sa_getPlayScene`), `src/db/scenes.ts` + `src/components/live/actions.ts` (Duplicate carries both), `src/components/run/actions.ts` (new action)
- Test: `src/components/run/actions.test.ts`, `src/components/live/actions.test.ts`, `src/components/play/actions.test.ts`

**Interfaces — Produces:**
- `sa_setSceneElementView(idStory: number, idStoryScene: number, input: unknown): Promise<{ ok: true; elementView: ElementView } | { ok: false; error: string }>`

- [ ] Migration: two `ADD COLUMN IF NOT EXISTS` with defaults, CHECKs added in a `DO` block that tests `pg_constraint` first, a `COMMENT ON COLUMN` each. `just migrate`.
- [ ] Tests: the action writes `view` and `size`; with no `size` keeps the stored one; refuses another's scene and `{ view: "BIG" }`; takes a COMPLETE scene; publishes `publishSceneChanged` once. `sa_getScenePlaySpace` and `sa_getPlayScene` answer `elementView`. A duplicate carries both.
- [ ] Run, fail; implement; run, pass.

### Task 3: The switch

**Files:**
- Create: `src/components/table-shell/element-view-switch.tsx` (+ test), `src/components/run/use-element-view.ts`

**Interfaces — Produces:**
- `ElementViewSwitch({ views, value, size, suggested?, onChange }: { views: readonly PlayerView[]; value: PlayerView; size: CardSize; suggested?: ElementView; onChange: (view: PlayerView, size: CardSize) => void })` — a `role="radiogroup"` named "View" of icon buttons with `role="radio"`, and while `value === "CARD"` a second named "Card size".
- `useElementView(idStory, idStoryScene: number | null, initial: ElementView | undefined): { elementView: ElementView; load(next): void; set(view: SceneElementView, size: CardSize): Promise<void> }` — optimistic, put back with a toast on refusal, as `useWideStacks`.

- [ ] Tests: only the given views are offered; the checked radio follows `value`; sizes appear only on Cards, the checked one following `size`; pressing a view or a size calls `onChange` with both; the suggested option is marked (`data-suggested`).
- [ ] Run, fail; implement; run, pass.

### Task 4: The storyteller's card

**Files:**
- Create: `src/components/run/use-run-play-pill.ts`, `src/components/run/run-pill-name.tsx`, `src/components/run/run-play-card.tsx` (+ test), `src/components/table-shell/play-card-frame.tsx`
- Modify: `src/components/run/run-play-pill.tsx` (logic to the hook, name menu to `RunPillName`; markup otherwise unchanged), `src/components/table-shell/play-stack-frame.tsx` (`cards?: CardSize`), `src/components/run/run-play-stack.tsx`, `src/components/table-shell/table-play-space.tsx` (`TableStacks` takes `elementView`), `run-table.tsx`, `live-table.tsx`, `scenes/[idScene]/page.tsx`

**Interfaces — Produces:**
- `useRunPlayPill(props)` returning the pill's derived flags and handlers.
- `PlayCardFrame({ size, imageUrl, picture, corner, title, buttons, dimmed, hidden, ...})` — the face both cards share: 5:7 box at `CARD_WIDTHS[size]`, picture filling it, light tint, plate upper right, strip lower left.
- `RunPlayCard(props: same as RunPlayPill & { size: CardSize })`; panels in a `Popover` anchored to the card.

- [ ] Tests (`run-play-card.test.tsx`, mocks as `run-play-pill.test.tsx`): the card offers the info toggle, status menu, name menu, die and About button by the pill's names; About opens a dialog holding the element panel; a locked card has no status menu; the existing pill suite stays green untouched.
- [ ] Table tests: a space with `elementView: { view: "CARD" }` draws the switch on Cards and no pill-only markup; choosing Cards calls `sa_setSceneElementView`.
- [ ] Run, fail; implement; run, pass.

### Task 5: The players

**Files:**
- Create: `src/components/play/play-card.tsx` (+ test), `src/components/play/use-player-view.ts`
- Modify: `src/components/play/play-pill.tsx` (shared pieces exported), `src/components/play/play-space.tsx` (`elementView`, `viewSwitch` slot beside the eye), `play/play-table.tsx` (switch; Display mode button removed), `play/page.tsx` (redirect on `TEXT`), `table/passive-table.tsx` (switch for a signed-in player who is not the owner), preview pages (scene's own view)

**Interfaces — Produces:**
- `usePlayerView(idStory, suggested: ElementView): { view: PlayerView; size: CardSize; isOwnChoice: boolean; choose(view, size): void }` over `useUserPreferences` and `PLAY_ELEMENT_VIEW`; choosing the suggested view and size clears the entry.

- [ ] Tests: follows the suggestion and a change to it; a pick is saved under the story and survives a changed suggestion; picking the suggestion clears the entry; Big text saves and navigates to `/stories/[id]/table`; on the display table Pills saves and navigates to `/stories/[id]/play`; a guest and the owner get no switch there. `PlayCard` keeps back title, link and info with `showInfo` off.
- [ ] Run, fail; implement; run, pass.

### Task 6: Finish

- [ ] `just test`, `npx tsc --noEmit -p .`, `npx eslint`, prettier check: all green.
- [ ] Browser, sandbox story 40418 only: both views and three sizes on the scene builder and run page; panels open from a card; nothing overflows at Small.
