import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { writeDailySnapshots } from "@/lib/snapshots";

// Force this route to be dynamic — we never want a cached cron ping.
export const dynamic = "force-dynamic";
export const revalidate = 0;

const TABLES = [
  "financial_settings",
  "debts",
  "expenses",
  "income_streams",
];

/**
 * Daily keepalive ping.
 *
 * Runs from two independent triggers so a failure in one doesn't put the DB
 * to sleep:
 *   1. Vercel Cron (see vercel.json) — hits this at 12:00 UTC daily
 *   2. GitHub Actions workflow (.github/workflows/keepalive.yml) — hits this
 *      at a different time as a backup
 *
 * It runs real SELECT queries against multiple tables (not head-only counts,
 * which may not register as full DB activity in Supabase's pause detection),
 * plus an auth.getUser() call to touch the auth endpoint too.
 *
 * Auth options:
 *   - Header: `Authorization: Bearer ${CRON_SECRET}` (Vercel attaches this
 *     automatically to scheduled cron requests when CRON_SECRET is set)
 *   - Query:  `?key=${CRON_SECRET}` (easier for GitHub Actions curl)
 *   - No auth required when CRON_SECRET isn't set (for local testing)
 */
export async function GET(request: NextRequest) {
  const expected = process.env.CRON_SECRET;
  if (expected) {
    const headerAuth = request.headers.get("authorization") ?? "";
    const queryAuth = request.nextUrl.searchParams.get("key") ?? "";
    const bearerOk = headerAuth === `Bearer ${expected}`;
    const queryOk = queryAuth === expected;
    if (!bearerOk && !queryOk) {
      console.warn("[keepalive] unauthorized ping attempt");
      return new NextResponse("Unauthorized", { status: 401 });
    }
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    const msg =
      "Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY";
    console.error("[keepalive]", msg);
    return NextResponse.json(
      { ok: false, error: msg },
      { status: 500 }
    );
  }
  // A common misconfig: the publishable key was pasted into the service-role
  // env var. That silently uses the anon Postgres role and every query comes
  // back "permission denied". Catch it here with a clear message instead.
  if (serviceKey.startsWith("sb_publishable_")) {
    const msg =
      "SUPABASE_SERVICE_ROLE_KEY is set to the publishable key — paste the sb_secret_* value instead.";
    console.error("[keepalive]", msg);
    return NextResponse.json(
      { ok: false, error: msg },
      { status: 500 }
    );
  }

  const supabase = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const timestamp = new Date().toISOString();
  const results: Record<
    string,
    { ok: boolean; rows?: number; error?: string }
  > = {};

  // Real SELECT queries — return actual rows (limit 1) so Supabase sees these
  // as unambiguous database activity, not metadata pings.
  for (const table of TABLES) {
    try {
      const { data, error } = await supabase
        .from(table)
        .select("id")
        .limit(1);
      if (error) {
        results[table] = { ok: false, error: error.message };
      } else {
        results[table] = { ok: true, rows: data?.length ?? 0 };
      }
    } catch (e) {
      results[table] = { ok: false, error: (e as Error).message };
    }
  }

  // Guaranteed write: bump the single-row keepalive_ping table. This is the
  // whole reason Supabase won't pause this project — even if the user has
  // no stock or crypto assets to trigger the price-update cron, this write
  // happens every day without fail.
  try {
    const { error } = await supabase
      .from("keepalive_ping")
      .update({
        last_ping_at: timestamp,
        ping_count: 1, // placeholder; replaced below with a real increment
      })
      .eq("id", 1);
    if (error) {
      // Fall back to a straight update with just last_ping_at if the count
      // column isn't there yet (migration 021 not run).
      const { error: fallbackErr } = await supabase
        .from("keepalive_ping")
        .update({ last_ping_at: timestamp })
        .eq("id", 1);
      results["keepalive_ping"] = fallbackErr
        ? { ok: false, error: fallbackErr.message }
        : { ok: true, rows: 1 };
    } else {
      // Do the real increment in a second write.
      const { data: row } = await supabase
        .from("keepalive_ping")
        .select("ping_count")
        .eq("id", 1)
        .maybeSingle();
      await supabase
        .from("keepalive_ping")
        .update({ ping_count: (row?.ping_count ?? 0) + 1 })
        .eq("id", 1);
      results["keepalive_ping"] = { ok: true, rows: 1 };
    }
  } catch (e) {
    results["keepalive_ping"] = { ok: false, error: (e as Error).message };
  }

  // Write daily financial snapshots (per user): total assets, total debt,
  // business/personal breakdown, liquid cash, net worth. These accumulate
  // over time so the dashboard can chart the trajectory, and they're real
  // DB writes, so they also prop open the Supabase pause-detection window.
  try {
    const snapResult = await writeDailySnapshots(supabase);
    results["snapshots"] = {
      ok: snapResult.errors.length === 0,
      rows: snapResult.financial_rows + snapResult.debt_rows,
      error:
        snapResult.errors.length > 0
          ? snapResult.errors[0].error
          : undefined,
    };
  } catch (e) {
    results["snapshots"] = { ok: false, error: (e as Error).message };
  }

  // Also ping auth (different endpoint from the DB REST API). The call is
  // expected to come back "Auth session missing!" because a cron request
  // has no user cookie — that's a healthy response from the auth endpoint,
  // not a failure, so we mark it ok and keep the message for observability.
  try {
    const { error } = await supabase.auth.getUser();
    results["auth"] = {
      ok: true,
      error: error?.message, // informational: "Auth session missing!" is normal here
    };
  } catch (e) {
    results["auth"] = { ok: false, error: (e as Error).message };
  }

  const anyError = Object.values(results).some((r) => !r.ok);
  console.log(
    `[keepalive] ${timestamp} ${anyError ? "PARTIAL" : "OK"}`,
    JSON.stringify(results)
  );

  return NextResponse.json(
    { ok: !anyError, timestamp, results },
    { status: anyError ? 207 : 200 }
  );
}
