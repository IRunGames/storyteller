"use client";

import { useId, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Button, Checkbox, Field, Heading, HStack, Input, Stack, Text } from "@chakra-ui/react";
import { changePassword, requestPasswordReset } from "@/lib/auth-client";
import { changePasswordSchema, type ChangePasswordValues } from "@/lib/auth-schemas";
import { FormError } from "@/components/forms/form-error";
import { toaster } from "@/components/ui/toaster";

type Props = {
  email: string;
  hasPassword: boolean;
};

const EMPTY: ChangePasswordValues = {
  currentPassword: "",
  newPassword: "",
  revokeOtherSessions: true,
};

/**
 * The Password section of the profile's Sign-in tab. With a password, a form
 * to change it, which asks for the current one, as Better Auth's
 * changePassword does, and signs out the account's other devices unless the
 * box is cleared; under it, for a password forgotten while still signed in,
 * the same reset link /forgot-password mails. An account made with Google has
 * no password and no form, only the link, which sets a first one.
 */
export function ProfilePasswordSection({ email, hasPassword }: Props) {
  const headingId = useId();
  const [linkError, setLinkError] = useState<string | null>(null);
  const [isSending, setSending] = useState(false);
  const [isSent, setSent] = useState(false);
  const {
    register,
    control,
    handleSubmit,
    setError,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<ChangePasswordValues>({
    resolver: zodResolver(changePasswordSchema),
    defaultValues: EMPTY,
  });

  async function change(values: ChangePasswordValues) {
    try {
      const result = await changePassword(values);
      if (result.error) {
        // A wrong current password, mostly: Better Auth's "Invalid password".
        setError("root", {
          message: result.error.message ?? "The password could not be changed. Try again.",
        });
        return;
      }
    } catch {
      setError("root", { message: "The password could not be changed. Try again." });
      return;
    }
    reset(EMPTY);
    toaster.create({ title: "Your password is changed.", type: "success" });
  }

  async function mailLink() {
    setSending(true);
    setLinkError(null);
    try {
      // From here the visitor is signed in, so the link's page sends them on
      // to sign in and then Home: there is nowhere else to carry them back to.
      const result = await requestPasswordReset({ email, redirectTo: "/reset-password" });
      if (result.error) {
        setLinkError(result.error.message ?? "The link could not be sent. Try again.");
        return;
      }
      setSent(true);
    } catch {
      setLinkError("The link could not be sent. Try again.");
    } finally {
      setSending(false);
    }
  }

  const link = isSent ? (
    <Text role="status" color="fg.muted">
      A link is on its way to {email}. It works for an hour.
    </Text>
  ) : (
    <HStack gap="2" wrap="wrap">
      <Text color="fg.muted">{hasPassword ? "Forgot it?" : "This account has no password."}</Text>
      <Button variant="outline" size="sm" loading={isSending} onClick={mailLink}>
        {hasPassword ? "Mail me a link to reset it" : "Mail me a link to set one"}
      </Button>
    </HStack>
  );

  return (
    <Stack as="section" aria-labelledby={headingId} gap="3">
      <Heading id={headingId} size="md">
        Password
      </Heading>

      {hasPassword && (
        <form onSubmit={handleSubmit(change)} noValidate>
          <Stack gap="3" maxW="sm">
            <FormError message={errors.root?.message} size="sm" />
            <Field.Root required invalid={!!errors.currentPassword}>
              <Field.Label>Current password</Field.Label>
              <Input
                type="password"
                autoComplete="current-password"
                {...register("currentPassword")}
              />
              <Field.ErrorText>{errors.currentPassword?.message}</Field.ErrorText>
            </Field.Root>
            <Field.Root required invalid={!!errors.newPassword}>
              <Field.Label>New password</Field.Label>
              <Input type="password" autoComplete="new-password" {...register("newPassword")} />
              <Field.ErrorText>{errors.newPassword?.message}</Field.ErrorText>
            </Field.Root>
            {/* Through Controller, not register(): Chakra's hidden input posts
                "on", which the schema's boolean would refuse. */}
            <Controller
              control={control}
              name="revokeOtherSessions"
              render={({ field }) => (
                <Checkbox.Root
                  name={field.name}
                  checked={field.value}
                  onCheckedChange={(details) => field.onChange(details.checked === true)}
                >
                  <Checkbox.HiddenInput onBlur={field.onBlur} ref={field.ref} />
                  <Checkbox.Control />
                  <Checkbox.Label>Sign out my other devices</Checkbox.Label>
                </Checkbox.Root>
              )}
            />
            <HStack>
              <Button type="submit" size="sm" loading={isSubmitting}>
                Change password
              </Button>
            </HStack>
          </Stack>
        </form>
      )}

      <FormError message={linkError} size="sm" />
      {link}
    </Stack>
  );
}
