import "server-only";

import { env } from "@/lib/env";
import { signEnvironmentMarking } from "@/lib/env-schema";
import { m } from "@/messages/en";

/**
 * The non-production label for page footers, or null in production (a production workspace
 * never shows a build or environment label). Uses the same classification as sign markings.
 */
export function environmentLabel(): string | null {
  const key = signEnvironmentMarking(env);
  return key ? m.app.environmentLabel[key] : null;
}
