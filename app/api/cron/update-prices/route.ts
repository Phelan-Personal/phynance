import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { fetchYahooPrices, yahooSymbolFor } from "@/lib/prices";

export const dynamic = "force-dynamic";
export const revalidate = 0;
// Fetching a dozen symbols serially could exceed the Hobby 10-second default.
export const maxDuration = 60;

type AssetRow = {
  id: string;
  user_id: string;
  name: string;
  type: "savings" | "bank_account" | "crypto" | "stock" | "other";
  symbol: string | null;
  units: number;
  price_per_unit: number;
  auto_update_price: boolean | null;
};

/**
 * Daily price-refresh cron.
 *
 * Fetches current prices from Yahoo Finance for every asset where:
 *   - auto_update_price is true (the default)
 *   - symbol is set
 *   - units > 1 (meaning the user is tracking "N units × price per unit",
 *     not "a single lump total"; lump totals are left alone so a manual
 *     bank-account balance doesn't get stomped)
 *   - type is stock, crypto, or other (never savings/bank_account)
 *
 * For each symbol it updates the asset's price_per_unit and logs the fetch
 * to asset_price_history. Both writes count as real DB activity so this
 * doubles as a Supabase keepalive — far more reliable than read-only pings.
 *
 * Auth matches /api/cron/keepalive: optional CRON_SECRET via Bearer header
 * or ?key= query param.
 */
export async function GET(request: NextRequest) {
  const expected = process.env.CRON_SECRET;
  if (expected) {
    const header = request.headers.get("authorization") ?? "";
    const query = request.nextUrl.searchParams.get("key") ?? "";
    if (header !== `Bearer ${expected}` && query !== expected) {
      return new NextResponse("Unauthorized", { status: 401 });
    }
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    return NextResponse.json(
      { ok: false, error: "Missing Supabase env vars" },
      { status: 500 }
    );
  }
  if (serviceKey.startsWith("sb_publishable_")) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "SUPABASE_SERVICE_ROLE_KEY is set to the publishable key — paste the sb_secret_* value instead.",
      },
      { status: 500 }
    );
  }

  const supabase = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Fetch every asset that opts in.
  const { data: rows, error: fetchErr } = await supabase
    .from("assets")
    .select(
      "id,user_id,name,type,symbol,units,price_per_unit,auto_update_price"
    )
    .in("type", ["stock", "crypto", "other"])
    .not("symbol", "is", null);
  if (fetchErr) {
    console.error("[update-prices] fetch failed:", fetchErr.message);
    return NextResponse.json(
      { ok: false, error: fetchErr.message },
      { status: 500 }
    );
  }

  const assets = (rows ?? []) as AssetRow[];
  const eligible = assets.filter(
    (a) =>
      (a.auto_update_price ?? true) &&
      a.symbol &&
      a.symbol.trim().length > 0 &&
      Number(a.units) > 1
  );

  // Deduplicate symbols so two users holding AAPL only hit Yahoo once.
  const uniqueSymbols = Array.from(
    new Set(
      eligible.map((a) =>
        yahooSymbolFor(
          (a.symbol as string).trim(),
          a.type
        )
      )
    )
  );

  const results = await fetchYahooPrices(uniqueSymbols);
  const bySymbol = new Map<
    string,
    { price?: number; error?: string }
  >();
  for (let i = 0; i < uniqueSymbols.length; i++) {
    const r = results[i];
    if ("price" in r) {
      bySymbol.set(uniqueSymbols[i], { price: r.price });
    } else {
      bySymbol.set(uniqueSymbols[i], { error: r.error });
    }
  }

  const now = new Date().toISOString();
  let updated = 0;
  let failed = 0;
  const historyRows: Array<{
    user_id: string;
    asset_id: string;
    symbol: string;
    price: number;
    source: string;
    recorded_at: string;
  }> = [];
  const perAssetErrors: Array<{ asset: string; error: string }> = [];

  // Update each asset. We do these individually because each has a unique
  // user_id and we're respecting RLS with the service role; a bulk UPDATE
  // can't set a different price per row without PostgREST acrobatics.
  for (const a of eligible) {
    const yahooSym = yahooSymbolFor((a.symbol as string).trim(), a.type);
    const result = bySymbol.get(yahooSym);
    if (!result || result.price === undefined) {
      failed++;
      perAssetErrors.push({
        asset: `${a.name} (${yahooSym})`,
        error: result?.error ?? "unknown",
      });
      continue;
    }
    const { error: updateErr } = await supabase
      .from("assets")
      .update({
        price_per_unit: result.price,
        last_price_update: now,
        last_price_source: "yahoo",
      })
      .eq("id", a.id);
    if (updateErr) {
      failed++;
      perAssetErrors.push({
        asset: `${a.name} (${yahooSym})`,
        error: updateErr.message,
      });
      continue;
    }
    updated++;
    historyRows.push({
      user_id: a.user_id,
      asset_id: a.id,
      symbol: yahooSym,
      price: result.price,
      source: "yahoo",
      recorded_at: now,
    });
  }

  if (historyRows.length > 0) {
    const { error: historyErr } = await supabase
      .from("asset_price_history")
      .insert(historyRows);
    if (historyErr) {
      console.error(
        "[update-prices] history insert failed:",
        historyErr.message
      );
    }
  }

  const payload = {
    ok: failed === 0,
    timestamp: now,
    eligible: eligible.length,
    unique_symbols: uniqueSymbols.length,
    updated,
    failed,
    errors: perAssetErrors.slice(0, 20),
  };
  console.log("[update-prices]", JSON.stringify(payload));

  return NextResponse.json(payload, {
    status: failed === 0 ? 200 : 207,
  });
}
