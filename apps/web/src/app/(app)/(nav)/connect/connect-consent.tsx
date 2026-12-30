"use client";

import { useState } from "react";
import { Button, HStack, Heading, List, Stack, Text } from "@chakra-ui/react";
import { FormError } from "@/components/forms/form-error";
import { authClient } from "@/lib/auth-client";
import type { ConnectView } from "./actions";

/**
 * An AI app's request to connect, and the person's answer to it. Allow and
 * Deny both post to Better Auth, which reads the request off this page's
 * address (the auth client sends it along, lib/auth-client.ts) and answers
 * with the app's own address to go back to, carrying a code for a yes or
 * the refusal for a no.
 *
 * An account that may not connect an app (`view.refusal`) is told why and
 * given only Deny. Hiding Allow is what is drawn; the yes is refused where
 * it is posted (lib/auth.ts).
 */
export function ConnectConsent({ view }: { view: ConnectView }) {
  const [answering, setAnswering] = useState<"allow" | "deny" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function answer(accept: boolean) {
    setAnswering(accept ? "allow" : "deny");
    setError(null);
    const result = await authClient.oauth2.consent({ accept });
    if (result.error || !result.data?.url) {
      setError(
        result.error?.message ??
          "Could not send your answer. Go back to the app and connect again.",
      );
      setAnswering(null);
      return;
    }
    // The app's own address, on another site or on this machine, so it is
    // a full navigation and not the router's. The button stays loading:
    // the browser is leaving.
    window.location.assign(result.data.url);
  }

  return (
    <Stack gap="6">
      <Stack gap="1">
        <Heading size="2xl">Connect {view.app.name}?</Heading>
        {/* The name is the app's own word for itself; where it is served
            from is the part it cannot choose. */}
        {view.app.address && (
          <Text color="fg.muted">
            This app is served from <strong>{view.app.address}</strong>.
          </Text>
        )}
      </Stack>

      <Stack gap="2">
        <Text>It is asking to:</Text>
        <List.Root ps="5" gap="1">
          {view.scopes.map((line) => (
            <List.Item key={line.scope}>{line.text}</List.Item>
          ))}
        </List.Root>
        <Text textStyle="sm" color="fg.muted">
          It never runs a session for you. What it writes to a scene being played, or to an element
          in it, shows on your players&apos; screens at once. You can disconnect it at any time from
          Connected apps in your profile.
        </Text>
      </Stack>

      <FormError message={error ?? view.refusal} />

      <HStack gap="3">
        {!view.refusal && (
          <Button
            onClick={() => answer(true)}
            loading={answering === "allow"}
            disabled={answering !== null}
          >
            Allow
          </Button>
        )}
        <Button
          variant="outline"
          onClick={() => answer(false)}
          loading={answering === "deny"}
          disabled={answering !== null}
        >
          Deny
        </Button>
      </HStack>
    </Stack>
  );
}
