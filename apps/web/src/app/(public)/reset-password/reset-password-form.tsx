"use client";

import NextLink from "next/link";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Button, Field, Heading, Input, Link, Stack, Text } from "@chakra-ui/react";
import { resetPassword } from "@/lib/auth-client";
import { resetPasswordSchema, type ResetPasswordValues } from "@/lib/auth-schemas";
import { withRedirect } from "@/lib/safe-redirect";
import { FormError } from "@/components/forms/form-error";
import { toaster } from "@/components/ui/toaster";

const LINK_SPENT = "This link has been used, or it has run out. Ask for a new one.";

/**
 * Sets a new password with the token a reset link brought. Better Auth signs
 * the account out everywhere when it does (revokeSessionsOnPasswordReset in
 * lib/auth.ts), so the form goes on to /login, carrying `redirectTo`, with a
 * toast saying the password is set. With no token (a link Better Auth found
 * used or run out) it says so and offers a new link instead of a form.
 */
export function ResetPasswordForm({
  token,
  redirectTo,
}: {
  token: string | null;
  redirectTo: string;
}) {
  const router = useRouter();
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting, isSubmitSuccessful },
  } = useForm<ResetPasswordValues>({
    resolver: zodResolver(resetPasswordSchema),
    defaultValues: { password: "" },
  });

  const askAgain = (
    <Text textStyle="sm" color="fg.muted" textAlign="center">
      <Link asChild>
        <NextLink href={withRedirect("/forgot-password", redirectTo)}>Ask for a new link</NextLink>
      </Link>
    </Text>
  );

  if (token === null) {
    return (
      <Stack gap="6">
        <Stack gap="1">
          <Heading size="2xl">This link does not work</Heading>
          <Text color="fg.muted">{LINK_SPENT}</Text>
        </Stack>
        {askAgain}
      </Stack>
    );
  }

  async function onSubmit(values: ResetPasswordValues) {
    try {
      const result = await resetPassword({ newPassword: values.password, token: token! });
      if (result.error) {
        setError("root", {
          message:
            result.error.code === "INVALID_TOKEN"
              ? LINK_SPENT
              : (result.error.message ?? "The password could not be set. Try again."),
        });
        return;
      }
    } catch {
      setError("root", { message: "The password could not be set. Try again." });
      return;
    }
    toaster.create({ title: "Your new password is set. Sign in with it.", type: "success" });
    router.push(withRedirect("/login", redirectTo));
    // Any session this browser had is gone with the reset; the refresh makes
    // the layouts see that rather than what they cached.
    router.refresh();
  }

  return (
    <Stack gap="6">
      <Stack gap="1">
        <Heading size="2xl">Choose a new password</Heading>
        <Text color="fg.muted">Setting it signs your account out everywhere.</Text>
      </Stack>

      <FormError message={errors.root?.message} />

      <form onSubmit={handleSubmit(onSubmit)} noValidate>
        <Stack gap="4">
          <Field.Root required invalid={!!errors.password}>
            <Field.Label>New password</Field.Label>
            <Input type="password" autoComplete="new-password" {...register("password")} />
            <Field.ErrorText>{errors.password?.message}</Field.ErrorText>
          </Field.Root>
          {/* Stays loading after success: the browser is navigating away. */}
          <Button type="submit" loading={isSubmitting || isSubmitSuccessful} w="full">
            Set password
          </Button>
        </Stack>
      </form>

      {askAgain}
    </Stack>
  );
}
