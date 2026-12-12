import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const API_ENDPOINT = "https://liquipedia.net/pubgmobile/api.php";
const USER_AGENT = "PEL-Lineage-Research/0.1 (contact: dev@pel-lineage.local)";
const MIN_REQUEST_INTERVAL_MS = 2500;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CACHE_DIR = path.join(__dirname, ".cache");
const REPORT_PATH = path.join(__dirname, "probe-report.md");

const SEARCH_QUERIES = [
  { label: "Portal:Transfers", query: "Portal:Transfers", limit: 25 },
  { label: "Peacekeeper Elite League", query: "Peacekeeper Elite League", limit: 15 },
  { label: "Nova Esports", query: "Nova Esports", limit: 8 },
  { label: "Four Angry Men", query: "Four Angry Men", limit: 8 },
  { label: "The Chosen", query: "The Chosen", limit: 8 },
  { label: "ThunderTalk", query: "ThunderTalk", limit: 8 },
  { label: "Weibo Gaming", query: "Weibo Gaming", limit: 8 },
  { label: "JD Gaming", query: "JD Gaming", limit: 8 },
] as const;

const TEAM_QUERIES = [
  "Nova Esports",
  "Four Angry Men",
  "The Chosen",
  "ThunderTalk",
  "Weibo Gaming",
  "JD Gaming",
] as const;

const TARGET_TEMPLATE_KEYWORDS = ["transfer", "roster", "squad", "team", "player"] as const;
const MAX_SAMPLES_PER_TEMPLATE = 5;
const MAX_SAMPLE_CHARS = 1200;

interface SearchItem {
  ns: number;
  title: string;
  pageid: number;
  size?: number;
  wordcount?: number;
  snippet?: string;
  timestamp?: string;
}

interface MediaWikiSearchResponse {
  query?: {
    searchinfo?: {
      totalhits?: number;
    };
    search?: SearchItem[];
  };
  error?: {
    code?: string;
    info?: string;
  };
}

interface TransferNavDiscovery {
  monthlyPages: string[];
  nosourcePages: string[];
}

interface MediaWikiRedirect {
  from: string;
  to: string;
}

interface MediaWikiRevisionSlot {
  contentmodel?: string;
  contentformat?: string;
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
    redirects?: MediaWikiRedirect[];
    pages?: MediaWikiPage[];
  };
  error?: {
    code?: string;
    info?: string;
  };
}

interface FetchedPage {
  requestedTitle: string;
  canonicalTitle: string;
  redirectedFrom: string | null;
  category: "transfer" | "league" | "team";
  pageId: number | null;
  revTimestamp: string | null;
  wikitext: string;
  missing: boolean;
}

interface TemplateMatch {
  name: string;
  raw: string;
  pageTitle: string;
}

interface TemplateStats {
  name: string;
  count: number;
  pages: Set<string>;
  samples: Array<{ pageTitle: string; raw: string }>;
}

interface EdgeCaseObservation {
  category: string;
  description: string;
  examples: string[];
}

class LiquipediaClient {
  private readonly forceRefresh: boolean;
  private lastNetworkCallAt = 0;
  public networkRequestCount = 0;
  public cacheHitCount = 0;

  constructor(forceRefresh: boolean) {
    this.forceRefresh = forceRefresh;
  }

  private async sleep(ms: number): Promise<void> {
    if (ms <= 0) {
      return;
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, ms);
    });
  }

  private buildSafeCacheKey(prefix: string, rawKey: string): string {
    const normalized = rawKey
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 64);
    const hash = createHash("sha256").update(rawKey).digest("hex").slice(0, 10);
    return `${prefix}_${normalized || "item"}_${hash}.json`;
  }

  private async fetchQuery<T>(cacheKey: string, params: Record<string, string>): Promise<T> {
    if (params.action !== "query") {
      throw new Error(`Compliance violation: only action=query is allowed, got ${params.action}`);
    }

    await mkdir(CACHE_DIR, { recursive: true });
    const cacheFile = path.join(CACHE_DIR, cacheKey);

    if (!this.forceRefresh) {
      try {
        const cached = await readFile(cacheFile, "utf-8");
        this.cacheHitCount += 1;
        return JSON.parse(cached) as T;
      } catch {
        // Cache miss -> proceed to network request.
      }
    }

    const now = Date.now();
    if (this.lastNetworkCallAt > 0) {
      const elapsed = now - this.lastNetworkCallAt;
      const waitMs = MIN_REQUEST_INTERVAL_MS - elapsed;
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
      const bodyPreview = (await response.text()).slice(0, 300);
      throw new Error(
        `Liquipedia API HTTP ${response.status} for ${url.toString()}: ${bodyPreview}`,
      );
    }

    const data = (await response.json()) as T;
    await writeFile(cacheFile, JSON.stringify(data, null, 2), "utf-8");
    return data;
  }

  public async search(query: string, limit: number): Promise<SearchItem[]> {
    const cacheKey = this.buildSafeCacheKey("search", `${query}_limit${limit}`);
    const data = await this.fetchQuery<MediaWikiSearchResponse>(cacheKey, {
      action: "query",
      list: "search",
      srsearch: query,
      srlimit: String(limit),
      format: "json",
      formatversion: "2",
    });

    if (data.error) {
      throw new Error(`Liquipedia search error (${data.error.code}): ${data.error.info}`);
    }

    return data.query?.search ?? [];
  }

  public async fetchTemplateWikitext(title: string): Promise<string> {
    const page = await this.fetchPageWikitext(title, "transfer");
    return page.wikitext;
  }

  public async fetchPageWikitext(
    title: string,
    category: FetchedPage["category"],
  ): Promise<FetchedPage> {
    const cacheKey = this.buildSafeCacheKey("page", title);
    const data = await this.fetchQuery<MediaWikiRevisionsResponse>(cacheKey, {
      action: "query",
      prop: "revisions",
      titles: title,
      redirects: "1",
      rvprop: "content|timestamp|ids",
      rvslots: "main",
      format: "json",
      formatversion: "2",
    });

    if (data.error) {
      throw new Error(`Liquipedia revision error (${data.error.code}): ${data.error.info}`);
    }

    const redirect = data.query?.redirects?.[0];
    const page = data.query?.pages?.[0];

    if (!page || page.missing) {
      return {
        requestedTitle: title,
        canonicalTitle: page?.title ?? title,
        redirectedFrom: redirect?.from ?? null,
        category,
        pageId: null,
        revTimestamp: null,
        wikitext: "",
        missing: true,
      };
    }

    const revision = page.revisions?.[0];
    const content = revision?.slots?.main?.content ?? "";

    return {
      requestedTitle: title,
      canonicalTitle: page.title,
      redirectedFrom: redirect?.from ?? null,
      category,
      pageId: page.pageid ?? null,
      revTimestamp: revision?.timestamp ?? null,
      wikitext: content,
      missing: false,
    };
  }
}

function extractTemplates(wikitext: string, pageTitle: string): TemplateMatch[] {
  // Strip MediaWiki HTML comments (e.g., commented-out empty Transfer Row boilerplates)
  const uncommented = wikitext.replace(/<!--[\s\S]*?-->/g, "");
  const results: TemplateMatch[] = [];
  const stack: number[] = [];
  let i = 0;

  while (i < uncommented.length - 1) {
    const pair = uncommented.slice(i, i + 2);

    // Skip triple-brace template parameters {{{...}}}
    if (uncommented.slice(i, i + 3) === "{{{") {
      const closeIdx = uncommented.indexOf("}}}", i + 3);
      if (closeIdx !== -1) {
        i = closeIdx + 3;
        continue;
      }
    }

    if (pair === "{{") {
      stack.push(i);
      i += 2;
      continue;
    }

    if (pair === "}}") {
      const start = stack.pop();
      if (start !== undefined) {
        const raw = uncommented.slice(start, i + 2);
        const inner = raw.slice(2, -2);
        const delimiterIdx = findTemplateNameEnd(inner);
        const rawName = inner.slice(0, delimiterIdx).trim();
        const normalizedName = normalizeTemplateName(rawName);
        if (normalizedName.length > 0 && !normalizedName.startsWith("#")) {
          results.push({
            name: normalizedName,
            raw,
            pageTitle,
          });
        }
      }
      i += 2;
      continue;
    }

    i += 1;
  }

  return results;
}

function findTemplateNameEnd(inner: string): number {
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (ch === "|" || ch === "\n" || ch === "{" || ch === "}") {
      return i;
    }
  }
  return inner.length;
}

function normalizeTemplateName(rawName: string): string {
  return rawName.replace(/_/g, " ").replace(/\s+/g, " ").trim();
}

function isTargetTemplate(name: string): boolean {
  const lower = name.toLowerCase();
  return TARGET_TEMPLATE_KEYWORDS.some((keyword) => lower.includes(keyword));
}

function truncateSample(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length <= MAX_SAMPLE_CHARS) {
    return trimmed;
  }
  return `${trimmed.slice(0, MAX_SAMPLE_CHARS)}\n... [truncated, total ${trimmed.length} chars]`;
}

function selectTeamTitles(query: string, items: SearchItem[]): string[] {
  if (items.length === 0) {
    return [query];
  }
  const lowerQuery = query.toLowerCase();
  const selected: string[] = [];

  const exact = items.find((item) => item.title.toLowerCase() === lowerQuery);
  if (exact) {
    selected.push(exact.title);
  }

  // Prefer China/PEL division page when an org splits regions (e.g., Nova Esports China).
  const chinaBranch = items.find(
    (item) =>
      item.title.toLowerCase().includes(lowerQuery) &&
      item.title.toLowerCase().includes("china") &&
      !selected.includes(item.title),
  );
  if (chinaBranch) {
    selected.push(chinaBranch.title);
  }

  if (selected.length === 0) {
    const startsWith = items.find(
      (item) =>
        item.title.toLowerCase().startsWith(lowerQuery) &&
        !item.title.includes("/") &&
        !item.title.startsWith("Portal:"),
    );
    const fallback =
      startsWith ??
      items.find((item) => !item.title.includes("/") && !item.title.startsWith("Portal:")) ??
      items[0];
    if (fallback) {
      selected.push(fallback.title);
    }
  }

  return selected;
}

function parseTransfersNavbox(navboxWikitext: string): TransferNavDiscovery {
  const monthlyPages = new Set<string>();
  const nosourcePages = new Set<string>();

  for (const match of navboxWikitext.matchAll(/\[\[(Player_Transfers\/[^|\]]+)/gi)) {
    const raw = (match[1] ?? "").trim().replace(/_/g, " ");
    if (raw.toLowerCase().includes("/nosource/")) {
      nosourcePages.add(raw);
    } else if (/^Player Transfers\/\d{4}\/[A-Za-z]+$/i.test(raw)) {
      monthlyPages.add(raw);
    }
  }

  return {
    monthlyPages: [...monthlyPages],
    nosourcePages: [...nosourcePages],
  };
}

function selectTransferSubpages(discovery: TransferNavDiscovery): string[] {
  const selected: string[] = [];
  // Target PEL winter (January) & mid-season/summer (May or June) windows across 2023/2024/2025
  const preferredMonths = ["January", "May", "June"];

  for (const year of ["2023", "2024", "2025"]) {
    const yearPages = discovery.monthlyPages.filter((t) =>
      t.startsWith(`Player Transfers/${year}/`),
    );
    let pickedForYear = 0;
    for (const month of preferredMonths) {
      const target = yearPages.find((t) => t.endsWith(`/${month}`));
      if (target && !selected.includes(target) && pickedForYear < 2) {
        selected.push(target);
        pickedForYear += 1;
      }
    }
  }

  return selected;
}

function collectEdgeCaseObservations(
  pages: FetchedPage[],
  allTargetTemplates: TemplateMatch[],
): EdgeCaseObservation[] {
  const observations: EdgeCaseObservation[] = [];

  // 1. Missing or non-standard dates across transfer & squad templates
  const missingDateExamples: string[] = [];
  for (const tpl of allTargetTemplates) {
    const dateMatches = tpl.raw.matchAll(
      /\|\s*(?:date|joindate|leavedate|disbanded|created)\s*=\s*([^|\n}]*)/gi,
    );
    for (const match of dateMatches) {
      const val = (match[1] ?? "").trim();
      if (
        val.includes("?") ||
        (val.length > 0 &&
          !/^\d{4}-\d{2}-\d{2}$/.test(val) &&
          !val.startsWith("{{") &&
          !val.startsWith("Organization:"))
      ) {
        missingDateExamples.push(`[${tpl.pageTitle}] {{${tpl.name}}} ${match[0].trim()}`);
        break;
      }
    }
    if (missingDateExamples.length >= 8) {
      break;
    }
  }
  observations.push({
    category: "日期缺失 / 非标准日期格式",
    description:
      "检查转会与阵容模板中缺失日期、含不确定占位符（如 `2020-??-??`）、缺少补零（如 `2025-9-21`）或纯年份/混合文本日期。",
    examples:
      missingDateExamples.length > 0
        ? missingDateExamples
        : ["在当前采样页面中未检测到非 ISO 日期（全量 ETL 仍应保留宽松日期解析器）。"],
  });

  // 2. Chinese names / ID aliases / disambiguation link vs display id
  const aliasExamples: string[] = [];
  for (const tpl of allTargetTemplates) {
    const hasLinkDisambig = /\|\s*link\d*\s*=\s*[^|\n}]+/i.test(tpl.raw);
    const hasCjkAndLatin =
      /[\u4e00-\u9fff]/.test(tpl.raw) && /\|\s*(?:id|name\d*)\s*=/i.test(tpl.raw);
    if (hasLinkDisambig || hasCjkAndLatin) {
      const snippet = tpl.raw.replace(/\s+/g, " ").slice(0, 190);
      aliasExamples.push(`[${tpl.pageTitle}] ${snippet}${tpl.raw.length > 190 ? "..." : ""}`);
    }
    if (aliasExamples.length >= 8) {
      break;
    }
  }
  observations.push({
    category: "中文名 / ID 别名 / 词条消歧链接分离",
    description:
      "观察选手在模板中同时存在中文 ID / 英文 ID、实名括号格式 `Pinyin (中文名)` 以及消歧义词条链接（如 `link=小明 (Jiang Jinhao)`、`[[Suk (Feng Shujie)|Suk]]`）。",
    examples:
      aliasExamples.length > 0 ? aliasExamples : ["当前抽样模板中未直接发现消歧/别名字段。"],
  });

  // 3. Loan / Free Agent / Academy / Inactive / Coach / Retired markers
  const roleStatusExamples: string[] = [];
  const statusRegex =
    /\b(loan|loaned|free agent|inactive|retired|academy|youth|substitute|stand-in|coach|analyst|manager|trial|bench|released|benched|military)\b/i;
  for (const tpl of allTargetTemplates) {
    const match = tpl.raw.match(statusRegex);
    if (match) {
      const snippet = tpl.raw.replace(/\s+/g, " ").slice(0, 190);
      roleStatusExamples.push(
        `[${tpl.pageTitle}] (${match[1]}) ${snippet}${tpl.raw.length > 190 ? "..." : ""}`,
      );
    }
    if (roleStatusExamples.length >= 8) {
      break;
    }
  }
  observations.push({
    category: "租借 / 自由人 / 青训 / 教练 / 替补 / 退役标记",
    description:
      "识别转会与阵容模板中非标准“正式选手永久转会”的状态标签（`role=`、`role1=`/`role2=`、`status=` 及公告正文关键词），用于工单 #02 枚举设计。",
    examples:
      roleStatusExamples.length > 0
        ? roleStatusExamples
        : ["未在本次抽样模板中匹配到特殊状态关键词。"],
  });

  // 4. Club renames / regional org splits / home city prefixes / redirects
  const renameExamples: string[] = [];
  for (const page of pages) {
    if (page.redirectedFrom) {
      renameExamples.push(`Redirect: "${page.redirectedFrom}" -> "${page.canonicalTitle}"`);
    }
    const lines = page.wikitext
      .split("\n")
      .filter((line) =>
        /(formerly|renamed|rebranded|acquired|slot|franchise|disbanded|上海4AM|深圳4AM|广州TT|北京WBG|JDE骁龙|Nova Esports\/China)/i.test(
          line,
        ),
      )
      .slice(0, 2);
    for (const line of lines) {
      const cleaned = line.trim().slice(0, 190);
      if (cleaned.length > 0) {
        renameExamples.push(`[${page.canonicalTitle}] ${cleaned}`);
      }
    }
    if (renameExamples.length >= 10) {
      break;
    }
  }
  observations.push({
    category: "俱乐部更名 / 地区分部拆分 / 主场城市前缀变动",
    description:
      "记录 Liquipedia 战队页面重定向、历史更名、冠名/主场前缀变更（如 `上海4AM` → `深圳4AM`、`JDE骁龙`、`Nova Esports` vs `Nova Esports China`），直接对应 `franchises` 与 `team_identities` 拆分需求。",
    examples:
      renameExamples.length > 0 ? renameExamples : ["抽样页面中未检测到显式更名或重定向记录。"],
  });

  // 5. Multi-player single transfer row or empty from/to team + transfer fee extraction
  const transferRowEdgeCases: string[] = [];
  for (const tpl of allTargetTemplates) {
    const lowerName = tpl.name.toLowerCase();
    if (lowerName.includes("transfer row")) {
      const hasMulti = /\|\s*name2\s*=/i.test(tpl.raw);
      const hasEmptySide =
        /\|\s*team1\s*=\s*(?:$|[|}\n])/i.test(tpl.raw) ||
        /\|\s*team2\s*=\s*(?:$|[|}\n])/i.test(tpl.raw);
      if (hasMulti || hasEmptySide) {
        const tag = hasMulti ? "multi-player-row" : "empty-team1-or-team2";
        const snippet = tpl.raw.replace(/\s+/g, " ").slice(0, 190);
        transferRowEdgeCases.push(`[${tpl.pageTitle}] (${tag}) ${snippet}`);
      }
    } else if (lowerName === "squadautorow" && /¥[\d,]+/.test(tpl.raw)) {
      const snippet = tpl.raw.replace(/\s+/g, " ").slice(0, 190);
      transferRowEdgeCases.push(`[${tpl.pageTitle}] (cny-transfer-fee-in-text) ${snippet}`);
    }
    if (transferRowEdgeCases.length >= 10) {
      break;
    }
  }
  observations.push({
    category: "单条多人批量转会 / 空原队或空去向 / 转会费嵌在文本中",
    description:
      "Liquipedia `Transfer Row` 常在单条模板中用 `name1`/`name2`/... 记录多名选手，或 `team1`/`team2` 留空表示自由人/退役；而 PEL 标王与转会费金额（`¥... CNY`）主要出现在战队页 `SquadAutoRow` 的 `text=` 自由文本中，而非 `Transfer Row` 结构化字段。",
    examples:
      transferRowEdgeCases.length > 0
        ? transferRowEdgeCases
        : ["本次抽样未命中多人同行或空队伍字段。"],
  });

  return observations;
}

function buildMarkdownReport(params: {
  generatedAt: string;
  forceRefresh: boolean;
  networkRequests: number;
  cacheHits: number;
  searchResults: Array<{ label: string; query: string; items: SearchItem[] }>;
  transferNavDiscovery: TransferNavDiscovery;
  fetchedPages: FetchedPage[];
  templateStats: TemplateStats[];
  observations: EdgeCaseObservation[];
}): string {
  const lines: string[] = [];

  lines.push("# Liquipedia PUBG Mobile / PEL 数据探针报告");
  lines.push("");
  lines.push(`- **生成时间**：\`${params.generatedAt}\``);
  lines.push(
    `- **目标接口**：\`${API_ENDPOINT}\`（严格仅使用 \`action=query\`，禁用 \`action=parse\`）`,
  );
  lines.push(`- **合规标识**：\`User-Agent: ${USER_AGENT}\` + \`Accept-Encoding: gzip\``);
  lines.push(
    `- **请求统计**：本次实际网络请求 \`${params.networkRequests}\` 次（每次间隔 ≥ ${MIN_REQUEST_INTERVAL_MS}ms），缓存命中 \`${params.cacheHits}\` 次，强制刷新模式：\`${params.forceRefresh}\``,
  );
  lines.push("");

  lines.push("## 1. 关键词检索命中摘要 (`action=query&list=search`)");
  lines.push("");
  lines.push("| 检索目标 | 命中条数（抽样上限） | 前 5 条词条标题 |");
  lines.push("| :--- | :---: | :--- |");
  for (const entry of params.searchResults) {
    const topTitles =
      entry.items.length > 0
        ? entry.items
            .slice(0, 5)
            .map((item) => `\`${item.title}\``)
            .join(", ")
        : "_无命中_";
    lines.push(`| ${entry.label} | ${entry.items.length} | ${topTitles} |`);
  }
  lines.push("");

  const recentSubpages = params.transferNavDiscovery.monthlyPages.filter((t) =>
    /\/202[3456]\//.test(t),
  );
  lines.push(
    `> **Portal:Transfers 结构发现**（来自 \`Template:Transfers Navbox\`）：\`Portal:Transfers\` 仅作为最新 50 条聚合入口（\`{{Transfer List|limit=50}}\`），历史转会按月存放在主命名空间 \`Player Transfers/<YYYY>/<Month>\`（共发现 \`${params.transferNavDiscovery.monthlyPages.length}\` 个月度页，另有 \`${params.transferNavDiscovery.nosourcePages.length}\` 个无来源页如 \`Player Transfers/nosource/2025\`）。2023–2026 示例：${recentSubpages
      .slice(0, 8)
      .map((t) => `\`${t}\``)
      .join(", ")}`,
  );
  lines.push("");

  lines.push("## 2. 已拉取原生 Wikitext 页面清单");
  lines.push("");
  lines.push("| 类别 | 请求标题 | 规范标题（含重定向） | 状态 | 字节数 | 最新修订时间 |");
  lines.push("| :--- | :--- | :--- | :---: | :---: | :--- |");
  for (const page of params.fetchedPages) {
    const canonical = page.redirectedFrom
      ? `\`${page.canonicalTitle}\` _(from \`${page.redirectedFrom}\`)_`
      : `\`${page.canonicalTitle}\``;
    const status = page.missing ? "MISSING" : "OK";
    const bytes = Buffer.byteLength(page.wikitext, "utf-8");
    lines.push(
      `| ${page.category} | \`${page.requestedTitle}\` | ${canonical} | ${status} | ${bytes.toLocaleString("en-US")} | ${page.revTimestamp ?? "-"} |`,
    );
  }
  lines.push("");

  lines.push("## 3. 目标 MediaWiki 模板统计（匹配 Transfer / Roster / Squad / Team / Player）");
  lines.push("");
  if (params.templateStats.length === 0) {
    lines.push("_未在已拉取页面中匹配到目标模板。_");
  } else {
    lines.push("| 模板名 | 出现次数 | 出现页面数 | 覆盖页面（节选） |");
    lines.push("| :--- | :---: | :---: | :--- |");
    for (const stat of params.templateStats) {
      const pageList = [...stat.pages]
        .slice(0, 4)
        .map((p) => `\`${p}\``)
        .join(", ");
      const more = stat.pages.size > 4 ? ` 等 ${stat.pages.size} 页` : "";
      lines.push(
        `| \`{{${stat.name}}}\` | ${stat.count} | ${stat.pages.size} | ${pageList}${more} |`,
      );
    }
  }
  lines.push("");

  lines.push("## 4. 核心模板原始 Wikitext 样本（每类前 5 条）");
  lines.push("");
  const coreTemplates = params.templateStats.slice(0, 12);
  for (const stat of coreTemplates) {
    lines.push(`### \`{{${stat.name}}}\`（共 ${stat.count} 次）`);
    lines.push("");
    for (let idx = 0; idx < stat.samples.length; idx += 1) {
      const sample = stat.samples[idx];
      if (!sample) {
        continue;
      }
      lines.push(`**样本 ${idx + 1}** — 来源页面：\`${sample.pageTitle}\``);
      lines.push("```wikitext");
      lines.push(sample.raw);
      lines.push("```");
      lines.push("");
    }
  }

  lines.push("## 5. 观察到的脏数据与边界情况（供工单 #02 Schema & ETL 参考）");
  lines.push("");
  for (const obs of params.observations) {
    lines.push(`### ${obs.category}`);
    lines.push("");
    lines.push(obs.description);
    lines.push("");
    for (const ex of obs.examples) {
      lines.push(`- ${ex}`);
    }
    lines.push("");
  }

  return `${lines.join("\n").trim()}\n`;
}

async function main(): Promise<void> {
  const forceRefresh = process.argv.includes("--refresh");
  const client = new LiquipediaClient(forceRefresh);

  console.log(
    `[probe-liquipedia] Starting probe (refresh=${forceRefresh}, interval=${MIN_REQUEST_INTERVAL_MS}ms)...`,
  );

  // Step 1: Run all required action=query&list=search probes
  const searchResults: Array<{ label: string; query: string; items: SearchItem[] }> = [];
  for (const entry of SEARCH_QUERIES) {
    console.log(`[probe-liquipedia] Searching "${entry.query}"...`);
    const items = await client.search(entry.query, entry.limit);
    searchResults.push({ label: entry.label, query: entry.query, items });
  }

  // Step 2: Fetch Portal:Transfers hub & Template:Transfers Navbox to discover monthly transfer pages
  const fetchedPages: FetchedPage[] = [];
  const fetchedCanonicalSet = new Set<string>();

  const fetchAndRecord = async (
    title: string,
    category: FetchedPage["category"],
  ): Promise<FetchedPage | null> => {
    if (fetchedCanonicalSet.has(title.toLowerCase())) {
      return null;
    }
    console.log(`[probe-liquipedia] Fetching wikitext [${category}]: ${title}`);
    const page = await client.fetchPageWikitext(title, category);
    fetchedCanonicalSet.add(title.toLowerCase());
    fetchedCanonicalSet.add(page.canonicalTitle.toLowerCase());
    fetchedPages.push(page);
    return page;
  };

  await fetchAndRecord("Portal:Transfers", "transfer");
  console.log('[probe-liquipedia] Fetching "Template:Transfers Navbox" for monthly index...');
  const navboxWikitext = await client.fetchTemplateWikitext("Template:Transfers Navbox");
  const transferNavDiscovery = parseTransfersNavbox(navboxWikitext);

  // Fetch representative 2023/2024/2025 transfer summary monthly pages
  const transferSubpages = selectTransferSubpages(transferNavDiscovery);
  for (const title of transferSubpages) {
    await fetchAndRecord(title, "transfer");
  }

  // Fetch main PEL league overview page
  const pelSearch = searchResults.find((r) => r.query === "Peacekeeper Elite League")?.items ?? [];
  const pelMainTitle =
    pelSearch.find((item) => item.title.toLowerCase() === "peacekeeper elite league")?.title ??
    pelSearch[0]?.title ??
    "Peacekeeper Elite League";
  await fetchAndRecord(pelMainTitle, "league");

  // Fetch the 6 representative PEL team pages (including China branch when org splits regions)
  for (const teamQuery of TEAM_QUERIES) {
    const items = searchResults.find((r) => r.query === teamQuery)?.items ?? [];
    const teamTitles = selectTeamTitles(teamQuery, items);
    for (const title of teamTitles) {
      await fetchAndRecord(title, "team");
    }
  }

  // Step 3: Parse & aggregate MediaWiki templates across all fetched pages
  const statsMap = new Map<string, TemplateStats>();
  const allTargetTemplates: TemplateMatch[] = [];

  for (const page of fetchedPages) {
    if (page.missing || page.wikitext.length === 0) {
      continue;
    }
    const templates = extractTemplates(page.wikitext, page.canonicalTitle);
    for (const tpl of templates) {
      if (!isTargetTemplate(tpl.name)) {
        continue;
      }
      allTargetTemplates.push(tpl);

      const key = tpl.name.toLowerCase();
      let entry = statsMap.get(key);
      if (!entry) {
        entry = {
          name: tpl.name,
          count: 0,
          pages: new Set<string>(),
          samples: [],
        };
        statsMap.set(key, entry);
      }
      entry.count += 1;
      entry.pages.add(tpl.pageTitle);

      const isTransferRow = tpl.name.toLowerCase() === "transfer row";
      const isChinaTransferRow = isTransferRow && /\|\s*flag\d*\s*=\s*cn\b/i.test(tpl.raw);
      if (
        entry.samples.length < MAX_SAMPLES_PER_TEMPLATE &&
        (!isTransferRow || isChinaTransferRow)
      ) {
        const formatted = truncateSample(tpl.raw);
        const alreadySampled = entry.samples.some((s) => s.raw === formatted);
        if (!alreadySampled) {
          entry.samples.push({
            pageTitle: tpl.pageTitle,
            raw: formatted,
          });
        }
      }
    }
  }

  const templateStats = [...statsMap.values()].sort((a, b) => b.count - a.count);
  const observations = collectEdgeCaseObservations(fetchedPages, allTargetTemplates);

  // Step 4: Write Markdown report
  const report = buildMarkdownReport({
    generatedAt: new Date().toISOString(),
    forceRefresh,
    networkRequests: client.networkRequestCount,
    cacheHits: client.cacheHitCount,
    searchResults,
    transferNavDiscovery,
    fetchedPages,
    templateStats,
    observations,
  });

  await writeFile(REPORT_PATH, report, "utf-8");

  console.log(
    `[probe-liquipedia] Done! Network requests: ${client.networkRequestCount}, Cache hits: ${client.cacheHitCount}`,
  );
  console.log(`[probe-liquipedia] Report written to ${REPORT_PATH}`);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
  console.error(`[probe-liquipedia] Failed:\n${message}`);
  process.exitCode = 1;
});
