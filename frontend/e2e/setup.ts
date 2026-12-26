import { createModerator } from "./accounts";
import { MODERATOR_SESSION } from "./server";

/** Once before all tests, when the server is up. */
export default async function setup() {
  await createModerator(MODERATOR_SESSION);
}
