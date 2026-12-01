"use client";

import NextLink from "next/link";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  Button,
  Field,
  HStack,
  Heading,
  Input,
  Link,
  Separator,
  Stack,
  Text,
} from "@chakra-ui/react";
import { signUp } from "@/lib/auth-client";
import { MIN_PASSWORD_LENGTH, signUpSchema, type SignUpValues } from "@/lib/auth-schemas";
import { withRedirect } from "@/lib/safe-redirect";
import { profileReturnURL } from "@/lib/profile-return";
import { GoogleButton } from "@/components/auth/google-button";
import { FormError } from "@/components/forms/form-error";

export function SignupForm({
  redirectTo,
  email = "",
  authError = null,
}: {
  redirectTo: string;
  email?: string;
  /** Why Better Auth sent the visitor back here, in words (authErrorMessage), or null. */
  authError?: string | null;
}) {
  const router = useRouter();
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting, isSubmitSuccessful },
  } = useForm<SignUpValues>({
    resolver: zodResolver(signUpSchema),
    defaultValues: { name: "", email, password: "" },
  });

  // `values` has already been through the schema, so name and email arrive
  // trimmed and nothing blank gets this far.
  async function onSubmit(values: SignUpValues) {
    // Better Auth mails a verification link on sign-up (emailVerification in
    // lib/auth.ts); opening it lands on Home with the profile open on its
    // Sign-in tab, which says the email is verified.
    const result = await signUp.email({
      ...values,
      callbackURL: profileReturnURL("/home", "verified"),
    });

    if (result.error) {
      // A "root" error belongs to no field; the next submit clears it.
      setError("root", {
        message: result.error.message ?? "Could not create your account. Please try again.",
      });
      return;
    }

    // An unverified email does not hold sign-in back, so signup leaves the
    // user signed in and we can go straight into the app.
    router.push(redirectTo);
    router.refresh();
  }

  return (
    <Stack gap="6">
      <Stack gap="1">
        <Heading size="2xl">Create your account</Heading>
        <Text color="fg.muted">Start telling stories together.</Text>
      </Stack>

      {/* The form's own refusal replaces the one the page arrived with. */}
      <FormError message={errors.root?.message ?? authError} />

      <form onSubmit={handleSubmit(onSubmit)} noValidate>
        <Stack gap="4">
          <Field.Root required invalid={!!errors.name}>
            <Field.Label>Name</Field.Label>
            <Input autoComplete="name" {...register("name")} />
            <Field.ErrorText>{errors.name?.message}</Field.ErrorText>
          </Field.Root>

          <Field.Root required invalid={!!errors.email}>
            <Field.Label>Email</Field.Label>
            <Input type="email" autoComplete="email" {...register("email")} />
            <Field.ErrorText>{errors.email?.message}</Field.ErrorText>
          </Field.Root>

          <Field.Root required invalid={!!errors.password}>
            <Field.Label>Password</Field.Label>
            <Input type="password" autoComplete="new-password" {...register("password")} />
            {/* Chakra shows ErrorText only while invalid, so both can sit here. */}
            <Field.HelperText>At least {MIN_PASSWORD_LENGTH} characters.</Field.HelperText>
            <Field.ErrorText>{errors.password?.message}</Field.ErrorText>
          </Field.Root>

          {/* Stays loading after success: the browser is navigating away. */}
          <Button type="submit" loading={isSubmitting || isSubmitSuccessful} w="full">
            Create account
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
        errorCallbackURL={withRedirect("/signup", redirectTo)}
        label="Sign up with Google"
      />

      <Text textStyle="sm" color="fg.muted" textAlign="center">
        Already have an account?{" "}
        <Link asChild>
          <NextLink href={withRedirect("/login", redirectTo)}>Sign in</NextLink>
        </Link>
      </Text>
    </Stack>
  );
}
