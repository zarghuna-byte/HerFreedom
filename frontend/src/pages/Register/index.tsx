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
import { emailError, nameError, newPasswordError } from "../../services/account-rules";
import { api, type ApiError, isUnclear, timeLimit } from "../../services/api";
import { returnPath } from "../SignIn/return-path";

const LINK = "font-semibold underline underline-offset-4";

export default function Register() {
  const me = useMe();
  const client = useQueryClient();
  const { state } = useLocation();
  const [texts, change] = useTexts({ display_name: "", email: "", password: "" });
  const { field, showErrors } = useTextFields(texts, change);

  const register = useMutation<Account, ApiError>({
    mutationFn: () => api.post("/api/auth/register", texts, { signal: timeLimit() }),
    onSuccess: (account) => changeAccount(client, account),
    onError: (error) => {
      if (isUnclear(error)) void checkAccount(client); // she can be signed in all the same
    },
  });

  if (me.status === "signed-in") return <Navigate to={returnPath(state?.from)} replace />;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const errors = {
      display_name: nameError(texts.display_name),
      email: emailError(texts.email),
      password: newPasswordError(texts.password),
    };
    if (!showErrors(event.currentTarget, errors)) register.mutate();
  }

  return (
    <div className="mx-auto grid max-w-md gap-8 lg:max-w-4xl lg:grid-cols-[5fr_6fr] lg:gap-14">
      <div>
        <h1 className="text-3xl outline-none sm:text-4xl">Create an account</h1>
        <p className="mt-3">
          Most of SheRoute works without an account. You need one only for Safety Check-in, trusted contacts and route
          history.
        </p>
        <Link to="/app" className={`${LINK} mt-2 inline-flex min-h-11 items-center`}>
          Go on without an account
        </Link>
        <p className="mt-3 rounded-control bg-blush p-4">
          SheRoute sends no email to you, so it does not confirm your address, and a forgotten password cannot be reset in this
          version.
        </p>
        <Link to="/app/settings#privacy" className={`${LINK} mt-2 inline-flex min-h-11 items-center`}>
          What SheRoute stores about you
        </Link>
      </div>
      <div>
        <Card>
          <form noValidate onSubmit={submit} className="space-y-5">
            <FormError error={register.error}>
              {isUnclear(register.error) && "Your account may already be created. Try to sign in first."}
            </FormError>
            <Field
              {...field("display_name")}
              label="Name"
              hint="A first name or a nickname is enough. SheRoute shows it only to you."
              autoComplete="nickname"
            />
            <Field
              {...field("email")}
              label="Email address"
              hint="You sign in with it."
              type="email"
              autoComplete="email"
            />
            <PasswordField
              {...field("password")}
              label="Password"
              hint="10 to 128 characters. There are no other rules."
              autoComplete="new-password"
            />
            <Button type="submit" busy={register.isPending} className="w-full">
              Create account
            </Button>
          </form>
        </Card>
        <p className="mt-6">
          You have an account?{" "}
          <Link to="/sign-in" state={{ from: state?.from }} className={LINK}>
            Sign in instead
          </Link>
        </p>
      </div>
    </div>
  );
}
