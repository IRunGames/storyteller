"use client";

import { useEffect, useId, useState } from "react";
import {
  Badge,
  Box,
  Button,
  Clipboard,
  Float,
  IconButton,
  Input,
  InputGroup,
  Popover,
  Portal,
  Separator,
  Spinner,
  Stack,
  Text,
} from "@chakra-ui/react";
import { Link2 } from "lucide-react";
import { IconButtonWithTooltip } from "@/components/buttons/icon-button-with-tooltip";
import { FormError } from "@/components/forms/form-error";
import { sa_getJoinCount, sa_getOrCreateJoinLink, type JoinLink } from "./actions";
import { LinkPlayers } from "./link-players";

/**
 * The storyteller's way to hand out the story's join link: a button that
 * opens the link, ready to copy, and how many of the seats it may give out
 * are taken. Anyone who follows it sits at the story, as a guest if they
 * have no account (/join/[code]). It comes in two looks (`variant`): an
 * icon in their table's header, beside the session's notes, with the chip
 * below; and Invite by Link on the story's page, an outlined button among
 * Invite by Email and Invite Users, as those two are, with no chip, so the
 * page reads no count until the popover opens. There `onPlayerRemoved`
 * hands whoever the popover takes out to the Players list beside it.
 *
 * The link is fetched each time the popover opens rather than with the
 * page: the code is made the first time it is asked for (sa_getOrCreateJoinLink),
 * so a storyteller who never opens this never has one, and the count is
 * fresh. The link is built on this page's origin, so it points at wherever
 * the table is being run.
 *
 * Once anyone has joined by the link, a chip on the button says how many of
 * how many, read when the table loads and again whenever the table's head
 * count moves (`atTable`, from the chat topic), which it does as people sit
 * down and leave. At the bottom of the popover, on demand, is who joined
 * and a way to take them out (LinkPlayers).
 *
 * Tooltip and popover share one trigger id, for the reason
 * NavFeedbackPopover gives. The button is sized as the notes button beside
 * it is, so the two read as one pair after the session.
 */
type Props = {
  idStory: number;
  /** Who is at the table, as the chat counts them; a change recounts the chip. */
  atTable?: number;
  /** "icon" for the table's header, with the chip; "button" for the story's page. */
  variant?: "icon" | "button";
  /** Someone the popover took out of the story, for a list of its players to drop. */
  onPlayerRemoved?: (idUser: string) => void;
};

export function JoinLinkButton({ idStory, atTable = 0, variant = "icon", onPlayerRemoved }: Props) {
  const triggerId = useId();
  const [link, setLink] = useState<JoinLink | null | "loading">(null);
  const [failed, setFailed] = useState(false);
  const [joined, setJoined] = useState<Pick<JoinLink, "joined" | "cap"> | null>(null);

  async function recount() {
    try {
      setJoined(await sa_getJoinCount(idStory));
    } catch {
      // The chip stays as it was; the next change at the table tries again.
    }
  }

  // atTable is only a signal that the count may have moved. The button has
  // no chip, so it reads nothing until it opens.
  useEffect(() => {
    if (variant === "button") return;
    let cancelled = false;
    sa_getJoinCount(idStory)
      .then((next) => {
        if (!cancelled) setJoined(next);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [idStory, atTable, variant]);

  async function load() {
    setLink("loading");
    setFailed(false);
    try {
      const next = await sa_getOrCreateJoinLink(idStory);
      setLink(next);
      if (next) setJoined({ joined: next.joined, cap: next.cap });
    } catch {
      setLink(null);
      setFailed(true);
    }
  }

  const url = link && link !== "loading" ? `${window.location.origin}/join/${link.code}` : "";
  const name =
    joined && joined.joined > 0
      ? `Join link, ${joined.joined} of ${joined.cap} joined`
      : "Join link";
  const chip = joined && joined.joined > 0 && (
    <Badge variant="solid" rounded="full" size="xs">
      {joined.joined}/{joined.cap}
    </Badge>
  );

  return (
    <Popover.Root
      positioning={{ placement: "bottom" }}
      ids={{ trigger: triggerId }}
      onOpenChange={(details) => {
        if (details.open) void load();
      }}
    >
      {variant === "button" ? (
        <Popover.Trigger asChild>
          <Button variant="outline" size="sm">
            <Link2 size={16} />
            Invite by Link
          </Button>
        </Popover.Trigger>
      ) : (
        <IconButtonWithTooltip
          label={name}
          tooltip="Join link"
          popoverTrigger={triggerId}
          portalled={false}
        >
          <Link2 />
          {chip && (
            <Float placement="top-end" offset="1">
              <Box aria-hidden="true">{chip}</Box>
            </Float>
          )}
        </IconButtonWithTooltip>
      )}
      <Portal>
        <Popover.Positioner>
          <Popover.Content w="sm">
            <Popover.Arrow />
            <Popover.Header fontWeight="semibold">
              <Popover.Title>Invite by link</Popover.Title>
            </Popover.Header>
            <Popover.Body>
              {link === "loading" ? (
                <Spinner size="sm" aria-label="Getting the link" />
              ) : failed || link === null ? (
                <FormError message="The link could not be made. Try again." />
              ) : (
                <Stack gap="3">
                  <Text textStyle="sm" color="fg.muted">
                    Anyone with this link can join the table, without an account if they have none.{" "}
                    {joined?.joined ?? link.joined} of {link.cap} have joined this way.
                  </Text>
                  <Clipboard.Root value={url}>
                    <InputGroup
                      endElement={
                        <Clipboard.Trigger asChild>
                          <IconButton aria-label="Copy the link" variant="ghost" size="xs" me="-2">
                            <Clipboard.Indicator />
                          </IconButton>
                        </Clipboard.Trigger>
                      }
                    >
                      <Clipboard.Input asChild>
                        <Input readOnly aria-label="Join link" />
                      </Clipboard.Input>
                    </InputGroup>
                  </Clipboard.Root>
                  <Separator />
                  <LinkPlayers
                    idStory={idStory}
                    onRemoved={(removed) => {
                      void recount();
                      if (removed) onPlayerRemoved?.(removed);
                    }}
                  />
                </Stack>
              )}
            </Popover.Body>
          </Popover.Content>
        </Popover.Positioner>
      </Portal>
    </Popover.Root>
  );
}
