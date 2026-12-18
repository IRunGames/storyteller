"use client";

import { useEffect, useRef, useState } from "react";
import { FileUpload, HStack, Spinner, Stack, Text } from "@chakra-ui/react";
import { Music } from "lucide-react";
import { attachmentLabel } from "@/lib/run";
import { useLatest } from "@/hooks/use-latest";
import { sa_createAudioElementFromFile } from "@/components/prep/actions";
import { useAttachmentRows } from "@/components/uploads/use-attachment-rows";
import { useAttachmentUploads } from "@/components/uploads/use-attachment-uploads";

type Props = {
  idStory: number;
  /** Whether the dropzone is drawn: the Audio tab is in view and its upload button pressed. */
  showDropzone: boolean;
  /** Whether the files still going up are listed: the Audio tab is in view. */
  showProgress: boolean;
  /** An element was made from a file that landed, so the tab lists afresh. */
  onCreated: () => void;
};

/**
 * The library's Audio tab's uploader: a dropzone that takes several audio
 * files at once, as the Attachments tab's takes pictures, and makes an
 * Audio element of each. A file goes up into the story's pool
 * (useAttachmentUploads, audio alone), and once it has landed the element is
 * made from it, named for the file (sa_createAudioElementFromFile); a file
 * that fails to go up says so in a toast and makes nothing.
 *
 * It stays mounted while the library is, whatever tab is in view and
 * whether or not the dropzone is open, so a file still going up when the
 * storyteller looks elsewhere becomes its element all the same.
 */
export function RunAudioUploads({ idStory, showDropzone, showProgress, onCreated }: Props) {
  const [error, setError] = useState<string | null>(null);
  // This uploader's own rows alone, as a create form's audio field keeps
  // them: idExternal is null here, and only the uploads name the story.
  const own = useAttachmentRows({ kind: "STORY", idExternal: null, value: [] });
  const uploads = useAttachmentUploads({
    kind: "STORY",
    idExternal: idStory,
    audioOnly: true,
    rows: own,
    setFieldError: setError,
    setAddError: setError,
  });
  const going = own.rows.filter((row) => row.status === "UPLOADING");
  const landed = own.rows
    .filter((row) => row.status === "READY" && row.url !== null)
    .map((row) => row.idAttachment);
  const landedKey = landed.join(",");
  // The files an element has been asked for, so each makes one.
  const asked = useRef(new Set<number>());
  const latest = useLatest({ landed, onCreated });

  useEffect(() => {
    for (const idAttachment of latest.current.landed) {
      if (asked.current.has(idAttachment)) continue;
      asked.current.add(idAttachment);
      sa_createAudioElementFromFile(idStory, idAttachment).then(
        (result) => {
          if (result.ok) latest.current.onCreated();
          else setError(result.error);
        },
        () => setError("An element could not be made from an uploaded file. Try again."),
      );
    }
  }, [landedKey, idStory, latest]);

  if (!showDropzone && !(showProgress && (going.length > 0 || error))) return null;
  return (
    <Stack gap="2" pt="3" flexShrink="0">
      {showDropzone && (
        <FileUpload.RootProvider value={uploads.fileUpload} w="full">
          <FileUpload.HiddenInput />
          <FileUpload.Dropzone w="full" minH="8rem">
            <Music size={32} />
            <FileUpload.DropzoneContent>
              <Text>Drag audio files here or click to browse</Text>
            </FileUpload.DropzoneContent>
          </FileUpload.Dropzone>
        </FileUpload.RootProvider>
      )}
      {going.map((row) => (
        <HStack key={row.idAttachment} gap="2" fontSize="sm" color="fg.muted">
          <Spinner size="xs" />
          <Text minW="0" truncate>
            Uploading {attachmentLabel(row)}…
          </Text>
        </HStack>
      ))}
      {error && (
        <Text role="alert" textStyle="sm" color="fg.error">
          {error}
        </Text>
      )}
    </Stack>
  );
}
