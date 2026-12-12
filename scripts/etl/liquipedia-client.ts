import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const API_ENDPOINT = "https://liquipedia.net/pubgmobile/api.php";
const USER_AGENT = "PEL-Lineage-Research/0.1 (contact: dev@pel-lineage.local)";
const MIN_REQUEST_INTERVAL_MS = 2500;
const MAX_BATCH_SIZE = 10;

interface MediaWikiNormalized {
  from: string;
  to: string;
}

interface MediaWikiRedirect {
  from: string;
  to: string;
}

interface MediaWikiRevisionSlot {
  content?: string;
}

interface MediaWikiRevision {
  revid?: number;
  timestamp?: string;
  slots?: {
    main?: MediaWikiRevisionSlot;
  };
}

interface MediaWikiPage {
  pageid?: number;
  ns?: number;
  title: string;
  missing?: boolean;
  revisions?: MediaWikiRevision[];
}

interface MediaWikiRevisionsResponse {
  query?: {
    normalized?: MediaWikiNormalized[];
    redirects?: MediaWikiRedirect[];
    pages?: MediaWikiPage[];
  };
  error?: {
    code?: string;
    info?: string;
  };
}

export interface FetchedWikiPage {
  requestedTitle: string;
  canonicalTitle: string;
  redirectedFrom: string | null;
  pageId: number | null;
  revTimestamp: string | null;
  wikitext: string;
  missing: boolean;
}

export class LiquipediaEtlClient {
  private readonly cacheDir: string;
  private readonly forceRefresh: boolean;
  private lastNetworkCallAt = 0;
  public networkRequestCount = 0;
  public cacheHitCount = 0;

  constructor(options: { cacheDir: string; forceRefresh?: boolean }) {
    this.cacheDir = options.cacheDir;
    this.forceRefresh = options.forceRefresh ?? false;
  }

  private async sleep(ms: number): Promise<void> {
    if (ms <= 0) {
      return;
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, ms);
    });
  }

  private buildPageCacheFile(title: string): string {
    const normalized = title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 64);
    const hash = createHash("sha256").update(title).digest("hex").slice(0, 10);
    return path.join(this.cacheDir, `page_${normalized || "item"}_${hash}.json`);
  }

  private async tryReadCachedPage(title: string): Promise<FetchedWikiPage | null> {
    if (this.forceRefresh) {
      return null;
    }
    const cacheFile = this.buildPageCacheFile(title);
    try {
      const raw = await readFile(cacheFile, "utf-8");
      const parsed = JSON.parse(raw) as MediaWikiRevisionsResponse;
      const page = parsed.query?.pages?.[0];
      const redirect = parsed.query?.redirects?.[0];
      if (!page) {
        return null;
      }
      this.cacheHitCount += 1;
      if (page.missing) {
        return {
          requestedTitle: title,
          canonicalTitle: page.title ?? title,
          redirectedFrom: redirect?.from ?? null,
          pageId: null,
          revTimestamp: null,
          wikitext: "",
          missing: true,
        };
      }
      const rev = page.revisions?.[0];
      return {
        requestedTitle: title,
        canonicalTitle: page.title,
        redirectedFrom: redirect?.from ?? null,
        pageId: page.pageid ?? null,
        revTimestamp: rev?.timestamp ?? null,
        wikitext: rev?.slots?.main?.content ?? "",
        missing: false,
      };
    } catch {
      return null;
    }
  }

  private async writeSinglePageCache(
    requestedTitle: string,
    page: MediaWikiPage,
    redirectFrom: string | null,
  ): Promise<void> {
    await mkdir(this.cacheDir, { recursive: true });
    const payload: MediaWikiRevisionsResponse = {
      query: {
        ...(redirectFrom ? { redirects: [{ from: redirectFrom, to: page.title }] } : {}),
        pages: [page],
      },
    };
    const cacheFile = this.buildPageCacheFile(requestedTitle);
    await writeFile(cacheFile, JSON.stringify(payload, null, 2), "utf-8");
  }

  private async fetchMediaWikiQuery(
    params: Record<string, string>,
  ): Promise<MediaWikiRevisionsResponse> {
    if (params.action !== "query") {
      throw new Error(`Compliance violation: only action=query allowed, got ${params.action}`);
    }

    const now = Date.now();
    if (this.lastNetworkCallAt > 0) {
      const waitMs = MIN_REQUEST_INTERVAL_MS - (now - this.lastNetworkCallAt);
      if (waitMs > 0) {
        await this.sleep(waitMs);
      }
    }

    const url = new URL(API_ENDPOINT);
    for (const [key, value] of Object.entries(params)) {
      url.searchParams.set(key, value);
    }

    this.lastNetworkCallAt = Date.now();
    this.networkRequestCount += 1;

    const response = await fetch(url, {
      method: "GET",
      headers: {
        "User-Agent": USER_AGENT,
        "Accept-Encoding": "gzip",
        Accept: "application/json",
      },
    });

    if (!response.ok) {
      const preview = (await response.text()).slice(0, 300);
      throw new Error(`Liquipedia HTTP ${response.status}: ${preview}`);
    }

    const data = (await response.json()) as MediaWikiRevisionsResponse;
    if (data.error) {
      throw new Error(`Liquipedia API error (${data.error.code}): ${data.error.info}`);
    }

    return data;
  }

  public async fetchPage(title: string): Promise<FetchedWikiPage> {
    const pages = await this.fetchPagesBatch([title]);
    const first = pages[0];
    if (!first) {
      return {
        requestedTitle: title,
        canonicalTitle: title,
        redirectedFrom: null,
        pageId: null,
        revTimestamp: null,
        wikitext: "",
        missing: true,
      };
    }
    return first;
  }

  /**
   * Fetches multiple Liquipedia pages using local per-page cache first,
   * then batching cache misses (up to 10 titles per compliant `action=query` request).
   */
  public async fetchPagesBatch(titles: readonly string[]): Promise<FetchedWikiPage[]> {
    const results = new Map<string, FetchedWikiPage>();
    const misses: string[] = [];

    for (const title of titles) {
      const cached = await this.tryReadCachedPage(title);
      if (cached) {
        results.set(title, cached);
      } else {
        misses.push(title);
      }
    }

    for (let i = 0; i < misses.length; i += MAX_BATCH_SIZE) {
      const chunk = misses.slice(i, i + MAX_BATCH_SIZE);
      const data = await this.fetchMediaWikiQuery({
        action: "query",
        prop: "revisions",
        titles: chunk.join("|"),
        redirects: "1",
        rvprop: "content|timestamp|ids",
        rvslots: "main",
        format: "json",
        formatversion: "2",
      });

      const normalizedMap = new Map<string, string>();
      for (const norm of data.query?.normalized ?? []) {
        normalizedMap.set(norm.from, norm.to);
      }

      const redirectMap = new Map<string, string>();
      for (const redir of data.query?.redirects ?? []) {
        redirectMap.set(redir.from, redir.to);
      }

      const pagesByTitle = new Map<string, MediaWikiPage>();
      for (const page of data.query?.pages ?? []) {
        pagesByTitle.set(page.title, page);
      }

      for (const requestedTitle of chunk) {
        const normalizedTitle = normalizedMap.get(requestedTitle) ?? requestedTitle;
        const redirectedTo = redirectMap.get(normalizedTitle) ?? null;
        const finalTitle = redirectedTo ?? normalizedTitle;
        const page = pagesByTitle.get(finalTitle);

        if (!page || page.missing) {
          const syntheticMissing: MediaWikiPage = page ?? {
            title: finalTitle,
            missing: true,
          };
          await this.writeSinglePageCache(
            requestedTitle,
            syntheticMissing,
            redirectedTo ? normalizedTitle : null,
          );
          results.set(requestedTitle, {
            requestedTitle,
            canonicalTitle: finalTitle,
            redirectedFrom: redirectedTo ? normalizedTitle : null,
            pageId: null,
            revTimestamp: null,
            wikitext: "",
            missing: true,
          });
          continue;
        }

        await this.writeSinglePageCache(
          requestedTitle,
          page,
          redirectedTo ? normalizedTitle : null,
        );
        const rev = page.revisions?.[0];
        results.set(requestedTitle, {
          requestedTitle,
          canonicalTitle: page.title,
          redirectedFrom: redirectedTo ? normalizedTitle : null,
          pageId: page.pageid ?? null,
          revTimestamp: rev?.timestamp ?? null,
          wikitext: rev?.slots?.main?.content ?? "",
          missing: false,
        });
      }
    }

    return titles.map((title) => {
      const found = results.get(title);
      if (found) {
        return found;
      }
      return {
        requestedTitle: title,
        canonicalTitle: title,
        redirectedFrom: null,
        pageId: null,
        revTimestamp: null,
        wikitext: "",
        missing: true,
      };
    });
  }
}

export function extractMonthlyTransferPagesFromNavbox(navboxWikitext: string): string[] {
  const pages = new Set<string>();
  for (const match of navboxWikitext.matchAll(/\[\[(Player_Transfers\/[^|\]]+)/gi)) {
    const raw = (match[1] ?? "").trim().replace(/_/g, " ");
    if (/^Player Transfers\/\d{4}\/[A-Za-z]+$/i.test(raw)) {
      pages.add(raw);
    }
  }
  return [...pages];
}
