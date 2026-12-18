"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import { Box, chakra, Heading, Popover, Portal, Stack, Text } from "@chakra-ui/react";
import { ChevronDown, Info, Pencil } from "lucide-react";
import type { SceneText } from "@/lib/scenes";
import { toaster } from "@/components/ui/toaster";
import { IconButtonWithTooltip } from "@/components/buttons/icon-button-with-tooltip";
import { WithTooltip } from "@/components/buttons/with-tooltip";
import type { ScenePicturesProps } from "./scene-pictures";
import { SceneTextForm, type SceneTextSaver } from "./scene-text-form";

type Props = {
  idStory: number;
  /** The scene whose words the panel holds. */
  idStoryScene: number;
  /** The scene's title, which heads the panel and names the chevron. */
  title: string;
  text: SceneText;
  /** Which action saves the panel; see SceneTextForm. */
  saver: SceneTextSaver;
  /** The text as stored, for the table to keep, and the title when the panel renames the scene. */
  onSaved: (text: SceneText, title?: string) => void;
  /** The live-edit page: the panel renames the scene too (SceneTextForm's Title). */
  editTitle?: boolean;
  /** A line under Notes; see SceneTextForm. */
  notesHint?: string;
  /** The scene's pictures under the fields, for the storyteller's panels; see SceneTextForm. */
  pictures?: ScenePicturesProps;
  /**
   * Controls for the scene itself, drawn above the form: the live-edit
   * page's Intro switch. Left out of a read-only panel.
   */
  options?: ReactNode;
  /** A look at the scene (scenePreviewPath): the text is shown as it is, with no form. */
  readOnly?: boolean;
  /**
   * What the button shows: the storyteller's table has a chevron, which
   * turns over while the panel is open, as its pills' panels do; the
   * players' table and the preview an info button, as their pills' info is;
   * the storyboard's card a pencil, since there the panel is the one way to
   * change the scene's words, and the button is named Edit for it.
   */
  icon?: "chevron" | "info" | "pencil";
  /** The button's colour; the storyboard's card passes its white. */
  color?: string;
  /**
   * The storyteller's tables: the scene's title itself is the trigger, an
   * h2 holding a button of the title and the chevron, named by the title,
   * with "Click to open scene options" on hover; `icon` is then the chevron.
   */
  asTitle?: boolean;
};

/**
 * The chevron beside the scene's title at either table, or on the
 * storyteller's tables the title itself with the chevron after it
 * (asTitle), and the panel it opens: the scene editor (SceneTextForm), the
 * description and notes for
 * the storyteller at /run and the players at /play alike, so what the scene
 * is and what is being kept about it can be written up as it is played, and
 * for the storyteller the title and the scene's pictures as well.
 * The chevron turns over while the panel is open. The form is only drawn
 * while the panel is open, so each opening starts from the text as the
 * table holds it now; the title stays in the page while closed, for the
 * reason run-element-info-popover.tsx gives. Read only, the panel shows
 * the description and the notes as they are, a dash for one not written.
 */
export function SceneTextPopover({
  idStory,
  idStoryScene,
  title,
  text,
  saver,
  onSaved,
  readOnly = false,
  icon = "chevron",
  color,
  editTitle = false,
  notesHint,
  pictures,
  options,
  asTitle = false,
}: Props) {
  const triggerId = useId();
  const [open, setOpen] = useState(false);
  const label = icon === "pencil" ? `Edit ${title}` : `Describe ${title}`;
  // The description takes focus as the panel opens: zag would otherwise
  // settle focus on the panel itself a moment after opening, taking it off
  // whatever field was pressed first.
  const content = useRef<HTMLDivElement>(null);

  return (
    <Popover.Root
      ids={{ trigger: triggerId }}
      open={open}
      onOpenChange={(details) => setOpen(details.open)}
      positioning={{ placement: "bottom-end" }}
      initialFocusEl={() => content.current?.querySelector("textarea") ?? null}
    >
      {asTitle ? (
        <Heading as="h2" size="md" minW="0" display="inline-flex">
          <WithTooltip tooltip="Click to open scene options" popoverTrigger={triggerId}>
            <chakra.button
              type="button"
              aria-expanded={open}
              display="inline-flex"
              alignItems="center"
              gap="1"
              minW="0"
              maxW="full"
              cursor="pointer"
              rounded="md"
              px="1"
              textAlign="start"
              _hover={{ bg: "bg.muted" }}
              _focusVisible={{ outline: "2px solid", outlineColor: "colorPalette.focusRing" }}
            >
              <chakra.span truncate title={title}>
                {title}
              </chakra.span>
              <chakra.span
                display="inline-flex"
                flexShrink="0"
                transition="transform 0.15s"
                transform={open ? "rotate(180deg)" : undefined}
                aria-hidden
              >
                <ChevronDown size={18} />
              </chakra.span>
            </chakra.button>
          </WithTooltip>
        </Heading>
      ) : (
        <IconButtonWithTooltip
          label={label}
          tooltip={icon === "pencil" ? label : "Description and notes"}
          aria-expanded={open}
          color={color}
          popoverTrigger={triggerId}
        >
          {icon === "info" ? (
            <Info />
          ) : icon === "pencil" ? (
            <Pencil />
          ) : (
            <chakra.span
              display="inline-flex"
              transition="transform 0.15s"
              transform={open ? "rotate(180deg)" : undefined}
            >
              <ChevronDown />
            </chakra.span>
          )}
        </IconButtonWithTooltip>
      )}
      <Portal>
        <Popover.Positioner>
          <Popover.Content ref={content} w="md" maxH="80vh" overflowY="auto">
            <Popover.Arrow />
            <Popover.Header>
              <Popover.Title fontWeight="semibold">{title}</Popover.Title>
            </Popover.Header>
            <Popover.Body>
              {open && readOnly && (
                <Stack gap="3">
                  {(["description", "notes"] as const).map((field) => (
                    <Stack key={field} gap="1">
                      <Text fontSize="sm" fontWeight="medium" textTransform="capitalize">
                        {field}
                      </Text>
                      {text[field] ? (
                        <Text whiteSpace="pre-wrap">{text[field]}</Text>
                      ) : (
                        <Text color="fg.subtle">—</Text>
                      )}
                    </Stack>
                  ))}
                </Stack>
              )}
              {open && !readOnly && options && <Box pb="4">{options}</Box>}
              {open && !readOnly && (
                <SceneTextForm
                  idStory={idStory}
                  idStoryScene={idStoryScene}
                  text={text}
                  saver={saver}
                  title={editTitle ? title : undefined}
                  notesHint={notesHint}
                  pictures={pictures}
                  onSaved={(saved, savedTitle) => {
                    onSaved(saved, savedTitle);
                    setOpen(false);
                    toaster.create({ title: "Scene saved", type: "success" });
                  }}
                  onCancel={() => setOpen(false)}
                />
              )}
            </Popover.Body>
          </Popover.Content>
        </Popover.Positioner>
      </Portal>
    </Popover.Root>
  );
}
