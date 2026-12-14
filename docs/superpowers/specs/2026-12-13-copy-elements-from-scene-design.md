# Copy elements from another scene

## Intent

A storyteller preparing or running a scene often wants part of another
scene's cast in it. Today the only ways are Duplicate scene, which copies
everything into a new scene, and linking each element again from the library,
which loses how the element stood in the other scene. This adds a way to pick
elements out of another scene and copy them into the current one, on the run
page and on the scene builder.

## Goals

- A button beside the scene title in the play space, on both pages.
- A popover: choose a scene, tick elements grouped by that scene's stacks,
  OK or Cancel.
- OK copies the ticked elements into the current scene, each into the stack of
  the same name, or the current scene's last stack when it has none by that
  name.

## Non-goals

- Copying across stories.
- Moving elements (the source scene is never changed).
- Copying the source scene's stacks, text or pictures of its own.

## Anti-goals

- A copy that changes anything in the source scene.
- A half-made copy: the write is whole or not there.

## Approaches

1. **Copy the link as it stands** (chosen). Each copy is a new
   `scene_elements` row carrying the source link's status, stat blocks as play
   left them, label, which field the pill shows, private notes, link URL, info
   toggle, and the link's own pictures. This is what Duplicate scene does per
   link (`sa_duplicateLiveScene`), so "copy" means one thing in the app.
2. **Link afresh.** Each ticked element is linked the way the library's arrow
   does it: default status, stats rolled anew, no label, no link pictures.
   Simpler, but it is what the library already offers, and loses the
   preparation done in the other scene.

Chosen: 1, by the storyteller, with scroll-to-load for the scene list.

## Design

### The button and the popover

- `CopySceneElementsPopover` in `apps/web/src/components/run/`, since two
  routes use it. An `IconButtonWithTooltip` (lucide `CopyPlus`, "Copy elements
  from another scene") with `popoverTrigger`, inside the title's glass strip:
  after the title's chevron on the run page, after the status chip on the
  scene builder.
- Not drawn while the current scene is complete, and not on the run page
  while there is no scene.
- Popover content, through `Portal`, with a `Popover.Title`:
  1. **Scene select.** A Chakra `Select` listing the story's other scenes,
     most recently touched first (`updated_at` desc, then id desc), the
     current scene left out, each with its status. The first 10 load when the
     popover opens; a sentinel at the end of the list, watched by an
     `IntersectionObserver`, loads the next 10 until a page comes back short.
  2. **Checklist**, once a scene is chosen: one group per stack of the source
     scene, in its stack order (`playStacks`), the stack's name as a checkbox
     that ticks or clears its whole group (indeterminate when partly ticked),
     and under it one checkbox per element, named as its pill is. A source
     scene with nothing in it says so. Choosing another scene clears the
     ticks.
  3. **Cancel** and **OK**. OK is disabled until at least one element is
     ticked, and shows loading while the copy is out.
- On success the popover closes, the new pills are added to the play space
  (`useSceneItemsContext().put`), and a success toast says how many were
  copied. A refusal is shown inline in the popover (`FormError`), which stays
  open.

### Actions (`components/scene-elements/actions.ts`)

- `sa_listCopySourceScenes(idStory, idStoryScene, offset)`: the story's
  scenes but `idStoryScene`, 10 from `offset`, newest first. `[]` for anyone
  but the storyteller.
- `sa_listSceneLinks(idStory, idStoryScene)`: the source scene's tags and its
  items (`spaceFor`), read with `allowLocked: true`, so a complete scene can
  be copied from.
- `sa_copySceneElements(idStory, idStoryScene, idSourceScene, idSceneElements)`:
  - gate, then `writableScene` for the target (refuses a complete one) and
    `ownedScene(..., allowLocked: true)` for the source; both the same story;
    source and target different; ids validated with `idSchema`, 1 to a
    sensible cap.
  - reads the chosen links, held to the source scene; ids that are not its
    links are a refusal.
  - in one transaction, per link in id order: insert the copy with the
    source's columns as Duplicate does, except `showImage` is false (a scene
    pins one picture at a time) and `tags` is mapped: the first of the stacks the
    link stands in (its tags the source scene carries, or the source's first
    stack when it carries none of them, where the checklist shows it) that
    the target scene carries, else the target's last tag, else none for a
    target with no tags (its Default stack). Then copy the links'
    `attachment_uses` (kind `SCENE_ELEMENT`) onto the new links, order kept.
  - an element already in the target scene is copied anyway, as a second
    pill, keeping the source link's label.
  - publishes each new link to the players' table
    (`publishSceneElement`), and answers `{ ok: true, items }` built the way
    `spaceFor` builds them.

### Tests (written first)

- Action tests on the real database (`describeWithDb`): tag mapping (same
  stack, last stack, no stacks), columns carried, `showImage` cleared, link
  pictures copied, source untouched, refusals (complete target, another
  story's scene, a link not in the source, same scene), paging and the
  current scene left out of the list.
- Component test: OK disabled until something is ticked; a stack checkbox
  ticks its group; changing scene clears the ticks; OK calls the action with
  the ticked ids and puts the answered items; more scenes load when the
  sentinel is reached (stubbed `IntersectionObserver`).

## Left to the builder

The popover's exact layout and sizes, the wording of toasts and refusals
(constants in `lib/messages.ts`), and the cap on ids per copy.
