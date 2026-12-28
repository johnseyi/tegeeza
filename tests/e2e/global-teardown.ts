import { rmSync } from "node:fs";

import { AUTH_DIR } from "./fixtures";

/** Removes saved test sessions. Synthetic data stays in the local DB until `pnpm db:reset`. */
export default function globalTeardown() {
  rmSync(AUTH_DIR, { recursive: true, force: true });
}
