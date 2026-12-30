"use client";

import NextLink from "next/link";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  Button,
  Center,
  Field,
  HStack,
  Heading,
  Input,
  Link,
  Separator,
  Stack,
  Text,
} from "@chakra-ui/react";
import { signIn } from "@/lib/auth-client";
import { signInSchema, type SignInValues } from "@/lib/auth-schemas";
import { withRedirect } from "@/lib/safe-redirect";
import { AboutStorytellerLink } from "@/components/about/about-storyteller-link";
import { GoogleButton } from "@/components/auth/google-button";
import { FormError } from "@/components/forms/form-error";

export function LoginForm({
  redirectTo,
  authError = null,
}: {
  redirectTo: string;
  /** Why Better Auth sent the visitor back here, in words (authErrorMessage), or null. */
  authError?: string | null;
}) {
  const router = useRouter();
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting, isSubmitSuccessful },
  } = useForm<SignInValues>({
    resolver: zodResolver(signInSchema),
    defaultValues: { email: "", password: "" },
  });

  async function onSubmit(values: SignInValues) {
    const result = await signIn.email(values);

    if (result.error) {
      // Better Auth deliberately returns the same message for an unknown email
      // and a wrong password, so this does not leak which accounts exist.
      // A "root" error belongs to no field; the next submit clears it.
      setError("root", {
        message: result.error.message ?? "Could not sign you in. Please try again.",
      });
      return;
    }

    // Signing in part-way through an AI app's request to connect (the
    // address still carries the request Better Auth signed, and the auth
    // client sends it along with the credentials): Better Auth answers with
    // where the request goes next, and its client is already taking the
    // browser there. That is the consent page, or the app's own address
    // when this account allowed the app before. Pushing redirectTo as well
    // would race it, so this page stays as it is until the browser leaves.
    // See docs/mcp.md.
    if (result.data.redirect && result.data.url) return;

    router.push(redirectTo);
    // Server Components cached the signed-out state; refresh re-runs the
    // layout session check with the new cookie in place.
    router.refresh();
  }

  return (
    <Stack gap="6">
      <Stack gap="1">
        <Heading size="2xl">Welcome back</Heading>
        <Text color="fg.muted">Sign in to continue your story.</Text>
      </Stack>

      {/* The form's own refusal replaces the one the page arrived with. */}
      <FormError message={errors.root?.message ?? authError} />

      <form onSubmit={handleSubmit(onSubmit)} noValidate>
        <Stack gap="4">
          <Field.Root required invalid={!!errors.email}>
            <Field.Label>Email</Field.Label>
            <Input type="email" autoComplete="email" {...register("email")} />
            <Field.ErrorText>{errors.email?.message}</Field.ErrorText>
          </Field.Root>

          <Field.Root required invalid={!!errors.password}>
            <Field.Label>Password</Field.Label>
            <Input type="password" autoComplete="current-password" {...register("password")} />
            <Field.ErrorText>{errors.password?.message}</Field.ErrorText>
          </Field.Root>

          <Text textStyle="sm" textAlign="end">
            <Link asChild>
              <NextLink href={withRedirect("/forgot-password", redirectTo)}>
                Forgot password?
              </NextLink>
            </Link>
          </Text>

          {/* Stays loading after success: the browser is navigating away. */}
          <Button type="submit" loading={isSubmitting || isSubmitSuccessful} w="full">
            Sign in
          </Button>
        </Stack>
      </form>

      <HStack gap="3">
        <Separator flex="1" />
        <Text textStyle="xs" color="fg.muted" whiteSpace="nowrap">
          OR
        </Text>
        <Separator flex="1" />
      </HStack>

      <GoogleButton
        callbackURL={redirectTo}
        errorCallbackURL={withRedirect("/login", redirectTo)}
      />

      <Text textStyle="sm" color="fg.muted" textAlign="center">
        Don&apos;t have an account?{" "}
        <Link asChild>
          <NextLink href={withRedirect("/signup", redirectTo)}>Sign up</NextLink>
        </Link>
      </Text>

      <Center>
        <AboutStorytellerLink />
      </Center>
    </Stack>
  );
}
