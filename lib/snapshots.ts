import type { SupabaseClient } from "@supabase/supabase-js";

type AssetRow = {
  user_id: string;
  type: "savings" | "bank_account" | "crypto" | "stock" | "other";
  units: number;
  price_per_unit: number;
};

type DebtRow = {
  id: string;
  user_id: string;
  type: "personal" | "business";
  balance: number;
  credit_limit: number | null;
  is_paid_off: boolean | null;
};

type SnapshotResult = {
  users: number;
  financial_rows: number;
  debt_rows: number;
  errors: Array<{ user: string; error: string }>;
};

/**
 * Computes per-user daily snapshots from the current state of assets
 * and debts, then upserts them into financial_snapshots and
 * debt_snapshots. Idempotent for a given date — re-running the same
 * day just refreshes that day's numbers.
 *
 * Returns tallies and per-user errors; never throws so callers (the
 * cron) can log the result without aborting the whole run.
 */
export async function writeDailySnapshots(
  supabase: SupabaseClient
): Promise<SnapshotResult> {
  const result: SnapshotResult = {
    users: 0,
    financial_rows: 0,
    debt_rows: 0,
    errors: [],
  };
  const today = new Date().toISOString().slice(0, 10); // YYYY-MM-DD in UTC

  const [assetsRes, debtsRes] = await Promise.all([
    supabase
      .from("assets")
      .select("user_id,type,units,price_per_unit"),
    supabase
      .from("debts")
      .select("id,user_id,type,balance,credit_limit,is_paid_off"),
  ]);

  if (assetsRes.error) {
    result.errors.push({ user: "*", error: `assets: ${assetsRes.error.message}` });
    return result;
  }
  if (debtsRes.error) {
    result.errors.push({ user: "*", error: `debts: ${debtsRes.error.message}` });
    return result;
  }

  const assets = (assetsRes.data ?? []) as AssetRow[];
  const debts = (debtsRes.data ?? []) as DebtRow[];

  // Collect every user_id that appears in either table.
  const userIds = new Set<string>();
  for (const a of assets) userIds.add(a.user_id);
  for (const d of debts) userIds.add(d.user_id);
  result.users = userIds.size;

  const financialRows: Array<{
    user_id: string;
    snapshot_date: string;
    total_assets: number;
    total_debt: number;
    total_debt_business: number;
    total_debt_personal: number;
    liquid_cash: number;
    net_worth: number;
    asset_count: number;
    debt_count: number;
  }> = [];

  const debtRows: Array<{
    user_id: string;
    debt_id: string;
    snapshot_date: string;
    balance: number;
    credit_limit: number | null;
    utilization_pct: number | null;
  }> = [];

  for (const uid of userIds) {
    const userAssets = assets.filter((a) => a.user_id === uid);
    const userDebts = debts.filter(
      (d) => d.user_id === uid && !d.is_paid_off
    );

    const totalAssets = userAssets.reduce(
      (s, a) => s + Number(a.units) * Number(a.price_per_unit),
      0
    );
    const liquidCash = userAssets
      .filter((a) => a.type === "bank_account" || a.type === "savings")
      .reduce((s, a) => s + Number(a.units) * Number(a.price_per_unit), 0);
    const totalDebt = userDebts.reduce((s, d) => s + Number(d.balance), 0);
    const totalDebtBusiness = userDebts
      .filter((d) => d.type === "business")
      .reduce((s, d) => s + Number(d.balance), 0);
    const totalDebtPersonal = userDebts
      .filter((d) => d.type === "personal")
      .reduce((s, d) => s + Number(d.balance), 0);

    financialRows.push({
      user_id: uid,
      snapshot_date: today,
      total_assets: round2(totalAssets),
      total_debt: round2(totalDebt),
      total_debt_business: round2(totalDebtBusiness),
      total_debt_personal: round2(totalDebtPersonal),
      liquid_cash: round2(liquidCash),
      net_worth: round2(totalAssets - totalDebt),
      asset_count: userAssets.length,
      debt_count: userDebts.length,
    });

    for (const d of userDebts) {
      const limit = d.credit_limit != null ? Number(d.credit_limit) : null;
      const util =
        limit && limit > 0 ? (Number(d.balance) / limit) * 100 : null;
      debtRows.push({
        user_id: uid,
        debt_id: d.id,
        snapshot_date: today,
        balance: round2(Number(d.balance)),
        credit_limit: limit,
        utilization_pct: util != null ? round2(util) : null,
      });
    }
  }

  if (financialRows.length > 0) {
    const { error, count } = await supabase
      .from("financial_snapshots")
      .upsert(financialRows, {
        onConflict: "user_id,snapshot_date",
        count: "exact",
      });
    if (error) {
      result.errors.push({ user: "*", error: `financial: ${error.message}` });
    } else {
      result.financial_rows = count ?? financialRows.length;
    }
  }

  if (debtRows.length > 0) {
    const { error, count } = await supabase
      .from("debt_snapshots")
      .upsert(debtRows, {
        onConflict: "debt_id,snapshot_date",
        count: "exact",
      });
    if (error) {
      result.errors.push({ user: "*", error: `debt: ${error.message}` });
    } else {
      result.debt_rows = count ?? debtRows.length;
    }
  }

  return result;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Refreshes today's snapshot for a single user, after a mutation.
 * Idempotent — called at the end of every server action that changes
 * debts, assets, or payments. Multiple calls the same day just
 * overwrite today's row with the latest state.
 *
 * Safe to call with the regular authenticated supabase client; RLS
 * naturally limits the SELECT to the user's own rows.
 */
export async function refreshTodaysSnapshot(
  supabase: SupabaseClient,
  userId: string
): Promise<void> {
  const today = new Date().toISOString().slice(0, 10);

  const [assetsRes, debtsRes] = await Promise.all([
    supabase
      .from("assets")
      .select("type,units,price_per_unit")
      .eq("user_id", userId),
    supabase
      .from("debts")
      .select("id,type,balance,credit_limit,is_paid_off")
      .eq("user_id", userId),
  ]);
  if (assetsRes.error || debtsRes.error) return;

  const assets = (assetsRes.data ?? []) as Array<{
    type: AssetRow["type"];
    units: number;
    price_per_unit: number;
  }>;
  const debts = (debtsRes.data ?? []) as Array<{
    id: string;
    type: "personal" | "business";
    balance: number;
    credit_limit: number | null;
    is_paid_off: boolean | null;
  }>;

  const activeDebts = debts.filter((d) => !d.is_paid_off);
  const totalAssets = assets.reduce(
    (s, a) => s + Number(a.units) * Number(a.price_per_unit),
    0
  );
  const liquidCash = assets
    .filter((a) => a.type === "bank_account" || a.type === "savings")
    .reduce((s, a) => s + Number(a.units) * Number(a.price_per_unit), 0);
  const totalDebt = activeDebts.reduce((s, d) => s + Number(d.balance), 0);
  const totalDebtBusiness = activeDebts
    .filter((d) => d.type === "business")
    .reduce((s, d) => s + Number(d.balance), 0);
  const totalDebtPersonal = activeDebts
    .filter((d) => d.type === "personal")
    .reduce((s, d) => s + Number(d.balance), 0);

  await supabase.from("financial_snapshots").upsert(
    {
      user_id: userId,
      snapshot_date: today,
      total_assets: round2(totalAssets),
      total_debt: round2(totalDebt),
      total_debt_business: round2(totalDebtBusiness),
      total_debt_personal: round2(totalDebtPersonal),
      liquid_cash: round2(liquidCash),
      net_worth: round2(totalAssets - totalDebt),
      asset_count: assets.length,
      debt_count: activeDebts.length,
    },
    { onConflict: "user_id,snapshot_date" }
  );

  if (activeDebts.length > 0) {
    await supabase.from("debt_snapshots").upsert(
      activeDebts.map((d) => {
        const limit =
          d.credit_limit != null ? Number(d.credit_limit) : null;
        const util =
          limit && limit > 0 ? (Number(d.balance) / limit) * 100 : null;
        return {
          user_id: userId,
          debt_id: d.id,
          snapshot_date: today,
          balance: round2(Number(d.balance)),
          credit_limit: limit,
          utilization_pct: util != null ? round2(util) : null,
        };
      }),
      { onConflict: "debt_id,snapshot_date" }
    );
  }
}
