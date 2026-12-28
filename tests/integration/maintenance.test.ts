/**
 * READINESS-001 amendment: scheduled housekeeping through the restricted maintenance login.
 * Real local login (member of maintenance_gateway only), real concurrent calls. Synthetic data.
 */
import { randomUUID } from "node:crypto";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { provisionLocalMaintenanceLogin } from "../../scripts/lib/intake-credential";
import { localSql } from "../../scripts/lib/local-supabase";

let maintenance: pg.Pool;
const tag = `it-maint-${randomUUID().slice(0, 8)}`;

beforeAll(() => {
  maintenance = new pg.Pool({ connectionString: provisionLocalMaintenanceLogin(), max: 4 });
});
afterAll(async () => {
  await maintenance?.end();
  localSql(`delete from intake.rate_limit_buckets where bucket_key like '${tag}%'`);
});

describe("scheduled cleanup (maintenance gateway)", () => {
  it("connects as a role that is a member of maintenance_gateway only, with no data access", async () => {
    const { rows } = await maintenance.query<Record<string, boolean>>(
      `select pg_has_role(current_user, 'maintenance_gateway', 'member') as maint,
              pg_has_role(current_user, 'intake_gateway', 'member') as intake,
              pg_has_role(current_user, 'notify_gateway', 'member') as notify,
              has_table_privilege(current_user, 'public.tickets', 'select') as tickets,
              has_table_privilege(current_user, 'intake.rate_limit_buckets', 'select') as buckets`,
    );
    expect(rows[0]).toEqual({
      maint: true,
      intake: false,
      notify: false,
      tickets: false,
      buckets: false,
    });
  });

  it("concurrent runs remove each expired window exactly once and keep recent ones", async () => {
    localSql(`insert into intake.rate_limit_buckets (bucket_key, window_start, hits)
      select '${tag}-old-' || g, now() - interval '3 days', 1 from generate_series(1, 40) g
      union all select '${tag}-new-' || g, now() - interval '1 hour', 1 from generate_series(1, 5) g`);
    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        maintenance.query<{ n: number }>("select intake.cleanup() as n"),
      ),
    );
    const removed = results.reduce((s, r) => s + r.rows[0]!.n, 0);
    expect(removed).toBeGreaterThanOrEqual(40); // other expired local windows may be included
    const [left] = localSql<{ old: number; recent: number }>(
      `select count(*) filter (where bucket_key like '${tag}-old-%')::int as old,
              count(*) filter (where bucket_key like '${tag}-new-%')::int as recent
         from intake.rate_limit_buckets`,
    );
    expect(left).toEqual({ old: 0, recent: 5 });
  });

  it("fails safely: a short retention is refused and nothing is deleted", async () => {
    localSql(`insert into intake.rate_limit_buckets (bucket_key, window_start, hits)
      values ('${tag}-live', now() - interval '2 minutes', 1)`);
    await expect(
      maintenance.query("select intake.cleanup(interval '1 minute')"),
    ).rejects.toMatchObject({
      code: "22023",
    });
    expect(
      localSql<{ n: number }>(
        `select count(*)::int as n from intake.rate_limit_buckets where bucket_key = '${tag}-live'`,
      )[0]!.n,
    ).toBe(1);
  });
});
