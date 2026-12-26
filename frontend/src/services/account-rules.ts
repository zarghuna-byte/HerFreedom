/**
 * The rules of `backend/schemas/accounts.py` and `backend/schemas/trips.py`, so that each error can be shown
 * at its field. The server checks everything again, and its reply does not say which field was wrong.
 */

/** The server counts a letter once, also when it takes two places in JavaScript. */
const length = (text: string) => [...text].length;

export function emailError(email: string): string | undefined {
  const typed = email.trim();
  if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(typed) && length(typed) <= 254) return undefined;
  return "Type your email address, for example name@example.com.";
}

export function nameError(name: string): string | undefined {
  if (!name.trim()) return "Type a name.";
  return length(name.trim()) > 80 ? "Use 80 characters or fewer." : undefined;
}

/** For a password that already exists. Its length is not checked, because the server knows better. */
export function typedPasswordError(password: string, what = "your password"): string | undefined {
  return password ? undefined : `Type ${what}.`;
}

export function newPasswordError(password: string): string | undefined {
  const characters = length(password);
  if (characters < 10) return `Use 10 characters or more. This has ${characters}.`;
  return characters > 128 ? `Use 128 characters or fewer. This has ${characters}.` : undefined;
}
