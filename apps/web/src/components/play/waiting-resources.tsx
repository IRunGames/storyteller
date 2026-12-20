"use client";

import { useMemo, useState } from "react";
import { Badge, Box, Button, HStack, Image, Stack, Text } from "@chakra-ui/react";
import { Image as ImageIcon, Pause, Play } from "lucide-react";
import type { StoryResource } from "@/lib/attachments";
import {
  AT_REST,
  AUDITION,
  AuditionControls,
  auditionTrack,
  type Audition,
} from "@/components/audio/audio-audition";
import {
  AudioPlayerProvider,
  useAudioPlayer,
  useTrackProgress,
} from "@/components/audio/audio-player";
import { sa_listStoryResources } from "@/components/uploads/actions";
import { WaitingSection } from "./waiting-section";

type Props = {
  idStory: number;
  /** The resources the caller may open, loaded by the page (sa_listStoryResources). */
  initial: StoryResource[];
};

/** The audio resource the section is playing here, and where it stands. */
type Auditioned = { resource: StoryResource; audition: Audition };

/**
 * What a row shows, whichever way it is pressed: a picture of the resource
 * (a PDF's first page, or a picture itself), then its name. One with no
 * picture, or whose picture would not load (a typed link that is not a
 * picture), shows what it is instead, as the resources menu's rows do: the
 * PDF badge, a picture's icon, or play and pause for audio, which never has
 * one. Either way it sits in a slot of one size, so the names line up.
 */
function ResourceRow({
  resource,
  playing = false,
}: {
  resource: StoryResource;
  playing?: boolean;
}) {
  const [broken, setBroken] = useState(false);
  const preview = broken ? null : resource.previewUrl;
  return (
    <>
      <Box
        as="span"
        aria-hidden
        boxSize="12"
        flexShrink="0"
        display="flex"
        alignItems="center"
        justifyContent="center"
      >
        {preview ? (
          // Decoration: the name beside it says what the row opens.
          <Image
            src={preview}
            alt=""
            maxW="full"
            maxH="full"
            objectFit="contain"
            rounded="sm"
            boxShadow="sm"
            onError={() => setBroken(true)}
          />
        ) : resource.isPdf ? (
          <Badge size="sm" variant="solid" colorPalette="gray">
            PDF
          </Badge>
        ) : resource.isAudio ? (
          playing ? (
            <Pause size={18} />
          ) : (
            <Play size={18} />
          )
        ) : (
          <ImageIcon size={18} />
        )}
      </Box>
      <Text as="span" minW="0" truncate>
        {resource.name}
      </Text>
    </>
  );
}

/**
 * An audio resource's row: pressing it starts the file on this device
 * alone, or pauses it while it plays, as its row in the resources menu
 * does. While it is the one played, its controls sit beside it, for the
 * volume and where the track is. The press is the click the browser waits
 * for before it plays anything, so it unlocks the section's player first,
 * inside the click.
 */
function AudioRow({
  resource,
  auditioned,
  onAudition,
}: {
  resource: StoryResource;
  auditioned: Auditioned | null;
  onAudition: (next: Auditioned) => void;
}) {
  const { locked, unlock } = useAudioPlayer();
  const progress = useTrackProgress(AUDITION);
  const own = auditioned?.resource.idAttachment === resource.idAttachment ? auditioned : null;
  const playing = own !== null && progress?.playing === true;
  return (
    <HStack gap="3" minW="0">
      <Button
        variant="ghost"
        size="sm"
        h="auto"
        px="1"
        py="1"
        minW="0"
        justifyContent="flex-start"
        onClick={() => {
          if (locked) unlock();
          const audition = own?.audition ?? AT_REST;
          // Where the player has it; the start for a file not yet played here.
          const position = own ? (progress?.position ?? audition.position) : 0;
          onAudition({
            resource,
            audition: playing
              ? { ...audition, startedAt: null, position }
              : { ...audition, startedAt: new Date().toISOString(), position },
          });
        }}
      >
        <ResourceRow resource={resource} playing={playing} />
      </Button>
      {own && (
        <Box w="48" flexShrink="0">
          <AuditionControls
            size="compact"
            audition={own.audition}
            onChange={(audition) => onAudition({ resource, audition })}
          />
        </Box>
      )}
    </HStack>
  );
}

/**
 * The story's resources in its waiting room, below the sessions so far:
 * what the storyteller shares with the players (a PDF of the rules, a map,
 * a piece of music), to open while waiting. The same list the Resources
 * entry of the story's menu gives a player at the table, by name, each with
 * its picture beside it (ResourceRow). A PDF or
 * a picture opens in a new tab, which the room's leave guard lets through,
 * so the player keeps their place in the room. An audio file is played
 * instead, on this device alone, one at a time, through a player of the
 * section's own.
 *
 * The page loads the list, and the section reads it again each time it is
 * unfolded. A section with nothing in it is not drawn: the storyteller's
 * sharing is the exception, and an empty heading would only take room from
 * the picture.
 */
export function WaitingResources({ idStory, initial }: Props) {
  const [resources, setResources] = useState(initial);
  // The audio resource played here, on this device alone; null for none.
  const [auditioned, setAuditioned] = useState<Auditioned | null>(null);
  const tracks = useMemo(
    () => (auditioned ? [auditionTrack(auditioned.resource.url, auditioned.audition)] : []),
    [auditioned],
  );

  function readAgain() {
    sa_listStoryResources(idStory)
      .then((rows) => {
        setResources(rows);
        // One no longer shared stops with its row.
        setAuditioned((current) =>
          current && rows.some((row) => row.idAttachment === current.resource.idAttachment)
            ? current
            : null,
        );
      })
      // Kept as it was: the next unfolding reads it again.
      .catch(() => {});
  }

  if (resources.length === 0) return null;

  return (
    <WaitingSection title="Resources" what="resources" onOpen={readAgain}>
      <AudioPlayerProvider tracks={tracks}>
        <Stack as="ul" gap="1" listStyleType="none">
          {resources.map((resource) => (
            <Box as="li" key={resource.idAttachment} minW="0">
              {resource.isAudio ? (
                <AudioRow resource={resource} auditioned={auditioned} onAudition={setAuditioned} />
              ) : (
                <Button
                  asChild
                  variant="ghost"
                  size="sm"
                  h="auto"
                  px="1"
                  py="1"
                  maxW="full"
                  justifyContent="flex-start"
                >
                  <a href={resource.url} target="_blank" rel="noopener noreferrer">
                    <ResourceRow resource={resource} />
                  </a>
                </Button>
              )}
            </Box>
          ))}
        </Stack>
      </AudioPlayerProvider>
    </WaitingSection>
  );
}
