import type { Metadata } from "next";
import { Container, Heading, Stack, Text } from "@chakra-ui/react";
import { sa_getConnectRequest } from "./actions";
import { ConnectConsent } from "./connect-consent";

export const metadata: Metadata = {
  title: "Connect an app · Storyteller",
};

// Where Better Auth sends someone when an AI app asks to connect to their
// account through the MCP server (consentPage in lib/auth.ts, docs/mcp.md):
// the page says which app is asking and for what, and Allow or Deny sends
// the answer back. The request rides on this page's own query string, signed
// by Better Auth; the action checks that signature before anything on it is
// shown. In the (nav) group, so a visitor who is not signed in is sent to
// log in first (Better Auth does that before it ever sends them here) and a
// guest is sent to sign up.
export default async function ConnectPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // The query string as it arrived. Next hands it over parsed, a repeated
  // name as a list, so it is put back together; the signature is over the
  // parameters whatever their order.
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(await searchParams)) {
    for (const one of Array.isArray(value) ? value : [value ?? ""]) query.append(name, one);
  }
  const view = await sa_getConnectRequest(query.toString());

  return (
    <Container maxW="lg" py="12">
      {view ? (
        <ConnectConsent view={view} />
      ) : (
        <Stack gap="2">
          <Heading size="2xl">This request is no longer valid</Heading>
          <Text color="fg.muted">
            A request to connect an app lasts a few minutes. Go back to the app and connect again.
          </Text>
        </Stack>
      )}
    </Container>
  );
}
