import { mkdirSync, writeFileSync } from "node:fs";

import {
  RUN,
  ensurePersonalLogins,
  setupThreeBuildings,
} from "../../scripts/demo-profiles/three-buildings.ts";

// Every run writes to its own git-ignored folder.
export const OUT = `test-results/three-buildings-${process.env.DEMO_RUN}`;
export const CLI_DIR = `${OUT}/cli`;

/** Creates the synthetic organisations and personal logins (passwords in memory, never printed). */
export default async function globalSetup() {
  for (const dir of [`${OUT}/desktop`, `${OUT}/mobile`, CLI_DIR])
    mkdirSync(dir, { recursive: true });
  const ids = await setupThreeBuildings(process.env.THREE_BUILDINGS_PASSWORD!);
  writeFileSync(`${OUT}/ids.json`, JSON.stringify({ run: RUN, ...ids }, null, 2));
  ensurePersonalLogins(CLI_DIR);
}
