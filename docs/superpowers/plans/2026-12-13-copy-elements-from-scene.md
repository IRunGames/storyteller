# Copy Elements From Another Scene Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A button beside the scene title, on the run page and the scene builder, that copies chosen elements of another scene into the current one.

**Architecture:** Three server actions in `components/scene-elements/actions.ts` (list source scenes by page, read one scene's links, copy links in one transaction) over a pure tag-mapping function in `lib/`. One shared client component in `components/run/` draws the button and popover and puts the answered items into the table's `SceneItems`.

**Tech Stack:** Next.js server actions, Drizzle, Chakra UI v3 (`Popover`, `Select`, `Checkbox`), lucide-react, node:test.

**Spec:** `docs/superpowers/specs/2026-12-13-copy-elements-from-scene-design.md`

## Global Constraints

- Read `apps/web/docs/standards.md` first; every rule there applies.
- Exported actions are `sa_…`, start with `requireAccount()`, validate ids with `idSchema`, never call another `sa_` action.
- No commits: the work is left in the tree.
- No new dependency, no migration.
- Prettier with `--print-width 100`.
- Tests never assert copy (tooltip or toast wording); they locate by role and name.
- Comments say why, in prose, with no analogies.
- Page size for the scene list: 10. Icon: lucide `CopyPlus`.

## Review Focus

- A link filed under a tag the target lacks, in a target with no tags at all: lands in Default (tags `[]`), not refused. (Task 1)
- Ids in the request that are another scene's links: the whole copy is refused and nothing is written. (Task 2)
- The same link id sent twice: copied once. (Task 2)
- A source scene with fewer than 10 siblings, or exactly 10: the list stops asking once a page is short or empty, and never loops. (Task 3)
- The scene changes under the open popover (run page's header selector): the popover's list and ticks belong to the old scene, so it resets when `idStoryScene` changes. (Task 3)

---

### Task 1: Tag mapping

**Files:**
- Create: `apps/web/src/lib/copy-scene-elements.ts`
- Test: `apps/web/src/lib/copy-scene-elements.test.ts`

**Interfaces:**
- Produces: `COPY_SCENES_PAGE_SIZE = 10`, `COPY_ELEMENTS_MAX = 200`, `type CopySourceScene = { idStoryScene: number; title: string; status: string }`, `copiedTags(linkTags: string[], targetTags: string[]): string[]`.

- [ ] **Step 1: Failing tests**

```ts
expect(copiedTags(["foes"], ["scene", "foes", "loot"])).toEqual(["foes"]);
// the first of the link's tags the target carries
expect(copiedTags(["gone", "loot", "foes"], ["scene", "foes", "loot"])).toEqual(["loot"]);
// none shared: the target's last
expect(copiedTags(["gone"], ["scene", "foes"])).toEqual(["foes"]);
expect(copiedTags([], ["scene", "foes"])).toEqual(["foes"]);
// a target with no stacks
expect(copiedTags(["foes"], [])).toEqual([]);
```

- [ ] **Step 2: Run** `just test --test-name-pattern copiedTags` — fails, module missing.
- [ ] **Step 3: Implement** the module.
- [ ] **Step 4: Run** again — passes.

### Task 2: Actions

**Files:**
- Modify: `apps/web/src/components/scene-elements/actions.ts` (append after `sa_moveSceneElement`)
- Modify: `apps/web/src/lib/messages.ts` (add `COPY_FROM_SAME_SCENE`, `NOT_THAT_SCENES_ELEMENTS`)
- Test: `apps/web/src/components/scene-elements/actions.test.ts` (new `describe` inside the suite)

**Interfaces:**
- Consumes: Task 1's exports; `writableScene`, `linkIn`, the `Tx` type in the module; `ownedScene`, `spaceFor`, `linkedRow`, `linkedItem`, `publishSceneElement`, `publishLater`.
- Produces:
  - `sa_listCopySourceScenes(idStory: number, idStoryScene: number, offset: number): Promise<CopySourceScene[]>`
  - `type SceneLinks = { tags: string[]; items: SceneItem[] }`; `sa_listSceneLinks(idStory: number, idStoryScene: number): Promise<SceneLinks | null>`
  - `type CopySceneElementsResult = { ok: true; items: SceneItem[] } | { ok: false; error: string }`; `sa_copySceneElements(idStory: number, idStoryScene: number, idSourceScene: number, idSceneElements: number[]): Promise<CopySceneElementsResult>`

- [ ] **Step 1: Failing tests** (fixture: `makeSceneFixture`; scenes through `fx.sceneIn`; links through `sa_linkSceneElement`; tags set on scenes and links with direct updates)
  - list: leaves the current scene out; newest `updated_at` first; `offset` 10 answers the eleventh onward; `[]` for the other user's story.
  - links: answers the source's tags and items; a COMPLETE source is read; `null` for the other user's scene.
  - copy carries `status`, `label`, `elementShowing`, `privateNotes`, `url`, `urlText`, `showInfo`, `statBlocks` from the source link, and `showImage` is false even when the source's is true.
  - copy files under the same tag when the target has it, the target's last tag when not, `[]` when the target has none.
  - copy brings the link's `attachment_uses` (kind `SCENE_ELEMENT`) onto the new link, `sortOrder` kept.
  - the source scene's links are unchanged (same ids, same count).
  - an element already in the target is copied as a second link.
  - a duplicated id is copied once.
  - refused with nothing written: COMPLETE target (`SCENE_COMPLETE`); source in another story (`NOT_THIS_STORY`); source equal to target (`COPY_FROM_SAME_SCENE`); an id that is not the source's link (`NOT_THAT_SCENES_ELEMENTS`); an empty list.
  - publishes once per new link (`published` from `publishMocks`).

- [ ] **Step 2: Run** `just test --test-name-pattern "copy"` — fails, actions missing.
- [ ] **Step 3: Implement.** The copy reads the links with `inArray` held to the source scene, compares the count to the distinct ids, then in one `db.transaction` inserts each in id order (columns as `sa_duplicateLiveScene` selects them, `showImage: false`, `tags: copiedTags(link.tags, scene.tags)`) and inserts the mapped `attachment_uses`. Items are read back with `linkedRow` + `linkedItem` after the transaction.
- [ ] **Step 4: Run** — passes; then the whole file's suite.

### Task 3: The popover

**Files:**
- Create: `apps/web/src/components/run/copy-scene-elements-popover.tsx`
- Test: `apps/web/src/components/run/copy-scene-elements-popover.test.tsx`

**Interfaces:**
- Consumes: Task 2's three actions and types; `useSceneItemsContext().put`; `playStacks`; `IconButtonWithTooltip` with `popoverTrigger`; `FormError`; `toaster`.
- Produces: `CopySceneElementsPopover({ idStory, idStoryScene, tags }: { idStory: number; idStoryScene: number; tags: string[] })`. The caller leaves it out for a complete scene.

- [ ] **Step 1: Failing tests** (actions mocked with `mock.module`, rendered inside a `SceneItemsProvider`, `IntersectionObserver` stubbed on `globalThis` with a handle to fire it)
  - opening the popover asks for offset 0 and lists the scenes as options.
  - OK is disabled with nothing ticked, enabled after ticking one element.
  - a stack's checkbox ticks every element of its group, and clears them.
  - choosing another scene clears the ticks.
  - OK calls `sa_copySceneElements` with the ticked ids and the answered items are put (assert through a probe reading `useSceneItemsContext().items`); the dialog closes.
  - a refusal shows a `role="alert"` and the dialog stays.
  - firing the observer asks for offset 10; a short page stops further asks.
  - Cancel closes without calling the copy.

- [ ] **Step 2: Run** `just test --test-name-pattern CopySceneElementsPopover` — fails.
- [ ] **Step 3: Implement.** Keyed state reset when `idStoryScene` changes. The scene list is a Chakra `Select` with a controlled collection; the sentinel is the last child of `Select.Content`, with the content as the observer's root. Checklist groups from `playStacks(links.tags, links.items)`, skipping empty groups; ticks are a `Set<number>` of `idSceneElement`.
- [ ] **Step 4: Run** — passes.

### Task 4: Mount on both pages

**Files:**
- Modify: `apps/web/src/app/(app)/stories/[id]/run/run-table.tsx` (after `SceneTextPopover` in the title strip, when `!isComplete`)
- Modify: `apps/web/src/app/(app)/stories/[id]/scenes/[idScene]/live-table.tsx` (after the status chip's `Box`, when `!isComplete`)
- Test: `run-table.test.tsx`, `live-table.test.tsx` beside them

- [ ] **Step 1: Failing tests** in each: the button is found by role and name on an active scene, and is absent on a COMPLETE one.
- [ ] **Step 2: Run** — fail.
- [ ] **Step 3: Mount** the popover, and update each file's header comment to mention it.
- [ ] **Step 4: Run** `just test`, the lint and the type check — all green.
