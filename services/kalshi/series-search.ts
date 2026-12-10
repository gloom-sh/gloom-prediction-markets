import { getCurrentPluginTarget } from "gloomberb/utils";
import { categoryForPredictionQuery, getKalshiCategoryNames } from "../../categories";
import type { PredictionCategoryId, PredictionMarketSummary } from "../../types";
import { fetchJson, loadCachedPredictionResource, parseFloatSafe, PREDICTION_CACHE_POLICIES } from "../fetch";
import { normalizeKalshiCatalog } from "./normalize";
import type { KalshiEventResponse, KalshiEventsResponse } from "./types";

const SERIES_MATCH_LIMIT = 8;
export const KALSHI_SERIES_SEARCH_PAGE_SIZE = 10;

interface KalshiSeriesListItem {
  ticker?: string;
  title?: string;
  category?: string;
  tags?: string[] | null;
  volume_fp?: string;
}

interface KalshiSeriesListResponse {
  series?: KalshiSeriesListItem[];
}

interface KalshiSeriesSearchResponse {
  current_page: Array<{
    series_ticker?: string;
    series_title?: string;
    event_ticker?: string;
    event_title?: string;
    markets?: Array<{ title?: string }>;
    category?: string;
    tags?: string[] | null;
    total_series_volume?: number;
  }>;
  next_cursor?: string;
}

function searchIndexUrl(query: string, cursor?: string): string {
  const url = new URL("https://api.elections.kalshi.com/v1/search/series");
  url.searchParams.set("query", query);
  url.searchParams.set("page_size", String(KALSHI_SERIES_SEARCH_PAGE_SIZE));
  if (cursor) url.searchParams.set("cursor", cursor);
  return url.toString();
}

const titleWords = (title: string) => title.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

async function loadTitleMatches(query: string, categoryId: PredictionCategoryId, signal: AbortSignal): Promise<PredictionMarketSummary[]> {
  const words = titleWords(query);
  if (words.split(" ").length < 3) return [];
  const matches = (title = "") => {
    const candidate = titleWords(title);
    return candidate === words || (words.split(" ").length >= 5 && candidate.startsWith(`${words} `));
  };
  const page = await loadCachedPredictionResource(
    "catalog",
    `kalshi:event-title:${words}`,
    () => fetchJson<KalshiSeriesSearchResponse>(searchIndexUrl(words), signal),
    PREDICTION_CACHE_POLICIES.catalog,
  );
  const candidates = new Map<string, boolean>();
  for (const event of page.current_page ?? []) {
    const ticker = event.event_ticker;
    if (!ticker) continue;
    const eventMatches = matches(event.event_title);
    if (eventMatches || event.markets?.some((market) => matches(market.title))) {
      candidates.set(ticker, eventMatches || candidates.get(ticker) === true);
    }
  }
  const results = await Promise.all([...candidates].slice(0, 3).map(async ([ticker, eventMatches]) => {
    const markets = await loadEventByTicker(ticker, categoryId, signal).catch(() => []);
    return markets.filter((market) => market.status === "open" && (eventMatches || matches(market.title)));
  }));
  return results.flat();
}

export interface RankedKalshiSeries {
  ticker: string;
  title: string;
  volume: number;
}

export function rankKalshiSeries(
  series: readonly KalshiSeriesListItem[],
  query: string,
  limit = SERIES_MATCH_LIMIT,
): RankedKalshiSeries[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter((word) => word.length > 0);
  if (words.length === 0) return [];
  const ranked: RankedKalshiSeries[] = [];
  for (const item of series) {
    const ticker = item.ticker?.trim();
    if (!ticker) continue;
    const haystack = [ticker, item.title ?? "", ...(item.tags ?? [])].join(" ").toLowerCase();
    if (!words.every((word) => haystack.includes(word))) continue;
    ranked.push({
      ticker,
      title: item.title?.trim() || ticker,
      volume: parseFloatSafe(item.volume_fp) ?? 0,
    });
  }
  ranked.sort((left, right) => right.volume - left.volume || left.ticker.localeCompare(right.ticker));
  return ranked.slice(0, limit);
}

function looksLikeKalshiTicker(query: string): boolean {
  return /^[a-z0-9]+(?:-[a-z0-9]+)+$/i.test(query.trim());
}

function kalshiMarketsPath(query: string): string[] | null {
  if (!/^https?:\/\//i.test(query) && !/kalshi\.com\//i.test(query)) return null;
  try {
    const url = new URL(query.includes("://") ? query : `https://${query}`);
    const host = url.hostname.toLowerCase();
    if (host !== "kalshi.com" && !host.endsWith(".kalshi.com")) return null;
    const parts = url.pathname.split("/").filter(Boolean).map((part) => decodeURIComponent(part));
    const marketsIndex = parts.findIndex((part) => part.toLowerCase() === "markets");
    if (marketsIndex < 0) return null;
    return parts.slice(marketsIndex + 1);
  } catch {
    return null;
  }
}

export function kalshiEventTickerFromQuery(query: string): string | null {
  const trimmed = query.trim();
  if (!trimmed) return null;
  const path = kalshiMarketsPath(trimmed);
  if (path) {
    const ticker = [...path].reverse().find((part) => looksLikeKalshiTicker(part));
    return ticker ? ticker.toUpperCase() : null;
  }
  if (looksLikeKalshiTicker(trimmed)) return trimmed.toUpperCase();
  return null;
}

export function kalshiSeriesTickerFromQuery(query: string): string | null {
  const path = kalshiMarketsPath(query.trim());
  const first = path?.[0]?.trim();
  if (!first || looksLikeKalshiTicker(first)) return null;
  return first.toUpperCase();
}

function eventTickerCandidates(ticker: string): string[] {
  const parts = ticker.split("-").filter(Boolean);
  if (parts.length < 3) return [ticker];
  return [ticker, parts.slice(0, -1).join("-")];
}

async function loadKalshiSeriesList(
  categoryId: PredictionCategoryId,
  signal?: AbortSignal,
): Promise<KalshiSeriesListItem[]> {
  const categories = getKalshiCategoryNames(categoryId);
  const names = categories.length > 0 ? categories : [""];
  const lists = await Promise.all(names.map(async (category) => {
    const url = new URL("https://api.elections.kalshi.com/trade-api/v2/series");
    url.searchParams.set("include_volume", "true");
    if (category) url.searchParams.set("category", category);
    return await loadCachedPredictionResource(
      "catalog",
      `kalshi:series:${category || "all"}`,
      () => fetchJson<KalshiSeriesListResponse>(url.toString(), signal),
      PREDICTION_CACHE_POLICIES.catalog,
    );
  }));
  const seen = new Set<string>();
  const series: KalshiSeriesListItem[] = [];
  for (const list of lists) {
    for (const item of list.series ?? []) {
      const ticker = item.ticker?.trim();
      if (!ticker || seen.has(ticker)) continue;
      seen.add(ticker);
      series.push(item);
    }
  }
  return series;
}

export async function loadKalshiPagedSeriesSearch(
  query: string,
  signal?: AbortSignal,
): Promise<KalshiSeriesListItem[]> {
  return loadCachedPredictionResource(
    "catalog",
    `kalshi:series-search:${query.trim().toLowerCase()}`,
    async () => {
      // The trade API's /series ignores limit/cursor, and even Sports alone
      // exceeds the web proxy cap. The public search API pages across categories.
      const series = new Map<string, KalshiSeriesListItem>();
      const cursors = new Set<string>();
      let cursor = "";
      for (;;) {
        signal?.throwIfAborted();
        const page = await fetchJson<KalshiSeriesSearchResponse>(searchIndexUrl(query, cursor), signal);
        signal?.throwIfAborted();
        if (!Array.isArray(page.current_page)) throw new Error("Invalid Kalshi series search page.");
        for (const item of page.current_page) {
          const ticker = item.series_ticker?.trim();
          if (!ticker || series.has(ticker)) continue;
          series.set(ticker, {
            ticker,
            title: item.series_title,
            category: item.category,
            tags: item.tags,
            volume_fp: String(item.total_series_volume ?? 0),
          });
        }
        const next = page.next_cursor?.trim() ?? "";
        if (!next) return [...series.values()];
        if (cursors.has(next)) throw new Error("Kalshi series search repeated a cursor.");
        cursors.add(next);
        cursor = next;
      }
    },
    PREDICTION_CACHE_POLICIES.catalog,
  );
}

async function loadSeriesEvents(
  seriesTicker: string,
  categoryId: PredictionCategoryId,
  signal?: AbortSignal,
): Promise<PredictionMarketSummary[]> {
  const markets: PredictionMarketSummary[] = [];
  const seenCursors = new Set<string>();
  let cursor = "";
  for (;;) {
    if (signal?.aborted) return markets;
    const url = new URL("https://api.elections.kalshi.com/trade-api/v2/events");
    url.searchParams.set("series_ticker", seriesTicker);
    url.searchParams.set("status", "open");
    url.searchParams.set("with_nested_markets", "true");
    url.searchParams.set("limit", "100");
    if (cursor) url.searchParams.set("cursor", cursor);
    const response = await fetchJson<KalshiEventsResponse>(url.toString(), signal);
    markets.push(...normalizeKalshiCatalog(response.events ?? [], "", categoryId));
    const next = response.cursor?.trim() ?? "";
    if (!next || seenCursors.has(next)) return markets;
    seenCursors.add(next);
    cursor = next;
  }
}

async function loadEventByTicker(
  eventTicker: string,
  categoryId: PredictionCategoryId,
  signal?: AbortSignal,
): Promise<PredictionMarketSummary[]> {
  const response = await fetchJson<KalshiEventResponse>(
    `https://api.elections.kalshi.com/trade-api/v2/events/${encodeURIComponent(eventTicker)}?with_nested_markets=true`,
    signal,
  );
  if (!response.event) return [];
  return normalizeKalshiCatalog([{
    ...response.event,
    markets: response.event.markets?.length ? response.event.markets : response.markets,
  }], "", categoryId);
}

/**
 * The Kalshi search behind the PM pane and the PM function: a pasted event or
 * series, then the series whose ticker, title or tags hold every word of the
 * query, ranked by volume, with their open events. The pane shows each batch as
 * it arrives (`onMarkets`); `searchKalshiMarkets` collects them for a reader
 * that answers once. Resolves with how many markets it published.
 */
export async function streamKalshiSeriesSearch(
  query: string,
  categoryId: PredictionCategoryId,
  signal: AbortSignal,
  onMarkets: (markets: PredictionMarketSummary[]) => void,
): Promise<number> {
  let emitted = 0;
  const searchCategory = categoryForPredictionQuery(query, categoryId);
  const publish = (markets: PredictionMarketSummary[]) => {
    if (signal.aborted || markets.length === 0) return;
    emitted += markets.length;
    onMarkets(markets);
  };
  const eventTicker = kalshiEventTickerFromQuery(query);
  const seriesTicker = kalshiSeriesTickerFromQuery(query);
  const loadedSeries = new Set<string>();
  if (eventTicker) {
    for (const candidate of eventTickerCandidates(eventTicker)) {
      if (signal.aborted) return emitted;
      try {
        const markets = await loadEventByTicker(candidate, searchCategory, signal);
        if (markets.length === 0) continue;
        publish(markets);
        break;
      } catch {
        if (signal.aborted) return emitted;
      }
    }
  } else if (seriesTicker) {
    try {
      publish(await loadSeriesEvents(seriesTicker, searchCategory, signal));
      loadedSeries.add(seriesTicker);
    } catch {
      if (signal.aborted) return emitted;
    }
  } else {
    publish(await loadTitleMatches(query, searchCategory, signal).catch(() => []));
    if (emitted || signal.aborted) return emitted;
  }
  const rankQuery = eventTicker?.split("-")[0] ?? seriesTicker ?? query;
  let seriesList: KalshiSeriesListItem[];
  try {
    // The discovery index can omit series that the full list exposes. Preserve
    // the full-list behavior on targets that can download it.
    seriesList = getCurrentPluginTarget() === "web"
      ? await loadKalshiPagedSeriesSearch(rankQuery, signal)
      : await loadKalshiSeriesList(searchCategory, signal);
  } catch {
    // Ticker and link lookups above already published; the list only adds name matches.
    return emitted;
  }
  const series = rankKalshiSeries(seriesList, rankQuery);
  for (const match of series) {
    if (signal.aborted) return emitted;
    if (loadedSeries.has(match.ticker)) continue;
    try {
      publish(await loadSeriesEvents(match.ticker, searchCategory, signal));
    } catch {
      if (signal.aborted) return emitted;
    }
  }
  return emitted;
}

/** Every market `streamKalshiSeriesSearch` finds for the query, once each, in the order it found them. */
export async function searchKalshiMarkets(
  query: string,
  categoryId: PredictionCategoryId,
  signal: AbortSignal = new AbortController().signal,
): Promise<PredictionMarketSummary[]> {
  const found = new Map<string, PredictionMarketSummary>();
  await streamKalshiSeriesSearch(query, categoryId, signal, (markets) => {
    for (const market of markets) if (!found.has(market.key)) found.set(market.key, market);
  });
  return [...found.values()];
}
