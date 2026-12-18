"use client";

import { useId, useState } from "react";
import {
  Box,
  Button,
  chakra,
  HStack,
  IconButton,
  Menu,
  Portal,
  Stack,
  Text,
  Tooltip,
} from "@chakra-ui/react";
import { ArrowUpDown, Check, ChevronDown, ExternalLink, Plus, Presentation } from "lucide-react";
import { WithTooltip } from "@/components/buttons/with-tooltip";
import { SCENE_KIND_INTRO, scenePreviewPath } from "@/lib/scenes";
import type { RunPlaySpace, RunScene } from "@/lib/run";
import type { StatusOption } from "@/lib/status";
import {
  sa_getIntroState,
  sa_listRunScenes,
  sa_loadRunScene,
  sa_setSceneIntro,
  sa_startIntroScene,
  type IntroState,
} from "@/components/run/actions";
import { toaster } from "@/components/ui/toaster";
import { RunNewSceneDialog } from "@/components/run/run-new-scene-dialog";
import { IntroBadge } from "@/components/storyboard/intro-badge";
import { RunIntroDialog } from "./run-intro-dialog";

type Props = {
  idStory: number;
  /** The scene the table is on, or null for none. */
  scene: RunScene | null;
  /**
   * Whether a session is being played. With none there is no table to put
   * a scene on, so the listed scenes cannot be chosen, though a new one can
   * still be made.
   */
  hasSession: boolean;
  /** The story_scenes workflow, for each scene's status as a word. */
  statusOptions: StatusOption[];
  /** The play space for the scene the table has just moved to. */
  onLoaded: (space: RunPlaySpace) => void;
};

/**
 * The scene selector in the storyteller's header, beside the session: a
 * button that says only Scene, with the scene the table is on in its
 * tooltip and its accessible name, and a menu of Create new scene and the
 * story's ten most recently touched scenes with their status, and under each
 * title the sitting it was played in, fetched as it opens. The scene's title
 * itself stands in the play space.
 *
 * Choosing a scene puts the table on it (sa_loadRunScene): a pending one
 * becomes active, and an active or complete one is loaded as it is. A
 * complete scene stays complete, so the table shows it as finished, under
 * its overlay, with nothing to add or take away. Choosing it does not
 * reopen it; the scene's status chip beside this selector does, if the
 * storyteller moves it back. With no session being played, the scenes are
 * listed but cannot be chosen; Create new scene still makes one, pending
 * and in no sitting, and the play space shows it to be prepared. The
 * live-edit page has a selector of its own (LiveSceneSelect).
 *
 * Intro mode, below Create new scene, starts the session's introduction
 * scene (sa_startIntroScene) and puts the table on it, and needs a session
 * being played. It asks first only when it must: when the session already
 * has an introduction, the dialog offers to switch the table to it, and when
 * the previous session's introduction has elements, the dialog offers to
 * copy them (RunIntroDialog). Otherwise it starts at once.
 *
 * Under Intro mode, Make this an intro scene turns the scene the table is on
 * into an introduction as it stands (sa_setSceneIntro), and on an
 * introduction it reads Make this a standard scene and turns it back. It
 * needs a scene on the table, and one that is not complete.
 *
 * At the end of each scene's row, an external-link icon, as a player pill's
 * link carries, opens the scene's preview (scenePreviewPath) in a new
 * tab: the scene as the players would see
 * it, with nothing to press, for looking something up without moving the
 * table. It stands beside the item rather than inside it, so pressing it
 * is not choosing the scene.
 */
export function RunSceneSelect({ idStory, scene, hasSession, statusOptions, onLoaded }: Props) {
  const [scenes, setScenes] = useState<RunScene[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [isLoading, setLoading] = useState(false);
  // What the intro dialog is asking about; null keeps it closed.
  const [introState, setIntroState] = useState<IntroState | null>(null);
  const triggerId = useId();
  const current = scene?.title ?? "None";
  // Whether a listed scene can be chosen: there has to be a session to put
  // it on.
  const canChoose = hasSession;

  const statusLabel = (status: string) =>
    statusOptions.find((option) => option.key === status)?.label ?? status;

  async function list() {
    setScenes(null);
    try {
      setScenes(await sa_listRunScenes(idStory));
    } catch {
      // Create new scene is still on offer with nothing listed.
      setScenes([]);
    }
  }

  async function load(target: RunScene) {
    setLoading(true);
    try {
      const result = await sa_loadRunScene(idStory, target.idStoryScene);
      if (result.ok) {
        onLoaded(result.space);
      } else {
        toaster.create({ title: result.error, type: "error" });
      }
    } catch {
      toaster.create({ title: "The scene could not be loaded. Try again.", type: "error" });
    } finally {
      setLoading(false);
    }
  }

  async function startIntro() {
    setLoading(true);
    try {
      const state = await sa_getIntroState(idStory);
      if (state === null) {
        toaster.create({ title: "The introduction could not be started.", type: "error" });
        return;
      }
      if (state.existing !== null || state.previous !== null) {
        setIntroState(state);
        return;
      }
      const result = await sa_startIntroScene(idStory, { copyPrevious: false });
      if (result.ok) {
        onLoaded(result.space);
      } else if ("existing" in result) {
        setIntroState({ existing: { idStoryScene: result.existing }, previous: null });
      } else {
        toaster.create({ title: result.error, type: "error" });
      }
    } catch {
      toaster.create({ title: "The introduction could not be started. Try again.", type: "error" });
    } finally {
      setLoading(false);
    }
  }

  const isIntro = scene?.kind === SCENE_KIND_INTRO;

  async function setIntro(target: RunScene, intro: boolean) {
    setLoading(true);
    try {
      const result = await sa_setSceneIntro(idStory, target.idStoryScene, intro);
      if (result.ok) {
        onLoaded(result.space);
      } else {
        toaster.create({ title: result.error, type: "error" });
      }
    } catch {
      toaster.create({ title: "The scene could not be changed. Try again.", type: "error" });
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      {/* A little room on the left, so the selector stands apart from the
          session's chip rather than running on from it. */}
      <Box display="inline-flex" flexShrink="0" ms="2">
        <Menu.Root
          ids={{ trigger: triggerId }}
          positioning={{ placement: "bottom-start" }}
          onOpenChange={(details) => {
            if (details.open) void list();
          }}
          onSelect={(details) => {
            if (details.value === "new") {
              setCreating(true);
              return;
            }
            if (details.value === "intro") {
              void startIntro();
              return;
            }
            if (details.value === "kind") {
              if (scene) void setIntro(scene, !isIntro);
              return;
            }
            const chosen = scenes?.find((row) => String(row.idStoryScene) === details.value);
            if (!chosen) return;
            void load(chosen);
          }}
        >
          <WithTooltip tooltip={current} menuTrigger={triggerId}>
            {/* Only the word; the scene's title is the tooltip's and the accessible
                name's, and the play space shows it in full. Open with no session too,
                for Create new scene. */}
            <Button size="sm" variant="ghost" aria-label={`Scene: ${current}`} loading={isLoading}>
              Scene
              <ChevronDown />
            </Button>
          </WithTooltip>
          <Portal>
            <Menu.Positioner>
              <Menu.Content minW="xs">
                <Menu.Item value="new">
                  <Plus />
                  Create new scene
                </Menu.Item>
                <Menu.Item
                  value="intro"
                  disabled={!hasSession}
                  title={hasSession ? undefined : "Start a session to choose a scene"}
                >
                  <Presentation />
                  Intro mode
                </Menu.Item>
                <Menu.Item value="kind" disabled={scene === null}>
                  <ArrowUpDown />
                  {isIntro ? "Make this a standard scene" : "Make this an intro scene"}
                </Menu.Item>
                <Menu.Separator />
                {scenes === null ? (
                  <Text px="2" py="1" textStyle="sm" color="fg.muted">
                    Loading…
                  </Text>
                ) : scenes.length === 0 ? (
                  <Text px="2" py="1" textStyle="sm" color="fg.muted">
                    No scenes yet.
                  </Text>
                ) : (
                  scenes.map((row) => {
                    // The scene the table is on stands out in the list, with
                    // a tick, the weight and a tint, and aria-current for a
                    // screen reader. A space the tick's width keeps every
                    // other title in line with it.
                    const isCurrent = row.idStoryScene === scene?.idStoryScene;
                    return (
                      <HStack key={row.idStoryScene} gap="1" pe="1">
                        <Menu.Item
                          value={String(row.idStoryScene)}
                          disabled={!canChoose}
                          title={canChoose ? undefined : "Start a session to choose a scene"}
                          flex="1"
                          minW="0"
                          aria-current={isCurrent ? "true" : undefined}
                          bg={isCurrent ? "bg.muted" : undefined}
                          fontWeight={isCurrent ? "semibold" : undefined}
                        >
                          <HStack justify="space-between" gap="4" w="full" minW="0">
                            <HStack gap="2" minW="0">
                              <chakra.span boxSize="4" flexShrink="0" color="colorPalette.fg">
                                {isCurrent && <Check size={16} />}
                              </chakra.span>
                              {/* The sitting under the title, when it has
                                  one, in the status's small muted type. */}
                              <Stack gap="0" minW="0">
                                <Text truncate>{row.title}</Text>
                                {row.sessionHeading && (
                                  <Text
                                    textStyle="xs"
                                    fontWeight="normal"
                                    color="fg.muted"
                                    truncate
                                  >
                                    {row.sessionHeading}
                                  </Text>
                                )}
                              </Stack>
                            </HStack>
                            <HStack gap="2" flexShrink="0">
                              <IntroBadge kind={row.kind} size="xs" />
                              <Text textStyle="xs" fontWeight="normal" color="fg.muted">
                                {statusLabel(row.status)}
                              </Text>
                            </HStack>
                          </HStack>
                        </Menu.Item>
                        <Tooltip.Root openDelay={200} positioning={{ placement: "top" }}>
                          <Tooltip.Trigger asChild>
                            <IconButton asChild size="xs" variant="ghost" rounded="full">
                              <a
                                href={scenePreviewPath(idStory, row.idStoryScene)}
                                target="_blank"
                                rel="noopener noreferrer"
                                aria-label={`Preview ${row.title}`}
                              >
                                <ExternalLink />
                              </a>
                            </IconButton>
                          </Tooltip.Trigger>
                          <Portal>
                            <Tooltip.Positioner>
                              <Tooltip.Content>Preview in a new tab</Tooltip.Content>
                            </Tooltip.Positioner>
                          </Portal>
                        </Tooltip.Root>
                      </HStack>
                    );
                  })
                )}
              </Menu.Content>
            </Menu.Positioner>
          </Portal>
        </Menu.Root>
      </Box>

      <RunNewSceneDialog
        idStory={idStory}
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={onLoaded}
      />
      <RunIntroDialog
        idStory={idStory}
        state={introState}
        idCurrentScene={scene?.idStoryScene ?? null}
        onClose={() => setIntroState(null)}
        onLoaded={onLoaded}
        onExisting={(idStoryScene) => setIntroState({ existing: { idStoryScene }, previous: null })}
      />
    </>
  );
}
