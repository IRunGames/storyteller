"use client";

import { useEffect, useState } from "react";
import {
  Box,
  Button,
  chakra,
  Collapsible,
  Flex,
  Heading,
  HStack,
  IconButton,
  Popover,
  Stack,
  Text,
} from "@chakra-ui/react";
import { ChevronDown, ChevronRight, ExternalLink } from "lucide-react";
import { LocalDate } from "@/components/dates/local-date";
import { sa_setRowStatus } from "@/components/status/actions";
import {
  StatusConfirmationContent,
  type StatusConfirmation,
} from "@/components/status/status-menu-pill";
import { sa_getIntroRecap } from "@/components/storyboard/actions";
import { SceneCard } from "@/components/storyboard/scene-card";
import { toaster } from "@/components/ui/toaster";
import { isWebUrl } from "@/lib/elements";
import { SCENE_LOCKED_STATUS, SESSION_DONE_STATUS } from "@/lib/status";
import { sessionHeading } from "@/lib/stories";
import type { IntroRecap as IntroRecapData } from "@/lib/storyboard";

type Props = {
  idStory: number;
  idStoryScene: number;
  /** A change of value reads the recap again. */
  version?: number;
  /** The run page: the storyteller's marks get their finish buttons. */
  canFinish?: boolean;
  /**
   * The display table: no pencil and no marks, and the recap read as the
   * players get it, since the storyteller may put this screen up for them.
   */
  readOnly?: boolean;
};

// What was last read, with the scene it was read for: a read for another
// scene is stale, so a new scene shows nothing until its own read lands. A
// read again for the same scene (version, a finish) keeps what is drawn
// until the new answer replaces it, so the panel does not flash empty.
type Load =
  | { state: "loading" }
  | { state: "ready"; idStoryScene: number; recap: IntroRecapData }
  // No access, not an intro, nothing to recap, or a failed first read: the
  // panel draws nothing for any of them.
  | { state: "empty"; idStoryScene: number };

/**
 * What an intro scene shows above its stacks: the session played before it,
 * as the storyboard shows it, so every table opens on the story so far. It
 * reads the recap itself (sa_getIntroRecap) when mounted, when the scene
 * changes and whenever `version` does, which the table bumps when its scene
 * is reloaded after the story's scene-changed event. It holds no layout
 * while loading: nothing is drawn until the answer comes.
 *
 * The details and the scenes each fold away on their own; open or closed
 * is this viewer's and goes nowhere else. The storyteller also sees what
 * the players cannot yet: the session's mark while it is not done, and
 * each unfinished card's once it is. Where `canFinish`, each mark has the
 * button that finishes what it names through the workflow's own action,
 * and the panel reads the recap again. Neither move can be taken back from
 * here (a done session stays done, a complete scene is locked), so each
 * asks first, in the confirmation the status pill asks with
 * (StatusConfirmationContent), as the run page's header does for the same
 * moves.
 */
export function IntroRecap({ idStory, idStoryScene, version, canFinish, readOnly }: Props) {
  const [loaded, setLoaded] = useState<Load>({ state: "loading" });
  // Bumped by a finish, to read again without the parent's version.
  const [refresh, setRefresh] = useState(0);
  const [detailsOpen, setDetailsOpen] = useState(true);
  const [scenesOpen, setScenesOpen] = useState(true);
  const [finishing, setFinishing] = useState(false);

  useEffect(() => {
    let cancelled = false;
    // One read: the recap brings the scene workflow's options with it, as a
    // guest at the display table may not ask sa_listStatusOptions.
    (readOnly
      ? sa_getIntroRecap(idStory, idStoryScene, { asPlayers: true })
      : sa_getIntroRecap(idStory, idStoryScene)
    )
      .then((recap) => {
        if (cancelled) return;
        setLoaded(
          recap?.session
            ? { state: "ready", idStoryScene, recap }
            : { state: "empty", idStoryScene },
        );
      })
      .catch(() => {
        if (cancelled) return;
        // A read again for the scene already drawn keeps what it drew: the
        // recap last read is still the story so far, and one failed read
        // should not blank it. A first read that fails draws nothing.
        setLoaded((last) =>
          last.state === "ready" && last.idStoryScene === idStoryScene
            ? last
            : { state: "empty", idStoryScene },
        );
        if (canFinish) {
          toaster.create({ title: "The recap could not be loaded.", type: "error" });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [idStory, idStoryScene, version, refresh, canFinish, readOnly]);

  if (loaded.state !== "ready" || loaded.idStoryScene !== idStoryScene) return null;
  const { recap } = loaded;
  const session = recap.session;
  if (!session) return null;

  const heading = sessionHeading(session);
  const marks = recap.isStoryteller && !readOnly;
  const sessionDone = session.status === SESSION_DONE_STATUS;
  const fields = [
    ["Summary", session.summary],
    ["Notes", session.notes],
    ["Lingering questions", session.lingeringQuestions],
  ].filter((field): field is [string, string] => Boolean(field[1]));

  async function finish(table: "story_sessions" | "story_scenes", id: number, status: string) {
    setFinishing(true);
    try {
      const result = await sa_setRowStatus(table, id, status);
      if (result.ok) setRefresh((count) => count + 1);
      else toaster.create({ title: result.error, type: "error" });
    } catch {
      toaster.create({ title: "That could not be saved. Try again.", type: "error" });
    } finally {
      setFinishing(false);
    }
  }

  return (
    <Stack as="section" aria-label={`Recap of ${heading}`} gap="4" p="4" w="full">
      <Collapsible.Root
        open={detailsOpen}
        onOpenChange={(e) => setDetailsOpen(e.open)}
        lazyMount
        unmountOnExit
      >
        <Stack gap="3" p="4" rounded="xl" bg="bg.subtle" borderWidth="1px">
          <HStack justify="space-between" align="center" gap="3">
            <HStack gap="2" minW="0">
              {fields.length > 0 && (
                <Collapsible.Trigger asChild>
                  <IconButton
                    type="button"
                    aria-label="Session details"
                    size="xs"
                    variant="ghost"
                    rounded="full"
                  >
                    {detailsOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                  </IconButton>
                </Collapsible.Trigger>
              )}
              <Heading as="h2" size="md" truncate>
                {heading}
              </Heading>
              <Text textStyle="sm" color="fg.muted" flexShrink="0">
                <LocalDate value={session.startedAt} />
              </Text>
            </HStack>
            {/* Only a web address: the link is stored as typed, and
                anything else (a javascript: one, say) goes nowhere. */}
            {session.link && isWebUrl(session.link) && (
              <IconButton
                asChild
                size="xs"
                variant="ghost"
                rounded="full"
                aria-label="Open the session's link"
              >
                <a href={session.link} target="_blank" rel="noopener noreferrer">
                  <ExternalLink size={16} />
                </a>
              </IconButton>
            )}
          </HStack>
          {marks && !sessionDone && (
            <Mark
              text="The players see no recap until this session is done."
              button={
                canFinish
                  ? {
                      label: `Finish session ${heading}`,
                      busy: finishing,
                      ask: {
                        title: `End session ${heading}?`,
                        body: "A done session cannot be reopened. Once it is done, the players see this recap.",
                        confirmLabel: "End session",
                      },
                      onConfirm: () =>
                        finish("story_sessions", session.idStorySession, SESSION_DONE_STATUS),
                    }
                  : null
              }
            />
          )}
          {fields.length > 0 && (
            <Collapsible.Content>
              <chakra.dl display="flex" flexDirection="column" gap="3">
                {fields.map(([label, value]) => (
                  <Stack key={label} gap="0">
                    <chakra.dt
                      textStyle="xs"
                      fontWeight="semibold"
                      textTransform="uppercase"
                      letterSpacing="wider"
                      color="fg.muted"
                    >
                      {label}
                    </chakra.dt>
                    <chakra.dd textStyle="sm" whiteSpace="pre-wrap">
                      {value}
                    </chakra.dd>
                  </Stack>
                ))}
              </chakra.dl>
            </Collapsible.Content>
          )}
        </Stack>
      </Collapsible.Root>

      {session.scenes.length > 0 && (
        <Collapsible.Root
          open={scenesOpen}
          onOpenChange={(e) => setScenesOpen(e.open)}
          lazyMount
          unmountOnExit
        >
          <Collapsible.Trigger asChild>
            <Button type="button" variant="ghost" size="sm" alignSelf="start">
              {scenesOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
              Scenes
            </Button>
          </Collapsible.Trigger>
          <Collapsible.Content>
            <Flex wrap="wrap" gap="4" mt="2">
              {session.scenes.map((scene) => (
                <SceneCard
                  key={scene.idStoryScene}
                  idStory={idStory}
                  scene={scene}
                  statusOptions={recap.sceneStatusOptions}
                  canEdit={marks}
                  roomy
                  notice={
                    marks && sessionDone && scene.status !== SCENE_LOCKED_STATUS ? (
                      <Mark
                        text="Not shown to the players yet."
                        button={
                          canFinish
                            ? {
                                label: `Finish scene ${scene.title}`,
                                busy: finishing,
                                ask: {
                                  title: `Complete ${scene.title}?`,
                                  body: "A complete scene is locked: nothing can be added to it or taken out of it. Once it is complete, the players see its card here.",
                                  confirmLabel: "Complete scene",
                                },
                                onConfirm: () =>
                                  finish("story_scenes", scene.idStoryScene, SCENE_LOCKED_STATUS),
                              }
                            : null
                        }
                      />
                    ) : undefined
                  }
                />
              ))}
            </Flex>
          </Collapsible.Content>
        </Collapsible.Root>
      )}
    </Stack>
  );
}

/**
 * What the players cannot see yet, said to the storyteller, with the button
 * that finishes the thing it names where the storyteller can do so here.
 * The button asks `ask` in a popover beside it, and only its confirmation
 * calls `onConfirm`; Cancel closes it having done nothing.
 */
function Mark({
  text,
  button,
}: {
  text: string;
  button: {
    label: string;
    busy: boolean;
    ask: StatusConfirmation;
    onConfirm: () => void;
  } | null;
}) {
  const [asking, setAsking] = useState(false);
  return (
    <Box role="note" rounded="md" bg="blackAlpha.600" color="whiteAlpha.900" px="3" py="2">
      <HStack justify="space-between" align="center" gap="2" wrap="wrap">
        <Text textStyle="xs">{text}</Text>
        {button && (
          <Popover.Root
            open={asking}
            onOpenChange={(details) => setAsking(details.open)}
            positioning={{ placement: "bottom-start" }}
          >
            <Popover.Trigger asChild>
              <Button type="button" size="2xs" variant="subtle" disabled={button.busy}>
                {button.label}
              </Button>
            </Popover.Trigger>
            <StatusConfirmationContent
              ask={button.ask}
              onCancel={() => setAsking(false)}
              onConfirm={() => {
                setAsking(false);
                button.onConfirm();
              }}
            />
          </Popover.Root>
        )}
      </HStack>
    </Box>
  );
}
