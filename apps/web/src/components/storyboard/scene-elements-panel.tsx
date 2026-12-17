"use client";

import { useEffect, useState } from "react";
import { Alert, Box, Center, Spinner } from "@chakra-ui/react";
import type { PlayScene } from "@/lib/play-scene";
import { sa_getStoryboardScene } from "@/components/storyboard/actions";
import { PlaySpace } from "@/components/play/play-space";

type Props = {
  /** The DOM id the card's Elements line names in aria-controls. */
  id: string;
  idStory: number;
  idStoryScene: number;
};

// What was last read, with the scene it was read for: a read for another
// scene is stale, so a new scene shows loading until its own read lands,
// without the effect having to clear it.
type Load =
  | { state: "loading" }
  | { state: "ready"; idStoryScene: number; scene: PlayScene }
  // The action answered null (the scene is gone, or no longer the viewer's
  // to see) or threw; the panel says the same for both, since neither is
  // the viewer's to fix.
  | { state: "failed"; idStoryScene: number };

/**
 * What a scene card shows under its Elements line when that is opened:
 * the scene as the players' table showed it, in place on the card's face. The
 * card mounts the panel only while it is open, so the panel loads the scene
 * as it mounts (sa_getStoryboardScene) rather than the board loading every
 * stack of every scene, and loads it afresh each time it is opened, as the
 * preview's page does, so a change at the table is seen without a reload.
 * Inside is the players' play space read only (PlaySpace, variant card):
 * the elements in their stacks over the card's own picture, as the same pills
 * the play page draws, with nothing to press that writes, and without the
 * space's title row or the table's word across a scene not in play, for
 * the reasons the variant gives.
 *
 * The scene's cover is not the panel's to show full size: the thumbnail in
 * the card's head opens it.
 *
 * A fixed height, so the space has one to fill and scroll within, as it
 * does at the table, rather than growing the card down the page with a
 * long stack. The panel has no background: the card's picture and scrim
 * show through it, and its text takes the dark theme's colours to read on
 * them.
 */
export function SceneElementsPanel({ id, idStory, idStoryScene }: Props) {
  const [loaded, setLoaded] = useState<Load>({ state: "loading" });

  useEffect(() => {
    let cancelled = false;
    sa_getStoryboardScene(idStoryScene)
      .then((scene) => {
        if (cancelled) return;
        setLoaded(
          scene ? { state: "ready", idStoryScene, scene } : { state: "failed", idStoryScene },
        );
      })
      .catch(() => {
        if (!cancelled) setLoaded({ state: "failed", idStoryScene });
      });
    return () => {
      cancelled = true;
    };
  }, [idStoryScene]);

  const load: Load =
    loaded.state !== "loading" && loaded.idStoryScene === idStoryScene
      ? loaded
      : { state: "loading" };

  return (
    <Box
      id={id}
      position="relative"
      h="26rem"
      display="flex"
      flexDirection="column"
      overflow="hidden"
      // No surface of its own: the card's picture and scrim are behind it.
      // The scrim is dark in every theme, so the stacks take the dark
      // theme's colours here, as the card's own words are white.
      className="dark"
      color="fg"
    >
      {load.state === "loading" ? (
        <Center flex="1">
          <Spinner size="lg" />
        </Center>
      ) : load.state === "failed" ? (
        // role="alert", which Chakra's Alert does not set itself.
        <Alert.Root role="alert" status="error" m="4" w="auto">
          <Alert.Indicator />
          <Alert.Title>This scene cannot be shown right now.</Alert.Title>
        </Alert.Root>
      ) : (
        <PlaySpace variant="card" idStory={idStory} scene={load.scene} />
      )}
    </Box>
  );
}
