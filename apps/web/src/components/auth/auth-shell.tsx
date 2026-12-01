import type { ReactNode } from "react";
import NextLink from "next/link";
import { Box, Flex, HStack, Stack, Text } from "@chakra-ui/react";
import { LogoMark } from "@/components/nav/brand-mark";
import { ColorModeButton } from "@/components/ui/color-mode";
import { pickWelcomeBackground } from "@/lib/welcome";

// The swatch's outline: straight along the screen's edge, torn down the
// right, and uneven along the top and bottom, as a strip of black paper torn
// from a sheet would be.
const RAGGED_EDGE = `polygon(
  0 3%, 9% 0, 17% 7%, 28% 2%, 39% 9%, 50% 1%, 61% 7%, 72% 0, 81% 8%, 90% 2%, 94% 0,
  97% 12%, 93% 24%, 99% 37%, 95% 49%, 100% 61%, 94% 73%, 98% 86%, 95% 100%,
  86% 93%, 77% 100%, 66% 92%, 55% 99%, 44% 91%, 33% 98%, 22% 92%, 11% 100%, 0 95%
)`;

/**
 * How a page about getting into the app looks: the login and sign-up forms
 * ((auth)/layout.tsx), the request for a password reset beside them, and the
 * page a reset link opens ((public)/reset-password), which is outside (auth)
 * because a reset link must open for someone still signed in on the device
 * they read their mail on, and (auth) sends anyone signed in to /home. One
 * component, so the pages look alike wherever they sit. A server component,
 * rendered on each request by its pages (they read the session or the
 * address), so the picture is picked per visit.
 */
export function AuthShell({ children }: { children: ReactNode }) {
  // The landing page's picture, panel and colour-mode button, so /login and
  // /signup look like the page that sent the visitor here, with the logo and
  // the app's name in the upper left, back to the landing page; the page is
  // a column, the name at its head and the form at its foot, so the two
  // never overlap however tall the form grows. Reading the
  // session already renders this layout on each request, so the pick is made
  // per visit without the landing page's force-dynamic. Being the layout's,
  // it also stays put when the visitor follows the link between the two forms.
  return (
    <Flex
      position="relative"
      direction="column"
      gap="6"
      minH="100vh"
      p={{ base: "4", md: "10" }}
      justify="space-between"
      align="start"
      bg="bg.subtle"
    >
      <Box
        aria-hidden
        position="fixed"
        inset="0"
        bgSize="cover"
        bgPos="center"
        style={{ backgroundImage: `url("${pickWelcomeBackground()}")` }}
      />
      {/* On a ragged black swatch, 60% opaque, that comes in from the
          screen's left edge, past the page's padding, the name in white so it
          reads over any picture. The torn right edge is a clip, so a focus ring would be cut
          off with it: focus underlines the name instead. */}
      <HStack
        asChild
        position="relative"
        gap="3"
        ms={{ base: "-4", md: "-10" }}
        ps={{ base: "4", md: "10" }}
        pe="12"
        py="3"
        bg="black/60"
        color="white"
        textDecoration="none"
        style={{ clipPath: RAGGED_EDGE }}
        _focusVisible={{
          outline: "none",
          "& > span": { textDecoration: "underline", textUnderlineOffset: "4px" },
        }}
      >
        <NextLink href="/">
          <LogoMark size="9" />
          <Text as="span" fontSize="2xl" fontWeight="bold" letterSpacing="-0.01em">
            Storyteller
          </Text>
        </NextLink>
      </HStack>
      {/* A step more solid than the landing page's panel: a form's labels,
          inputs and hints are smaller than its heading and blurb, and a busy
          picture showing through made them hard to read. */}
      <Box
        position="relative"
        maxW="lg"
        w="full"
        p={{ base: "6", md: "10" }}
        rounded="xl"
        bg={{ base: "white/85", _dark: "blackAlpha.800" }}
        backdropFilter="blur(6px)"
      >
        <Stack gap="6">
          {children}
          <ColorModeButton alignSelf="start" />
        </Stack>
      </Box>
    </Flex>
  );
}
