"use client";

import { useId, useState } from "react";
import NextLink from "next/link";
import { Badge, Button, Heading, HStack, Stack, Text } from "@chakra-ui/react";
import { Copy, Pencil, Plus, RefreshCw } from "lucide-react";
import { sa_copySystemStatBlockDefinition, type StoryStatBlockDefinition } from "./actions";
import { hasStats } from "@/lib/stat-blocks";
import { DeleteButton } from "@/components/confirm/delete-button";
import { WithTooltip } from "@/components/buttons/with-tooltip";
import { LocalDate } from "@/components/dates/local-date";
import { StatBlockDefinitionView } from "./stat-block-definition-view";
import { toaster } from "@/components/ui/toaster";
import { FormError } from "@/components/forms/form-error";
import { StoryPageCard } from "./story-page-card";

/** Whether one stamp is later than another; a missing stamp is older than any. */
function isNewer(stamp: string | undefined, than: string | undefined): boolean {
  if (stamp === undefined) return false;
  return than === undefined || Date.parse(stamp) > Date.parse(than);
}

/** ", updated <when>", or that the definition was last saved before saves were stamped. */
function Updated({ stamp }: { stamp: string | undefined }) {
  if (stamp === undefined) return <>, update date not recorded</>;
  return (
    <>
      , updated <LocalDate value={new Date(stamp)} withTime />
    </>
  );
}

/**
 * The story page's Stat Block Definitions section: the definition the story's
 * elements carry, to read, which is the story's own copy when it has one and
 * its game system's otherwise. A pill beside the heading says which: LOCAL
 * for the copy, SYSTEM for the game's, whose tooltip names the game and says
 * when its definition was last saved. Under a copy, a line for each says when
 * it was last saved, the game's marked Newer when it has changed since the
 * copy was. The storyteller copies the game's to the story here, and once
 * there is a copy, opens it on its own page to change it or overwrites it
 * with the game's as it stands, which asks first, since the copy's changes
 * go. A game whose stat block has no stats is said to have none, and has
 * nothing to copy or overwrite with, so the storyteller is offered the
 * story's own page instead, to start one from nothing; it becomes the
 * story's copy when saved. A story with no game system and no copy has no
 * section. The section is a card of its own on the page (StoryPageCard).
 */
export function StoryStatBlock({
  idStory,
  initial,
  onImage,
  mutedColor,
}: {
  idStory: number;
  initial: StoryStatBlockDefinition;
  /** True when the page has a cover behind it (StoryPageCard). */
  onImage: boolean;
  /** The secondary text's colour, which differs on a cover (StoryPanel). */
  mutedColor: string;
}) {
  const headingId = useId();
  const { isStoryteller, system } = initial;
  const [copy, setCopy] = useState(initial.copy);
  const [isCopying, setCopying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!system && !copy) return null;
  const shown = copy ?? system?.definition ?? { groups: [] };
  const gameHasStats = system !== null && hasStats(system.definition);
  // No copy and a game with no stats: there is no definition to draw, only
  // the line saying the game has none, and for the storyteller the button
  // that starts one.
  const hasNone = !copy && !gameHasStats;
  // The lines under the heading are only for a copy, set against the game's,
  // and for a game with no stats. A story on its game's stat block has
  // nothing to say there that the SYSTEM pill's tooltip does not.
  const hasLines = copy !== null || hasNone;

  async function copyToStory() {
    setCopying(true);
    setError(null);
    try {
      const result = await sa_copySystemStatBlockDefinition(idStory);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setCopy(result.copy);
      toaster.create({ title: "This story has its own stat block now.", type: "success" });
    } catch {
      setError("The stat block could not be copied. Try again.");
    } finally {
      setCopying(false);
    }
  }

  return (
    <StoryPageCard onImage={onImage} headingId={headingId}>
      <HStack gap="2" align="center" wrap="wrap">
        <Heading id={headingId} size="xl">
          Stat Block Definitions
        </Heading>
        {copy ? (
          <Badge variant="solid" colorPalette="teal" flexShrink="0">
            LOCAL
          </Badge>
        ) : (
          system && (
            <WithTooltip
              tooltip={
                <>
                  {system.label}
                  <Updated stamp={system.definition.updatedAt} />
                </>
              }
            >
              {/* Focusable, so the keyboard reaches the tooltip too. */}
              <Badge
                variant="solid"
                colorPalette="gray"
                flexShrink="0"
                tabIndex={0}
                _focusVisible={{ outline: "2px solid", outlineColor: "colorPalette.focusRing" }}
              >
                SYSTEM
              </Badge>
            </WithTooltip>
          )
        )}
        {/* With no copy and a game with stats there is no line under the
            heading, so the one thing the storyteller can do ends the
            heading's own row, pushed to its right. */}
        {isStoryteller && !copy && !hasNone && (
          <Button ms="auto" variant="outline" loading={isCopying} onClick={copyToStory}>
            <Copy /> Make Local Copy to Edit
          </Button>
        )}
      </HStack>
      {hasLines && (
        <Stack gap="0" color={mutedColor}>
          {copy && (
            <Text data-testid="stat-block-copy">
              This story&apos;s copy
              <Updated stamp={copy.updatedAt} />
            </Text>
          )}
          {system && !gameHasStats && (
            <Text data-testid="stat-block-game">{system.label} has no stat blocks.</Text>
          )}
          {system && gameHasStats && copy && (
            <HStack gap="2" data-testid="stat-block-game">
              <Text>
                {system.label}&apos;s
                <Updated stamp={system.definition.updatedAt} />
              </Text>
              {isNewer(system.definition.updatedAt, copy.updatedAt) && (
                <Badge colorPalette="orange" variant="solid">
                  Newer
                </Badge>
              )}
            </HStack>
          )}
        </Stack>
      )}

      {isStoryteller && (copy || hasNone) && (
        <HStack wrap="wrap" gap="3">
          {copy ? (
            <>
              <Button asChild variant="outline">
                <NextLink href={`/stories/${idStory}/stat-blocks`}>
                  <Pencil /> Edit stat block
                </NextLink>
              </Button>
              {system && gameHasStats && (
                <DeleteButton
                  trigger="button"
                  verb="Overwrite"
                  thing="this story's stat block"
                  label="Overwrite with the game's"
                  icon={<RefreshCw />}
                  done="This story's stat block now matches the game's."
                  failed="The stat block could not be overwritten. Try again."
                  onDelete={async () => {
                    const result = await sa_copySystemStatBlockDefinition(idStory);
                    if (result.ok) setCopy(result.copy);
                    return result;
                  }}
                >
                  {`${system.label}'s stat block as it stands replaces this story's copy, and every change made to the copy is lost.`}
                </DeleteButton>
              )}
            </>
          ) : (
            <Button asChild variant="outline">
              <NextLink href={`/stories/${idStory}/stat-blocks`}>
                <Plus /> Make New Stat Blocks
              </NextLink>
            </Button>
          )}
        </HStack>
      )}
      <FormError message={error} size="sm" />

      {!hasNone && (
        <StatBlockDefinitionView definition={shown} mutedColor={mutedColor} onImage={onImage} />
      )}
    </StoryPageCard>
  );
}
