"use client";

import { useEffect, useState } from "react";
import { HStack, List, Skeleton, Stack, Text } from "@chakra-ui/react";
import { Unplug } from "lucide-react";
import { DeleteButton } from "@/components/confirm/delete-button";
import { sa_disconnectApp, sa_listConnectedApps, type ConnectedApp } from "./actions";

const shortDate = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

/**
 * The Connected apps tab: the AI apps this account let connect through the
 * MCP server (docs/mcp.md), each with where it is served from, what it was
 * allowed and when, and a Disconnect that asks first (DeleteButton) and then
 * cuts the app off at once. Loaded when the tab is first shown, like the
 * stories tabs. Connecting is not done here: it starts in the AI app, which
 * sends the person to the /connect page.
 */
export function ProfileConnectedAppsTab() {
  const [apps, setApps] = useState<ConnectedApp[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let current = true;
    sa_listConnectedApps()
      .then((rows) => {
        if (current) setApps(rows);
      })
      .catch(() => {
        if (current) setFailed(true);
      });
    return () => {
      current = false;
    };
  }, []);

  if (failed) {
    return (
      <Text role="alert" color="fg.error">
        Your connected apps could not be loaded. Close the profile and open it again.
      </Text>
    );
  }

  if (apps === null) return <Skeleton h="24" rounded="xl" />;

  if (apps.length === 0) {
    return (
      <Text color="fg.muted">
        No AI app is connected to your account. To connect one, add Storyteller to it as an MCP
        server; it will then ask you here, in Storyteller, to allow it.
      </Text>
    );
  }

  return (
    <Stack as="ul" gap="4" listStyleType="none">
      {apps.map((app) => (
        <Stack as="li" key={app.idConsent} gap="1" borderWidth="1px" rounded="xl" p="4">
          <HStack justify="space-between" gap="3" align="start">
            <Stack gap="0">
              <Text fontWeight="semibold">{app.name}</Text>
              <Text textStyle="sm" color="fg.muted">
                {[
                  app.address && `Served from ${app.address}`,
                  app.connectedAt && `connected ${shortDate.format(app.connectedAt)}`,
                  app.lastUsedAt ? `last used ${shortDate.format(app.lastUsedAt)}` : "not used yet",
                ]
                  .filter(Boolean)
                  .join(", ")}
              </Text>
            </Stack>
            {/* Inside the profile's modal dialog, which makes everything
                outside itself inert, so the question is drawn in place. */}
            <DeleteButton
              thing={app.name}
              label="Disconnect app"
              verb="Disconnect"
              icon={<Unplug />}
              portalled={false}
              onDelete={() => sa_disconnectApp(app.idConsent)}
              onDeleted={() =>
                setApps((list) => list?.filter((one) => one.idConsent !== app.idConsent) ?? null)
              }
              done={`${app.name} has been disconnected.`}
              failed={`${app.name} could not be disconnected. Try again.`}
            >
              {app.name} will stop being able to read or change your stories at once. Nothing it
              made is removed. To use it again you connect it again from the app.
            </DeleteButton>
          </HStack>
          <List.Root ps="5" gap="0.5" textStyle="sm">
            {app.scopes.map((line) => (
              <List.Item key={line.scope}>{line.text}</List.Item>
            ))}
          </List.Root>
        </Stack>
      ))}
    </Stack>
  );
}
