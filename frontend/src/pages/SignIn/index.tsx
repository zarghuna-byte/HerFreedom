import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { FormEvent } from "react";
import { Link, Navigate, useLocation } from "react-router";

import { Button } from "../../components/common/Button";
import { Card } from "../../components/common/Card";
import { Field } from "../../components/common/Field";
import { FormError } from "../../components/common/FormError";
import { PasswordField } from "../../components/common/PasswordField";
import { type Account, changeAccount, checkAccount, useMe } from "../../hooks/useMe";
import { useTextFields, useTexts } from "../../hooks/useTextFields";
import { emailError, typedPasswordError } from "../../services/account-rules";
import { api, type ApiError, isUnclear, timeLimit } from "../../services/api";
import { returnPath } from "./return-path";

export default function SignIn() {
  const me = useMe();
  const client = useQueryClient();
  const { state } = useLocation();
  const [texts, change] = useTexts({ email: "", password: "" });
  const { field, showErrors } = useTextFields(texts, change);

  const signIn = useMutation<Account, ApiError>({
    mutationFn: () => api.post("/api/auth/login", texts, { signal: timeLimit() }),
    onSuccess: (account) => changeAccount(client, account),
    onError: (error) => {
      if (error.status === 401) change({ password: "" });
      if (isUnclear(error)) void checkAccount(client); // she can be signed in all the same
    },
  });

  if (me.status === "signed-in") return <Navigate to={returnPath(state?.from)} replace />;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const errors = { email: emailError(texts.email), password: typedPasswordError(texts.password) };
    if (!showErrors(event.currentTarget, errors)) signIn.mutate();
  }

  return (
    <div className="mx-auto max-w-md">
      <h1 className="text-3xl outline-none sm:text-4xl">Sign in</h1>
      <p className="mt-3">
        You need an account only for Safety Check-in, trusted contacts and route history. Everything else works without
        one.
      </p>
      <Card className="mt-6">
        <form noValidate onSubmit={submit} className="space-y-5">
          <FormError error={signIn.error} />
          <Field {...field("email")} label="Email address" type="email" autoComplete="username" />
          <PasswordField {...field("password")} label="Password" autoComplete="current-password" />
          <Button type="submit" busy={signIn.isPending} className="w-full">
            Sign in
          </Button>
        </form>
      </Card>
      <p className="mt-6">
        No account yet?{" "}
        <Link to="/register" state={{ from: state?.from }} className="font-semibold underline underline-offset-4">
          Create an account
        </Link>
      </p>
      <p className="mt-3">SheRoute sends no email to you, so a forgotten password cannot be reset in this version.</p>
    </div>
  );
}
