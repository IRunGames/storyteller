"use client";

import { useState } from "react";
import NextLink from "next/link";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Button, Field, Heading, Input, Link, Stack, Text } from "@chakra-ui/react";
import { requestPasswordReset } from "@/lib/auth-client";
import { forgotPasswordSchema, type ForgotPasswordValues } from "@/lib/auth-schemas";
import { withRedirect } from "@/lib/safe-redirect";
import { FormError } from "@/components/forms/form-error";

/**
 * Asks for the address to mail a password reset link to. Better Auth answers
 * the same whether or not the address has an account, and so does this form,
 * so nobody can use it to learn which addresses do. The link opens
 * /reset-password, carrying `redirectTo` on.
 */
export function ForgotPasswordForm({ redirectTo }: { redirectTo: string }) {
  const [sentTo, setSentTo] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<ForgotPasswordValues>({
    resolver: zodResolver(forgotPasswordSchema),
    defaultValues: { email: "" },
  });

  async function onSubmit(values: ForgotPasswordValues) {
    try {
      const result = await requestPasswordReset({
        email: values.email,
        // Where the mailed link lands, with a token Better Auth adds.
        redirectTo: withRedirect("/reset-password", redirectTo),
      });
      if (result.error) {
        // Too many asks in a row, mostly; Better Auth limits them.
        setError("root", {
          message: result.error.message ?? "The link could not be sent. Try again.",
        });
        return;
      }
      setSentTo(values.email);
    } catch {
      setError("root", { message: "The link could not be sent. Try again." });
    }
  }

  return (
    <Stack gap="6">
      <Stack gap="1">
        <Heading size="2xl">Forgot your password?</Heading>
        <Text color="fg.muted">We will mail you a link to choose a new one.</Text>
      </Stack>

      {sentTo ? (
        <Text role="status">
          If {sentTo} has an account, a link is on its way to it. The link works for an hour.
        </Text>
      ) : (
        <>
          <FormError message={errors.root?.message} />
          <form onSubmit={handleSubmit(onSubmit)} noValidate>
            <Stack gap="4">
              <Field.Root required invalid={!!errors.email}>
                <Field.Label>Email</Field.Label>
                <Input type="email" autoComplete="email" {...register("email")} />
                <Field.ErrorText>{errors.email?.message}</Field.ErrorText>
              </Field.Root>
              <Button type="submit" loading={isSubmitting} w="full">
                Mail me a link
              </Button>
            </Stack>
          </form>
        </>
      )}

      <Text textStyle="sm" color="fg.muted" textAlign="center">
        Remembered it?{" "}
        <Link asChild>
          <NextLink href={withRedirect("/login", redirectTo)}>Sign in</NextLink>
        </Link>
      </Text>
    </Stack>
  );
}
