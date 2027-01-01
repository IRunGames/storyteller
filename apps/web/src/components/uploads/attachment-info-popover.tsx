"use client";

import { useId } from "react";
import { DataList, Popover, Portal } from "@chakra-ui/react";
import { Info } from "lucide-react";
import { IconButtonWithTooltip } from "@/components/buttons/icon-button-with-tooltip";
import { LocalDate } from "@/components/dates/local-date";
import { formatFileSize } from "@/lib/file-size";

/** What is known about an attachment's file, for its storyteller. */
export type AttachmentInfo = {
  /** When the file was added, as an ISO string; null or absent where the row is only known by id. */
  createdAt?: string | null;
  /** The file's size in bytes; null or absent for a typed link, which has no file of ours. */
  byteSize?: number | null;
};

type Props = {
  /** What the attachment is called, to name the button. */
  label: string;
  info: AttachmentInfo;
  /**
   * False draws the popover where the button is rather than at the end of
   * the page: inside a modal dialog, such as the full-size preview, which
   * makes everything outside itself inert.
   */
  portalled?: boolean;
};

/**
 * What an attachment's storyteller may know of the file besides its name and
 * its tags: when it was added and how large it is. A button that opens a
 * small popover, since neither is worth a place of its own on the card or
 * the preview. A line is left out when the row has nothing for it, as a
 * typed link has no size, and the button with them when it has neither: a
 * row the field knows only by its id carries no date.
 */
export function AttachmentInfoPopover({ label, info, portalled = true }: Props) {
  const triggerId = useId();
  const created = info.createdAt ? new Date(info.createdAt) : null;
  const createdAt = created && !Number.isNaN(created.getTime()) ? created : null;
  const byteSize = info.byteSize ?? null;
  if (createdAt === null && byteSize === null) return null;
  return (
    // Not lazyMount, as the tags popover is not: zag links the dialog to its
    // title only when the title is in the page as the machine starts.
    <Popover.Root ids={{ trigger: triggerId }} positioning={{ placement: "top-end" }}>
      <IconButtonWithTooltip
        label={`File details, ${label}`}
        tooltip="File details"
        popoverTrigger={triggerId}
        portalled={portalled}
      >
        <Info />
      </IconButtonWithTooltip>
      <Portal disabled={!portalled}>
        <Popover.Positioner>
          <Popover.Content w="auto" minW="3xs">
            <Popover.Arrow />
            <Popover.Header fontWeight="semibold">
              <Popover.Title>File details</Popover.Title>
            </Popover.Header>
            <Popover.Body>
              <DataList.Root orientation="horizontal" size="sm" gap="2">
                {createdAt !== null && (
                  <DataList.Item>
                    <DataList.ItemLabel minW="16">Created</DataList.ItemLabel>
                    <DataList.ItemValue>
                      <LocalDate value={createdAt} withTime />
                    </DataList.ItemValue>
                  </DataList.Item>
                )}
                {byteSize !== null && (
                  <DataList.Item>
                    <DataList.ItemLabel minW="16">Size</DataList.ItemLabel>
                    <DataList.ItemValue>{formatFileSize(byteSize)}</DataList.ItemValue>
                  </DataList.Item>
                )}
              </DataList.Root>
            </Popover.Body>
          </Popover.Content>
        </Popover.Positioner>
      </Portal>
    </Popover.Root>
  );
}
