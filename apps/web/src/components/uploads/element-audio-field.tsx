"use client";

import { useEffect, useState } from "react";
import { Button, FileUpload, HStack, List, Spinner, Text } from "@chakra-ui/react";
import { Minus, Music, Upload } from "lucide-react";
import { isAudio, type Attachment } from "@/lib/attachments";
import { attachmentLabel } from "@/lib/run";
import { useLatest } from "@/hooks/use-latest";
import { IconButtonWithTooltip } from "@/components/buttons/icon-button-with-tooltip";
import { DeleteButton } from "@/components/confirm/delete-button";
import { AudioAudition } from "@/components/audio/audio-audition";
import {
  sa_getElementAudio,
  sa_listAttachments,
  sa_setElementAudio,
  type ElementAudioFile,
} from "./actions";
import { AudioFileMark } from "./audio-file-mark";
import { useAttachmentRows } from "./use-attachment-rows";
import { useAttachmentUploads } from "./use-attachment-uploads";

type Props = {
  /** The Audio element whose file this is; null on a create form, before the element exists. */
  idElement: number | null;
  /** The story whose pool a file is chosen from, and a create form's upload goes into. */
  idStory: number;
  /**
   * A create form's file, held by the form so it outlasts the field: the
   * form draws the field only while its kind reads Audio, and sends the
   * file's id for the create action to give the new element. Unused for an
   * element that exists, which is given its file here and now.
   */
  value?: ElementAudioFile | null;
  /** A create form's: told the file chosen or uploaded, or null when it is taken away. */
  onChange?: (file: ElementAudioFile | null) => void;
  /**
   * A create form's: told whether a file is still going up, and false once
   * the field is taken away, so the form can hold its submit meanwhile: an
   * element made while its file is going up would be made without it.
   */
  onUploading?: (uploading: boolean) => void;
  /**
   * An element that exists: told the file it now plays once the change is
   * made (one chosen, one uploaded that has landed), or null once it is
   * taken off, so the run table's pills play it without the space being
   * read again.
   */
  onChanged?: (file: ElementAudioFile | null) => void;
  /**
   * Plays the file here alone, under its name (AudioAudition), for a form
   * whose element has no other controls to hear it by: the Prep Work
   * board's. The run screen's forms leave it out, since its library rows
   * and pills already play the element.
   */
  audition?: boolean;
};

/**
 * An existing element's file as the field shows it, and the upload it had
 * seen land when it was set: what is chosen here stands until an upload
 * lands after it.
 */
type Choice = { file: ElementAudioFile | null; seenUpload: number | undefined };

/** A row as the file the field shows. */
const fileOf = (row: Attachment): ElementAudioFile => ({
  idAttachment: row.idAttachment,
  fileName: row.fileName,
  url: row.url,
});

/**
 * An Audio element's audio file: the file by name, with a − to take it off,
 * or, with none, Upload audio and Choose from the story, which lists the
 * story's finished audio files and nothing else. Its uploads take audio
 * alone (useAttachmentUploads' audioOnly).
 *
 * For an element that exists, the change is made at once, as its pictures
 * are: a file uploaded goes to the element (sa_createAttachment), which
 * plays it once it has landed (sa_markAttachmentReady), so a failed upload
 * leaves the old sound; one chosen is given to it (sa_setElementAudio); the
 * − asks first, since it takes the sound away, and leaves the file in the
 * story. On a create form there is no element yet, so, as the new-element
 * form's pictures do, an upload goes into the story's pool and the file
 * chosen or uploaded is only handed to the form (value and onChange).
 */
export function ElementAudioField({
  idElement,
  idStory,
  value = null,
  onChange,
  onUploading,
  onChanged,
  audition = false,
}: Props) {
  // The file an element has, read as the field mounts: undefined while that
  // read is out. A create form's is its value instead.
  const [choice, setChoice] = useState<Choice | undefined>(undefined);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The rows are this field's own uploads alone, so they are kept as a
  // create form's are, with no list of the holder's to load: idExternal is
  // null here, and only the uploads below name the holder.
  const ownUploads = useAttachmentRows({
    kind: idElement === null ? "STORY" : "ELEMENT",
    idExternal: null,
    value: [],
  });
  const uploads = useAttachmentUploads({
    kind: idElement === null ? "STORY" : "ELEMENT",
    idExternal: idElement ?? idStory,
    audioOnly: true,
    rows: ownUploads,
    setFieldError: setError,
    setAddError: setError,
  });
  // The newest upload that has landed (rows are newest first), and those
  // still going up.
  const finished = ownUploads.rows.find((row) => row.status === "READY" && row.url !== null);
  const going = ownUploads.rows.filter((row) => row.status === "UPLOADING");
  const finishedId = finished?.idAttachment;
  const uploading = going.length > 0;

  const latest = useLatest({ finished, finishedId, idElement, onChange, onUploading, onChanged });

  // Whether a file is going up, for a create form to hold its submit on.
  useEffect(() => {
    const tell = latest.current.onUploading;
    tell?.(uploading);
    return () => tell?.(false);
  }, [uploading, latest]);

  useEffect(() => {
    if (idElement === null) return;
    let live = true;
    sa_getElementAudio(idElement).then(
      (file) => live && setChoice({ file, seenUpload: latest.current.finishedId }),
      () => {
        if (!live) return;
        setChoice({ file: null, seenUpload: latest.current.finishedId });
        setError("The element's audio could not be read.");
      },
    );
    return () => {
      live = false;
    };
  }, [idElement, latest]);

  // A create form is told of an upload once it has landed; an element was
  // given it by the server as it landed, and its holder is told it plays it.
  useEffect(() => {
    const { finished: row, idElement: element, onChange: tell, onChanged: told } = latest.current;
    if (finishedId === undefined || !row) return;
    if (element === null) tell?.(fileOf(row));
    else told?.(fileOf(row));
  }, [finishedId, latest]);

  // A create form shows its value. An element shows an upload that landed
  // after the last choice made here, or else that choice.
  const shown: ElementAudioFile | null | undefined =
    idElement === null
      ? value
      : finished && finished.idAttachment !== choice?.seenUpload
        ? fileOf(finished)
        : choice?.file;

  function choose(file: ElementAudioFile | null) {
    if (idElement === null) onChange?.(file);
    else {
      setChoice({ file, seenUpload: finishedId });
      onChanged?.(file);
    }
    setPicking(false);
    setError(null);
  }

  async function pick(row: Attachment) {
    if (idElement === null) {
      choose(fileOf(row));
      return;
    }
    try {
      const result = await sa_setElementAudio(idElement, row.idAttachment);
      if (result.ok) choose(fileOf(row));
      else setError(result.error);
    } catch {
      setError("The audio could not be changed. Try again.");
    }
  }

  const name = shown ? attachmentLabel(shown) : "";
  const remove =
    idElement === null ? (
      <IconButtonWithTooltip label="Remove audio" outlined onClick={() => choose(null)}>
        <Minus />
      </IconButtonWithTooltip>
    ) : (
      <DeleteButton
        thing={name}
        label="Remove audio"
        verb="Remove"
        icon={<Minus />}
        variant="outline"
        done={null}
        failed="The audio could not be removed. Try again."
        onDelete={async () => {
          const result = await sa_setElementAudio(idElement, null);
          if (result.ok) choose(null);
          return result;
        }}
      >
        The element plays nothing until it is given another. The file stays in the story&apos;s
        attachments, to be chosen again.
      </DeleteButton>
    );

  return (
    // The machine's root holds the whole field, so its hidden input is there
    // whatever is shown, and an upload carries on when the file it brings
    // replaces the buttons.
    <FileUpload.RootProvider
      value={uploads.fileUpload}
      role="group"
      aria-label="Audio file"
      gap="2"
      alignItems="stretch"
    >
      <FileUpload.HiddenInput />
      {shown === undefined ? (
        <Text fontSize="sm" color="fg.muted">
          Loading…
        </Text>
      ) : shown ? (
        <>
          <HStack gap="2">
            <AudioFileMark />
            <Text fontSize="sm" flex="1" minW="0" truncate title={name}>
              {name}
            </Text>
            {remove}
          </HStack>
          {/* Keyed by the file, so another one starts at rest. */}
          {audition && shown.url && <AudioAudition key={shown.url} url={shown.url} />}
        </>
      ) : (
        <HStack gap="2" wrap="wrap">
          <FileUpload.Trigger asChild>
            <Button size="xs" variant="outline">
              <Upload />
              Upload audio
            </Button>
          </FileUpload.Trigger>
          <Button
            size="xs"
            variant="outline"
            aria-expanded={picking}
            onClick={() => setPicking((open) => !open)}
          >
            <Music />
            Choose from the story
          </Button>
        </HStack>
      )}
      {going.map((row) => (
        <HStack key={row.idAttachment} gap="2" fontSize="sm" color="fg.muted">
          <Spinner size="xs" />
          <Text minW="0" truncate>
            Uploading {attachmentLabel(row)}…
          </Text>
        </HStack>
      ))}
      {picking && !shown && <StoryAudioList idStory={idStory} onPick={(row) => void pick(row)} />}
      {error && (
        <Text role="alert" textStyle="sm" color="fg.error">
          {error}
        </Text>
      )}
    </FileUpload.RootProvider>
  );
}

/**
 * The story's finished audio files, to choose one from: read as the list
 * opens. Pictures and PDFs in the pool are left out, as is a file still
 * going up, which has nothing to play yet.
 */
function StoryAudioList({
  idStory,
  onPick,
}: {
  idStory: number;
  onPick: (row: Attachment) => void;
}) {
  const [rows, setRows] = useState<Attachment[] | null>(null);

  useEffect(() => {
    let live = true;
    sa_listAttachments("STORY", idStory).then(
      (found) =>
        live && setRows(found.filter((row) => row.status === "READY" && row.url && isAudio(row))),
      () => live && setRows([]),
    );
    return () => {
      live = false;
    };
  }, [idStory]);

  if (rows === null) {
    return (
      <Text fontSize="sm" color="fg.muted">
        Loading…
      </Text>
    );
  }
  if (rows.length === 0) {
    return (
      <Text fontSize="sm" color="fg.muted">
        The story has no audio files yet.
      </Text>
    );
  }
  return (
    <List.Root
      gap="1"
      listStyleType="none"
      maxH="48"
      overflowY="auto"
      aria-label="The story's audio files"
    >
      {rows.map((row) => {
        const name = attachmentLabel(row);
        return (
          <List.Item key={row.idAttachment}>
            <HStack gap="2" p="1">
              <AudioFileMark />
              <Text fontSize="sm" flex="1" minW="0" truncate title={name}>
                {name}
              </Text>
              <Button
                size="xs"
                variant="outline"
                flexShrink="0"
                aria-label={`Use ${name}`}
                onClick={() => onPick(row)}
              >
                Use
              </Button>
            </HStack>
          </List.Item>
        );
      })}
    </List.Root>
  );
}
