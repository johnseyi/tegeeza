import { localSql } from "../../scripts/lib/local-supabase.ts";

/** Restores the local default (observe) so local demonstrations keep working. */
export default function globalTeardown() {
  localSql(
    "select activation.deployment_configure('local', 'observe', 'ACTIVATION-001 browser run finished: local observe restored')",
  );
}
