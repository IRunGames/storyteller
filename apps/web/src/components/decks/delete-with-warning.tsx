"use client";

import { useRef, useState, type ComponentProps } from "react";
import { Box } from "@chakra-ui/react";
import { DeleteButton } from "@/components/confirm/delete-button";

/**
 * The line the delete popover opens with when cards of a story's deck are
 * dealt; nothing when none are, as for a design, which is never dealt from.
 */
function outWarning(count: number, noun: "deck" | "card") {
  if (count <= 0) return undefined;
  const cards = count === 1 ? "card" : "cards";
  return `${count} ${cards} of this ${noun} ${count === 1 ? "is" : "are"} out in this story and will go back.`;
}

/**
 * A DeleteButton that asks how many copies are dealt out each time the
 * pointer or focus reaches it, keeping the last answer until the new one
 * comes, so its warning is current by the time it is pressed, without one
 * question per row or tile as a list draws. The deck editor's deck and card
 * deletes use it, and so do the deck tiles on a story's page.
 */
export function DeleteWithWarning({
  countOut,
  noun,
  ...button
}: Omit<ComponentProps<typeof DeleteButton>, "warning"> & {
  countOut: () => Promise<number>;
  noun: "deck" | "card";
}) {
  const [out, setOut] = useState(0);
  // Only the latest answer counts, should one arrive after a newer question.
  const latest = useRef(0);

  function ask() {
    const mine = ++latest.current;
    countOut()
      .then((count) => {
        if (mine === latest.current) setOut(count);
      })
      .catch(() => {});
  }

  return (
    <Box display="inline-flex" onPointerEnter={ask} onFocus={ask}>
      <DeleteButton {...button} warning={outWarning(out, noun)} />
    </Box>
  );
}
