"use client";

import { useRef, useState, type DragEvent, type ReactNode } from "react";
import { upload } from "@vercel/blob/client";
import { Flex, Spinner, Text } from "@chakra-ui/react";
import { useUser } from "@/components/auth/user-provider";
import {
  sa_createAttachment,
  sa_deleteAttachment,
  sa_markAttachmentReady,
  sa_setAttachmentCover,
} from "@/components/uploads/actions";
import { toaster } from "@/components/ui/toaster";
import {
  ALLOWED_IMAGE_TYPES,
  attachmentPictureRule,
  isPickedTooLarge,
  pickedLimit,
  uploadPrefix,
} from "@/lib/image-uploads";
import { pictureForUpload, pictureProblem } from "@/lib/picture-conversion";
import { glass } from "@/theme";

type Props = {
  idStoryScene: number;
  /** The scene is complete, so its pictures are locked: the space takes no drop. */
  locked: boolean;
  /** The dropped picture is the scene's cover now, at this address. */
  onCover: (url: string) => void;
  /** A dropped picture joined the scene's pictures, its cover or not. */
  onPicturesChange: () => void;
  /** The play space. */
  children: ReactNode;
};

const isPicture = (file: File) => (ALLOWED_IMAGE_TYPES as readonly string[]).includes(file.type);

/** A drag from outside the page carrying files, rather than text or a link from within it. */
const carriesFiles = (event: DragEvent) => event.dataTransfer.types.includes("Files");

/**
 * The scene builder's play space as a drop target for a picture: one dragged
 * in from the computer and dropped anywhere on it is uploaded to the scene's
 * pictures, as the Pictures field uploads one (sa_createAttachment, the blob
 * store, sa_markAttachmentReady), then made the scene's cover
 * (sa_setAttachmentCover), which takes the cover off the picture that held
 * it; that one stays among the scene's pictures. Of several files dropped
 * at once, the first picture is the one taken.
 *
 * While a file is dragged over, the space says what a drop does; while the
 * picture uploads, a chip in the middle says so, letting the pointer
 * through, and another drop waits until it is done. An upload that fails
 * takes its row with it, as the field's does, and a picture uploaded but
 * refused as the cover stays among the scene's pictures, each saying so.
 * A complete scene takes nothing.
 */
export function SceneCoverDrop({
  idStoryScene,
  locked,
  onCover,
  onPicturesChange,
  children,
}: Props) {
  const { id: userId, isPngAllowed } = useUser();
  const [over, setOver] = useState(false);
  const [uploading, setUploading] = useState(false);
  // dragenter and dragleave fire for each element inside the space the
  // pointer crosses, so the space counts them to know when it was left.
  const depth = useRef(0);

  const takes = (event: DragEvent) => !locked && carriesFiles(event);

  async function makeCover(files: File[]) {
    const dropped = files.find(isPicture);
    if (!dropped) {
      toaster.create({
        title: "Only PNG, JPEG, WebP or GIF images can be the cover.",
        type: "error",
      });
      return;
    }
    // A picture that is converted before it uploads may be dropped larger
    // than one that is stored as it is, so each type has its own limit.
    const pictureRule = attachmentPictureRule(isPngAllowed);
    if (isPickedTooLarge(dropped, pictureRule)) {
      toaster.create({
        title: `That image is larger than the ${pickedLimit(dropped, pictureRule)} limit.`,
        type: "error",
      });
      return;
    }

    setUploading(true);
    try {
      // A picture is converted first, where its type and size call for
      // that, so the row carries the name, type and size of the file that
      // is stored.
      let file: File;
      try {
        file = await pictureForUpload(dropped, pictureRule);
      } catch (problem) {
        toaster.create({ title: pictureProblem(problem, pictureRule), type: "error" });
        return;
      }

      let idAttachment: number;
      try {
        ({ idAttachment } = await sa_createAttachment({
          kind: "STORY_SCENE",
          idExternal: idStoryScene,
          fileName: file.name,
          contentType: file.type,
          byteSize: file.size,
        }));
      } catch {
        toaster.create({ title: `${file.name} could not be added.`, type: "error" });
        return;
      }

      let url: string;
      try {
        ({ url } = await upload(`${uploadPrefix(userId)}${file.name}`, file, {
          access: "public",
          handleUploadUrl: "/api/blob/upload",
        }));
        await sa_markAttachmentReady(idAttachment, url);
      } catch {
        // The row holds no picture, so it goes rather than staying behind
        // as one stuck uploading; a refused delete leaves it to the sweep.
        await sa_deleteAttachment(idAttachment).catch(() => {});
        toaster.create({ title: `${file.name} could not be uploaded.`, type: "error" });
        return;
      }

      try {
        await sa_setAttachmentCover("STORY_SCENE", idStoryScene, idAttachment, true);
      } catch {
        toaster.create({
          title: `${file.name} was added to the scene's pictures but could not be made its cover.`,
          type: "error",
        });
        onPicturesChange();
        return;
      }
      onCover(url);
      onPicturesChange();
    } finally {
      setUploading(false);
    }
  }

  return (
    <Flex
      direction="column"
      flex="1"
      minH="0"
      position="relative"
      onDragEnter={(event) => {
        if (!takes(event)) return;
        event.preventDefault();
        depth.current += 1;
        setOver(true);
      }}
      onDragOver={(event) => {
        if (!takes(event)) return;
        // Without it the browser opens the file in place of the page.
        event.preventDefault();
        event.dataTransfer.dropEffect = uploading ? "none" : "copy";
      }}
      onDragLeave={(event) => {
        if (!takes(event)) return;
        depth.current = Math.max(0, depth.current - 1);
        if (depth.current === 0) setOver(false);
      }}
      onDrop={(event) => {
        if (!takes(event)) return;
        event.preventDefault();
        depth.current = 0;
        setOver(false);
        if (!uploading) void makeCover(Array.from(event.dataTransfer.files));
      }}
    >
      {children}
      {(over || uploading) && (
        <Flex
          position="absolute"
          inset="2"
          zIndex="docked"
          align="center"
          justify="center"
          pointerEvents="none"
          rounded="lg"
          {...(over && !uploading
            ? { borderWidth: "2px", borderStyle: "dashed", borderColor: "fg", bg: "blackAlpha.400" }
            : {})}
          data-testid="scene-cover-drop"
        >
          <Flex align="center" gap="2" rounded="2xl" css={glass} px="4" py="2">
            {uploading && <Spinner size="sm" />}
            <Text fontWeight="semibold">
              {uploading ? "Uploading the cover…" : "Drop the picture to make it the cover"}
            </Text>
          </Flex>
        </Flex>
      )}
    </Flex>
  );
}
