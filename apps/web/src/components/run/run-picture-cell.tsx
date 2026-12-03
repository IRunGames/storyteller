"use client";

import type { ReactNode } from "react";
import { Box, HStack } from "@chakra-ui/react";
import { Minus, Plus } from "lucide-react";
import { IconButtonWithTooltip } from "@/components/buttons/icon-button-with-tooltip";
import { AttachmentPreview } from "@/components/uploads/attachment-preview";
import type { FileNameEdit } from "@/components/uploads/attachment-file-name-popover";

type Props = {
  /** The picture's address, or null for none. */
  imageUrl: string | null;
  /** It is a players' copy that shows nothing of the picture, which the thumbnail says. */
  fogCovered?: boolean;
  /** It is a players' copy with fog on it somewhere, which the full-size preview marks. */
  fogActive?: boolean;
  /** What is pictured, for the preview's name. */
  label: string;
  /**
   * Where `label` is an upload's file name, as the scene's cover is: the
   * preview's name renames it (AttachmentPreview). Absent for a name that is
   * not the file's, as an element's own picture is called by the element.
   */
  editFileName?: FileNameEdit;
  /** What the + is called: "Add picture" for an element, "Add cover" for the scene. */
  addLabel: string;
  /** What the − is called. */
  removeLabel: string;
  /** The picker is open below the rows; the + reports it and turns solid. */
  picking: boolean;
  onPickingChange: (open: boolean) => void;
  /**
   * The −. Left out while a removal is out, so a second press cannot send
   * it twice, and where nothing may change.
   */
  onRemove?: () => void;
  /** False where nothing may change, in a complete scene: the + is left out. */
  canChange?: boolean;
  /** Drawn over the thumbnail's lower corner: the scene card's cover star. */
  corner?: ReactNode;
  /** The thumbnail's side, a spacing token; wider where a corner control sits on it. */
  size?: "10" | "14";
  /** Drawn after the thumbnail and its −: the picture's annotation controls. */
  actions?: ReactNode;
};

/**
 * One row's picture in the element panel: the attachment it points at as a
 * small icon, which opens it full size, with a − to take it away; or, with
 * none, a + that opens a picker in place below the rows. The element's own
 * picture and the scene's cover are both shown this way, so the two rows
 * read alike.
 */
export function RunPictureCell({
  imageUrl,
  fogCovered = false,
  fogActive = false,
  label,
  editFileName,
  addLabel,
  removeLabel,
  picking,
  onPickingChange,
  onRemove,
  canChange = true,
  corner,
  size = "10",
  actions,
}: Props) {
  if (imageUrl) {
    return (
      <HStack gap="1">
        {/* Pressed, it opens full size, as the pill's picture does; the
            attachment's tags are not this thing's, so they are left out. */}
        <Box
          position="relative"
          boxSize={size}
          flexShrink="0"
          rounded="sm"
          overflow="hidden"
          bg="bg.muted"
        >
          <AttachmentPreview
            url={imageUrl}
            label={label}
            editFileName={editFileName}
            tags={[]}
            isCover={false}
            showTags={false}
            fogCovered={fogCovered}
            fogActive={fogActive}
          />
          {corner}
        </Box>
        {canChange && onRemove && (
          <IconButtonWithTooltip label={removeLabel} onClick={onRemove} outlined>
            <Minus />
          </IconButtonWithTooltip>
        )}
        {actions}
      </HStack>
    );
  }
  if (!canChange) return null;
  return (
    <IconButtonWithTooltip
      label={addLabel}
      expanded={picking}
      onClick={() => onPickingChange(!picking)}
      outlined
    >
      <Plus />
    </IconButtonWithTooltip>
  );
}
