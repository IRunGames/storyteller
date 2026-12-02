// What a test reaches for when React reports "An update to X inside a test
// was not wrapped in act(...)". The update is real: something the test let
// run outside act changed a component. Each helper here lets that happen
// inside act instead, so React applies it before the test's next line.
//
// Testing Library's async helpers (findBy*, waitFor, user-event) cover what
// happens while they run, by turning the act environment off for as long as
// they take. The warning comes from what happens outside them: just after a
// synchronous render, during a bare timed wait, or in an afterEach that
// changes shared state while a component showing it is still mounted.
import { act } from "@testing-library/react";
import { toaster } from "@/components/ui/toaster";

/**
 * Lets a just-rendered tree finish mounting, inside act. Chakra's widgets run
 * on zag machines, which start in a microtask queued from a layout effect,
 * after render's own act() has closed, and some update their component as
 * they start: the Toaster copies the toast store into its region, a Slider
 * records its thumb's size. An effect that loads on mount through a mocked
 * server action does the same when the mock's promise resolves: the tables
 * load their chat (useStoryChat) and their channel (useStoryChannel), the
 * join link its count, an attachment field its rows. A test that goes
 * straight on to a Testing Library async helper is covered by it; one that
 * asserts synchronously and ends, or awaits anything else first, awaits this
 * right after rendering, or its file's render helper does.
 */
export async function settle(): Promise<void> {
  await act(async () => {});
}

/** How long each act in a `pause` lasts. */
const PAUSE_STEP_MS = 10;

/**
 * Lets `ms` of real time pass inside act, for a test that has to wait: to
 * show that something did not happen, or has not happened yet. A bare
 * `await new Promise((resolve) => setTimeout(resolve, ms))` lets whatever
 * fires meanwhile (a debounce timer, next/link's idle callback marking its
 * links visible) update a component outside act.
 *
 * The wait goes in short steps, each its own act, rather than in one: React
 * holds every update made inside an act until that act ends, so one act
 * around the whole wait would render nothing until the end, and a timer
 * whose render starts the next timer would get one step in where the page
 * gets them all. A step at a time, the component runs on as it would.
 */
export async function pause(ms: number): Promise<void> {
  const until = Date.now() + ms;
  do {
    const step = Math.max(0, Math.min(PAUSE_STEP_MS, until - Date.now()));
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, step)));
  } while (Date.now() < until);
}

/**
 * Empties the app's toast store, inside act: `afterEach(clearToasts)` in a
 * file that renders a <Toaster />. The store is a module singleton that
 * outlives each test's render, and a Toaster shows whatever is in it when it
 * mounts, so a toast left behind turns up in the next test. A file's own
 * afterEach runs before setup.ts's cleanup unmounts the tree, while the
 * Toaster is still subscribed and re-renders as its toasts go, so a bare
 * `toaster.remove()` there does that outside act. `toaster.dismiss()` is no
 * substitute: it only starts each toast's exit, which finishes on a timer,
 * and leaves the toast in the store until then.
 */
export function clearToasts(): void {
  act(() => {
    toaster.remove();
  });
}
