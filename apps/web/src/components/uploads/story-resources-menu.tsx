"use client";

import { useEffect, useId, useState } from "react";
import { Badge, Box, HStack, Image, Menu, Portal, Text } from "@chakra-ui/react";
import { FileText, Image as ImageIcon, Users } from "lucide-react";
import type { StoryResource } from "@/lib/attachments";
import { onStoryResourcesChanged } from "@/lib/story-resources-events";
import { IconButtonWithTooltip } from "@/components/buttons/icon-button-with-tooltip";
import { WithTooltip } from "@/components/buttons/with-tooltip";
import { sa_listStoryResources } from "./actions";
import { StoryResourcesIcon } from "./story-resources-icon";

type Props = {
  idStory: number;
  /** The viewer tells the story: each resource the players see is marked so. */
  isStoryteller: boolean;
  /** Drawn over the story's cover, dark whatever the theme: the icon is white on a scrim. */
  onImage?: boolean;
  /**
   * A smaller button, 28px rather than 32, with less room round its icon:
   * the tables' header, where it sits in the line of the title between the
   * slash and the story's name.
   */
  compact?: boolean;
  /**
   * Bumped by a page that hears the story's resources changed elsewhere (the
   * play table, over the story's channel), to read the list again.
   */
  version?: number;
};

/**
 * The story's resources, from an icon in a page's header: the story's page,
 * its storyboard, and its run and play tables. Drawn only when there is at
 * least one for the viewer (sa_listStoryResources: every one for the
 * storyteller, the shared ones for a player). The menu lists them by name,
 * the whole name in a tooltip where a long one is cut short, with a preview
 * beside the list of the one under the pointer or the keys (a PDF's first
 * page, or a picture itself), and choosing one opens it in a new tab.
 *
 * Read as it mounts, again each time it opens, when `version` moves, and when
 * this page says it changed one (onStoryResourcesChanged): a box pressed on a
 * card, a PDF uploaded, a resource renamed or removed.
 */
export function StoryResourcesMenu({
  idStory,
  isStoryteller,
  onImage = false,
  compact = false,
  version = 0,
}: Props) {
  const triggerId = useId();
  // The menu's own id, so each item's tooltip can share the id the menu
  // finds that item by (WithTooltip's triggerId).
  const menuId = useId();
  const [resources, setResources] = useState<StoryResource[]>([]);
  const [highlighted, setHighlighted] = useState<string | null>(null);
  // Previews that would not load, such as a typed link that is not a picture.
  const [broken, setBroken] = useState<ReadonlySet<string>>(new Set());

  // Bumped to read the list again: as the menu opens, and when this page
  // says it changed one.
  const [reads, setReads] = useState(0);
  const readAgain = () => setReads((count) => count + 1);

  useEffect(() => {
    let live = true;
    sa_listStoryResources(idStory)
      .then((rows) => {
        if (live) setResources(rows);
      })
      // Kept as it was: the next opening or change reads it again.
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [idStory, version, reads]);
  useEffect(() => onStoryResourcesChanged(readAgain), []);

  if (resources.length === 0) return null;
  const shown =
    resources.find((resource) => String(resource.idAttachment) === highlighted) ?? resources[0];
  const preview = shown.previewUrl && !broken.has(shown.previewUrl) ? shown.previewUrl : null;

  return (
    <Menu.Root
      id={menuId}
      ids={{ trigger: triggerId }}
      positioning={{ placement: "bottom-end" }}
      onOpenChange={(details) => {
        if (details.open) readAgain();
        else setHighlighted(null);
      }}
      onHighlightChange={(details) => setHighlighted(details.highlightedValue)}
    >
      <IconButtonWithTooltip
        label="Story resources"
        menuTrigger={triggerId}
        color={onImage ? "whiteAlpha.900" : undefined}
        bg={onImage ? "blackAlpha.400" : undefined}
        _hover={onImage ? { bg: "blackAlpha.600" } : undefined}
        h={compact ? "7" : undefined}
        minW={compact ? "7" : undefined}
      >
        <StoryResourcesIcon />
      </IconButtonWithTooltip>
      <Portal>
        <Menu.Positioner>
          <Menu.Content p="0" overflow="hidden">
            <HStack align="stretch" gap="0">
              <Box w="64" maxH="80" overflowY="auto" p="1">
                {resources.map((resource) => {
                  const value = String(resource.idAttachment);
                  return (
                    // The whole name on hover, since a long one is cut short
                    // in the list. The tooltip takes the id the menu finds
                    // the item by (`${menuId}/${value}`), so the two agree.
                    <WithTooltip
                      key={resource.idAttachment}
                      tooltip={resource.name}
                      triggerId={`${menuId}/${value}`}
                    >
                      <Menu.Item value={value} asChild>
                        <a href={resource.url} target="_blank" rel="noopener noreferrer">
                          {/* What it is, in a slot of one width so the names
                              line up: the PDF badge its card wears, or a
                              picture. Its name says it to a screen reader. */}
                          <Box
                            as="span"
                            aria-hidden
                            w="8"
                            flexShrink="0"
                            display="flex"
                            justifyContent="center"
                          >
                            {resource.isPdf ? (
                              <Badge size="sm" variant="solid" colorPalette="gray">
                                PDF
                              </Badge>
                            ) : (
                              <ImageIcon size={18} />
                            )}
                          </Box>
                          <Text flex="1" minW="0" truncate>
                            {resource.name}
                          </Text>
                          {isStoryteller && resource.sharedWithPlayers && (
                            <Box as="span" color="fg.muted" flexShrink="0">
                              <Users size={14} aria-label="Players see it" role="img" />
                            </Box>
                          )}
                        </a>
                      </Menu.Item>
                    </WithTooltip>
                  );
                })}
              </Box>
              {/* The preview of the one under the pointer or the keys, the
                  first until then. Decoration: the item itself opens the
                  file. Left out on a phone, where the menu has no room. */}
              <Box
                aria-hidden
                display={{ base: "none", sm: "flex" }}
                w="44"
                p="2"
                alignItems="center"
                justifyContent="center"
                borderStartWidth="1px"
                bg="bg.muted"
              >
                {preview ? (
                  <Image
                    src={preview}
                    alt=""
                    maxW="full"
                    maxH="64"
                    objectFit="contain"
                    rounded="sm"
                    boxShadow="sm"
                    onError={() => setBroken((current) => new Set(current).add(preview))}
                  />
                ) : (
                  <Box color="fg.muted">
                    <FileText size={40} />
                  </Box>
                )}
              </Box>
            </HStack>
          </Menu.Content>
        </Menu.Positioner>
      </Portal>
    </Menu.Root>
  );
}
