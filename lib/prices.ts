/**
 * Price fetching from Yahoo Finance's unofficial v8 chart endpoint.
 *
 * Why Yahoo v8/chart?
 *   - No API key, free, no rate-limit auth
 *   - One symbol per request but response is tiny (~1KB)
 *   - Works for stocks, ETFs, mutual funds, and crypto (BTC-USD, ETH-USD)
 *   - v7/quote now requires a cookie+crumb handshake; v8/chart doesn't
 *
 * We call it with a realistic User-Agent to avoid the occasional 403.
 */

const UA =
  "Mozilla/5.0 (compatible; Phynance/1.0; +https://github.com/Phelan-Personal/phynance)";

export type PriceResult = {
  symbol: string;
  price: number;
  currency: string | null;
  source: "yahoo";
};

export type PriceError = {
  symbol: string;
  error: string;
};

/**
 * Convert a user-entered asset symbol + type into the ticker Yahoo expects.
 * - stock / other: symbol as-is, upper-cased
 * - crypto: {SYMBOL}-USD (BTC → BTC-USD)
 */
export function yahooSymbolFor(
  symbol: string,
  type: "stock" | "crypto" | "other" | "savings" | "bank_account"
): string {
  const s = symbol.trim().toUpperCase();
  if (!s) return s;
  if (type === "crypto") {
    return s.includes("-") ? s : `${s}-USD`;
  }
  return s;
}

type YahooChartResponse = {
  chart?: {
    result?: Array<{
      meta?: {
        regularMarketPrice?: number;
        currency?: string;
        symbol?: string;
      };
    }>;
    error?: { description?: string } | null;
  };
};

export async function fetchYahooPrice(
  symbol: string,
  signal?: AbortSignal
): Promise<PriceResult | PriceError> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
    symbol
  )}?interval=1d&range=1d`;
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": UA, Accept: "application/json" },
      signal,
      cache: "no-store",
    });
    if (!res.ok) {
      return { symbol, error: `HTTP ${res.status}` };
    }
    const json = (await res.json()) as YahooChartResponse;
    if (json.chart?.error) {
      return {
        symbol,
        error: json.chart.error.description ?? "Yahoo chart error",
      };
    }
    const meta = json.chart?.result?.[0]?.meta;
    const price = meta?.regularMarketPrice;
    if (typeof price !== "number" || !Number.isFinite(price) || price <= 0) {
      return { symbol, error: "No regularMarketPrice in response" };
    }
    return {
      symbol,
      price,
      currency: meta?.currency ?? null,
      source: "yahoo",
    };
  } catch (e) {
    return {
      symbol,
      error: e instanceof Error ? e.message : String(e),
    };
  }
}

/**
 * Fetch many symbols in parallel with a small concurrency cap so we don't
 * hammer Yahoo. Returns results in the same order as the input.
 */
export async function fetchYahooPrices(
  symbols: string[],
  concurrency = 4
): Promise<Array<PriceResult | PriceError>> {
  const results: Array<PriceResult | PriceError> = new Array(symbols.length);
  let cursor = 0;
  const workers: Promise<void>[] = [];
  const workerCount = Math.min(concurrency, symbols.length);
  for (let w = 0; w < workerCount; w++) {
    workers.push(
      (async () => {
        while (true) {
          const i = cursor++;
          if (i >= symbols.length) return;
          results[i] = await fetchYahooPrice(symbols[i]);
        }
      })()
    );
  }
  await Promise.all(workers);
  return results;
}
