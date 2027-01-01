"use client";

import { useId, useState } from "react";
import {
  Button,
  Field,
  FileUpload,
  HStack,
  Input,
  Popover,
  Separator,
  Spinner,
  Stack,
  Text,
  useFileUpload,
} from "@chakra-ui/react";
import { upload } from "@vercel/blob/client";
import { Image as ImageIcon, Pencil } from "lucide-react";
import { useUser } from "@/components/auth/user-provider";
import { useUserPreferences } from "@/components/preferences/user-preferences-provider";
import {
  ALLOWED_IMAGE_TYPES,
  AVATAR_PICTURE_RULE,
  avatarPrefix,
  isPickedTooLarge,
  maxPickedBytesOfAny,
  pickedLimit,
} from "@/lib/image-uploads";
import { pictureForUpload, pictureProblem } from "@/lib/picture-conversion";
import { PROFILE_PREFERENCE_KEYS } from "@/lib/preference-keys";
import { avatarUrlSchema } from "@/lib/profile-schemas";
import { IconButtonWithTooltip } from "@/components/buttons/icon-button-with-tooltip";
import { FormError } from "@/components/forms/form-error";
import { loadsAsImage } from "./load-image";

function tooLargeMessage(file: File): string {
  return `That picture is larger than ${pickedLimit(file, AVATAR_PICTURE_RULE)}.`;
}

function rejectionMessage(rejection: { file: File; errors: string[] } | undefined): string {
  const errors = rejection?.errors ?? [];
  if (errors.includes("FILE_INVALID_TYPE")) return "Pick a PNG, JPEG, WebP or GIF image.";
  if (rejection && errors.includes("FILE_TOO_LARGE")) return tooLargeMessage(rejection.file);
  return "That file could not be used.";
}

/**
 * The pencil on the profile picture and the popover it opens: upload a
 * picture, link one from elsewhere, or remove the one set so the avatar goes
 * back to the sign-in picture or the initials. Whichever it is, the address
 * is saved under the profile.avatarUrl preference; an upload goes to Vercel
 * Blob first, under the user's avatar folder, where the upload route holds it
 * to 2 MB. A PNG of up to 5 MB and a JPEG of up to a fifth over 2 MB may be
 * picked, since each is converted to WebP first (AVATAR_PICTURE_RULE), and
 * one that is still over 2 MB afterwards is refused here.
 */
export function ProfileAvatarPopover() {
  const user = useUser();
  const preferences = useUserPreferences();
  const stored = preferences.get(PROFILE_PREFERENCE_KEYS.avatarUrl);
  const hasPicture = typeof stored === "string" && stored !== "";

  const [open, setOpen] = useState(false);
  const [link, setLink] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"upload" | "link" | null>(null);
  const triggerId = useId();

  function close() {
    setOpen(false);
    setLink("");
    setError(null);
  }

  async function save(url: string | null): Promise<boolean> {
    const result = await preferences.set(PROFILE_PREFERENCE_KEYS.avatarUrl, url);
    if (result.ok) return true;
    setError("Your picture could not be saved. Try again.");
    return false;
  }

  async function uploadFile(picked: File) {
    setBusy("upload");
    setError(null);
    try {
      // A PNG is always converted first, and a JPEG near or over 2 MB.
      let file: File;
      try {
        file = await pictureForUpload(picked, AVATAR_PICTURE_RULE);
      } catch (problem) {
        setError(pictureProblem(problem, AVATAR_PICTURE_RULE));
        return;
      }
      const blob = await upload(`${avatarPrefix(user.id)}${file.name}`, file, {
        access: "public",
        handleUploadUrl: "/api/blob/upload",
      });
      if (await save(blob.url)) close();
    } catch {
      setError("The picture could not be uploaded. Try again.");
    } finally {
      setBusy(null);
    }
  }

  const fileUpload = useFileUpload({
    accept: [...ALLOWED_IMAGE_TYPES],
    // One limit is all the machine takes, so it is given the largest any
    // type may be picked at, and each type is held to its own in validate.
    maxFileSize: maxPickedBytesOfAny(AVATAR_PICTURE_RULE),
    validate: (file) => (isPickedTooLarge(file, AVATAR_PICTURE_RULE) ? ["FILE_TOO_LARGE"] : null),
    maxFiles: 1,
    disabled: busy === "upload",
    onFileAccept: (details) => {
      const [file] = details.files;
      if (file) void uploadFile(file);
      // Cleared at once so picking the same file again still fires.
      fileUpload.clearFiles();
    },
    onFileReject: (details) => setError(rejectionMessage(details.files[0])),
  });

  async function applyLink() {
    const parsed = avatarUrlSchema.safeParse(link);
    if (!parsed.success) {
      setError(parsed.error.issues[0].message);
      return;
    }
    setBusy("link");
    setError(null);
    try {
      if (!(await loadsAsImage(parsed.data))) {
        setError("That link does not open as a picture.");
        return;
      }
      if (await save(parsed.data)) close();
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    if (await save(null)) close();
  }

  return (
    <Popover.Root
      open={open}
      onOpenChange={(details) => (details.open ? setOpen(true) : close())}
      positioning={{ placement: "bottom-start" }}
      ids={{ trigger: triggerId }}
    >
      <IconButtonWithTooltip
        label="Change profile picture"
        variant="subtle"
        popoverTrigger={triggerId}
      >
        <Pencil />
      </IconButtonWithTooltip>
      {/* Not portalled, unlike the standards' other floating layers: it
          opens inside the profile dialog, which hides everything outside
          itself from assistive technology and traps focus within, so a
          portalled popover could be neither read nor typed into. */}
      <Popover.Positioner>
        <Popover.Content w="xs">
          <Popover.Arrow />
          <Popover.Header fontWeight="semibold">
            <Popover.Title>Profile picture</Popover.Title>
          </Popover.Header>
          <Popover.Body pt="0">
            <Stack gap="4">
              <FormError message={error} size="sm" />

              <FileUpload.RootProvider value={fileUpload}>
                <FileUpload.HiddenInput />
                {/* The drop zone the other image fields use
                    (attachment-list-field.tsx), shorter to suit the popover. */}
                <FileUpload.Dropzone w="full" minH="10rem">
                  {busy === "upload" ? <Spinner size="lg" /> : <ImageIcon size={32} />}
                  <FileUpload.DropzoneContent>
                    <Text>
                      {busy === "upload" ? "Uploading…" : "Drag a picture here or click to browse"}
                    </Text>
                  </FileUpload.DropzoneContent>
                </FileUpload.Dropzone>
              </FileUpload.RootProvider>

              <Separator />

              <form
                noValidate
                onSubmit={(event) => {
                  event.preventDefault();
                  void applyLink();
                }}
              >
                <Field.Root>
                  <Field.Label>Or link one</Field.Label>
                  <HStack gap="2" w="full">
                    <Input
                      size="sm"
                      type="url"
                      placeholder="https://"
                      value={link}
                      onChange={(event) => setLink(event.target.value)}
                    />
                    <Button type="submit" size="sm" loading={busy === "link"}>
                      Use link
                    </Button>
                  </HStack>
                  <Field.HelperText>
                    PNG, JPEG, WebP or GIF, up to 2 MB. A PNG of up to 5 MB is stored as WebP.
                  </Field.HelperText>
                </Field.Root>
              </form>

              {hasPicture && (
                <Button variant="ghost" size="sm" colorPalette="red" onClick={() => void remove()}>
                  Remove picture
                </Button>
              )}
            </Stack>
          </Popover.Body>
        </Popover.Content>
      </Popover.Positioner>
    </Popover.Root>
  );
}
