import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { access, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const DEFAULT_GP_ENTRY_URLS = ["https://gp.qq.com/act/a20210207match_data/match.html"] as const;

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

const HTTP_TIMEOUT_MS = 10_000;
const PAGE_SETTLE_MS = 3_500;
const TAB_SETTLE_MS = 2_200;

const CHROMIUM_CANDIDATE_PATHS = [
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
] as const;

const CAPTCHA_OR_GATE_REGEX = /(安全验证|人机验证|滑动验证|captcha|verify you are human|访问受限)/i;
const ERROR_404_PAGE_REGEX =
  /(404|找不到页面|公益404|qzonestyle\.gtimg\.cn\/qzone\/v6\/portal\/gy\/404)/i;
const IGNORED_DOM_IMG_REGEX =
  /(qzonestyle\.gtimg\.cn\/qzone\/v6\/portal\/gy\/404|tiem-cdn\.qq\.com\/o2\/images\/|qrcode|wechat|logo_gp)/i;
const TENCENT_DATA_DOMAIN_REGEX = /(qq\.com|gtimg\.cn|qpic\.cn|tencent\.com|tga\.qq\.com|esports)/i;
const PLAYER_PAYLOAD_HINT_REGEX =
  /(player|member|roster|avatar|head_?img|headurl|shead|sphoto|savatar|gtimg\.cn\/images\/gp|qpic\.cn|战队|选手)/i;

export interface CapturedGpSource {
  url: string;
  captureMethod: "static_fetch" | "browser_xhr" | "browser_dom";
  payload: unknown;
}

export interface GpHarvestSnapshot {
  capturedAt: string;
  entryUrlsTried: string[];
  sources: CapturedGpSource[];
  warnings: string[];
}

/**
 * Parses either strict JSON or JSONP (`callbackName({...});` / `var x = {...};`) into unknown data.
 */
export function parseJsonOrJsonp(rawText: string): unknown | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  // 1. Direct JSON
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      return JSON.parse(trimmed) as unknown;
    } catch {
      // fall through to JSONP/assignment extraction
    }
  }

  // 2. JSONP wrapper: `try{cb({...})}catch(e){}` or `callbackName({...});`
  const jsonpMatch = /^[a-zA-Z0-9_$.]+\s*\(\s*([\s\S]+?)\s*\)\s*;?$/.exec(
    trimmed
      .replace(/^try\s*\{\s*/i, "")
      .replace(/\s*\}\s*catch\s*\([^)]*\)\s*\{[^}]*\}\s*;?$/i, ""),
  );
  if (jsonpMatch?.[1]) {
    try {
      return JSON.parse(jsonpMatch[1]) as unknown;
    } catch {
      // continue
    }
  }

  // 3. JS variable assignment: `var playerList = [...];` or `window.__DATA__ = {...};`
  const assignMatch =
    /^(?:var|let|const|window\.[a-zA-Z0-9_$]+)\s+[a-zA-Z0-9_$.]*\s*=\s*([\s\S]+?)\s*;?$/.exec(
      trimmed,
    );
  if (assignMatch?.[1]) {
    try {
      return JSON.parse(assignMatch[1]) as unknown;
    } catch {
      // give up
    }
  }

  return null;
}

/**
 * Extracts candidate Tencent JSON/JS data URLs embedded inside HTML or JS bundle text.
 */
export function extractCandidateGpDataUrls(text: string, baseUrl: string): string[] {
  const found = new Set<string>();
  const pattern =
    /(?:https?:)?\/\/[a-zA-Z0-9.-]*(?:qq\.com|gtimg\.cn)\/[^\s"'<>()\\]+?(?:\.json(?:\?[^\s"'<>()\\]*)?|\.js(?:\?[^\s"'<>()\\]*)?)/gi;

  for (const match of text.matchAll(pattern)) {
    const raw = match[0];
    if (!raw) continue;
    const normalized = raw.startsWith("//") ? `https:${raw}` : raw;
    if (
      /zlkdatasys|match|pel|player|team|roster|esport|apps\.game\.qq\.com/i.test(normalized) &&
      !/(jquery|vue|react|polyfill|report|beacon|ping|tcss|tgideas\.qq\.com\/comm)/i.test(
        normalized,
      )
    ) {
      try {
        found.add(new URL(normalized, baseUrl).toString());
      } catch {
        // ignore malformed URL
      }
    }
  }

  return [...found];
}

async function fetchTextWithTimeout(url: string): Promise<{ status: number; text: string } | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: "GET",
      headers: {
        "User-Agent": BROWSER_UA,
        Accept: "application/json, text/javascript, text/html, */*;q=0.8",
        "Accept-Language": "zh-CN,zh;q=0.9",
        Referer: "https://gp.qq.com/",
      },
      signal: controller.signal,
    });
    const text = await res.text();
    return { status: res.status, text };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function findLocalChromiumExecutable(): Promise<string | null> {
  for (const candidate of CHROMIUM_CANDIDATE_PATHS) {
    try {
      await access(candidate);
      return candidate;
    } catch {
      // continue
    }
  }
  return null;
}

async function allocateEphemeralPort(): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (addr && typeof addr === "object") {
        const port = addr.port;
        server.close(() => resolve(port));
      } else {
        server.close(() => reject(new Error("Unable to allocate local CDP port")));
      }
    });
  });
}

async function sleep(ms: number): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, ms));
}

interface CdpPendingRequest {
  resolve: (result: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Minimal zero-dependency Chrome DevTools Protocol client over Node 22 native WebSocket.
 */
class MinimalCdpSession {
  private nextId = 1;
  private readonly pending = new Map<number, CdpPendingRequest>();
  private readonly eventListeners = new Map<
    string,
    Array<(params: Record<string, unknown>) => void>
  >();

  private constructor(private readonly ws: WebSocket) {
    ws.addEventListener("message", (event) => {
      try {
        const parsed = JSON.parse(String(event.data)) as {
          id?: number;
          method?: string;
          params?: Record<string, unknown>;
          result?: Record<string, unknown>;
          error?: { message?: string };
        };
        if (typeof parsed.id === "number") {
          const req = this.pending.get(parsed.id);
          if (req) {
            clearTimeout(req.timer);
            this.pending.delete(parsed.id);
            if (parsed.error) {
              req.reject(new Error(parsed.error.message ?? "CDP command failed"));
            } else {
              req.resolve(parsed.result ?? {});
            }
          }
        } else if (parsed.method) {
          const handlers = this.eventListeners.get(parsed.method) ?? [];
          for (const h of handlers) {
            h(parsed.params ?? {});
          }
        }
      } catch {
        // ignore malformed CDP frame
      }
    });
  }

  public static async connect(wsUrl: string): Promise<MinimalCdpSession> {
    return new Promise<MinimalCdpSession>((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      const timer = setTimeout(() => {
        try {
          ws.close();
        } catch {
          // ignore
        }
        reject(new Error("CDP WebSocket connect timeout"));
      }, 10_000);

      ws.addEventListener("open", () => {
        clearTimeout(timer);
        resolve(new MinimalCdpSession(ws));
      });
      ws.addEventListener("error", () => {
        clearTimeout(timer);
        reject(new Error("CDP WebSocket connection error"));
      });
    });
  }

  public on(method: string, handler: (params: Record<string, unknown>) => void): void {
    const arr = this.eventListeners.get(method) ?? [];
    arr.push(handler);
    this.eventListeners.set(method, arr);
  }

  public async send(
    method: string,
    params?: Record<string, unknown>,
    timeoutMs = 10_000,
  ): Promise<Record<string, unknown>> {
    const id = this.nextId;
    this.nextId += 1;
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ id, method, params: params ?? {} }));
    });
  }

  public close(): void {
    for (const req of this.pending.values()) {
      clearTimeout(req.timer);
      req.reject(new Error("CDP session closed"));
    }
    this.pending.clear();
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

async function harvestViaStaticDiscovery(
  entryUrls: readonly string[],
  warnings: string[],
): Promise<CapturedGpSource[]> {
  const captured: CapturedGpSource[] = [];
  const visitedDataUrls = new Set<string>();

  for (const entryUrl of entryUrls) {
    const htmlRes = await fetchTextWithTimeout(entryUrl);
    if (!htmlRes) {
      warnings.push(`静态请求超时或不可达: ${entryUrl}`);
      continue;
    }
    if (htmlRes.status >= 400 || CAPTCHA_OR_GATE_REGEX.test(htmlRes.text)) {
      warnings.push(`页面受限或 HTTP ${htmlRes.status}: ${entryUrl}`);
      continue;
    }

    const candidateUrls = extractCandidateGpDataUrls(htmlRes.text, entryUrl);
    for (const dataUrl of candidateUrls.slice(0, 25)) {
      if (visitedDataUrls.has(dataUrl)) continue;
      visitedDataUrls.add(dataUrl);

      const res = await fetchTextWithTimeout(dataUrl);
      if (!res || res.status >= 400) continue;

      if (PLAYER_PAYLOAD_HINT_REGEX.test(res.text)) {
        const parsed = parseJsonOrJsonp(res.text);
        if (parsed) {
          captured.push({ url: dataUrl, captureMethod: "static_fetch", payload: parsed });
        }
      }
    }
  }

  return captured;
}

async function harvestViaHeadlessBrowser(
  entryUrls: readonly string[],
  warnings: string[],
): Promise<CapturedGpSource[]> {
  const executable = await findLocalChromiumExecutable();
  if (!executable) {
    warnings.push("未检测到本机 Chrome/Edge，跳过浏览器 XHR 捕获");
    return [];
  }

  const port = await allocateEphemeralPort();
  const tempProfileDir = await mkdtemp(path.join(os.tmpdir(), "pel-gp-cdp-"));
  const child = spawn(
    executable,
    [
      "--headless=new",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${tempProfileDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-gpu",
      "--mute-audio",
      "--window-size=1440,900",
      "about:blank",
    ],
    { stdio: "ignore", windowsHide: true },
  );

  let session: MinimalCdpSession | null = null;
  const captured: CapturedGpSource[] = [];
  const seenPayloadHashes = new Set<string>();

  try {
    // Wait for DevTools HTTP endpoint
    let wsUrl: string | null = null;
    for (let attempt = 0; attempt < 25; attempt += 1) {
      await sleep(250);
      try {
        const targetsRes = await fetch(`http://127.0.0.1:${port}/json/list`);
        if (targetsRes.ok) {
          const targets = (await targetsRes.json()) as Array<{
            type?: string;
            webSocketDebuggerUrl?: string;
          }>;
          const pageTarget = targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
          if (pageTarget?.webSocketDebuggerUrl) {
            wsUrl = pageTarget.webSocketDebuggerUrl;
            break;
          }
        }
      } catch {
        // retry until Chromium listens
      }
    }

    if (!wsUrl) {
      warnings.push("本机 Chrome/Edge CDP 调试端口未能就绪");
      return [];
    }

    session = await MinimalCdpSession.connect(wsUrl);
    await session.send("Network.enable");
    await session.send("Page.enable");
    await session.send("Runtime.enable");

    const trackedResponses = new Map<string, { url: string; mimeType: string }>();

    session.on("Network.responseReceived", (params) => {
      const requestId = typeof params.requestId === "string" ? params.requestId : null;
      const response =
        params.response && typeof params.response === "object"
          ? (params.response as Record<string, unknown>)
          : null;
      const url = typeof response?.url === "string" ? response.url : null;
      const mimeType = typeof response?.mimeType === "string" ? response.mimeType : "";
      const status = typeof response?.status === "number" ? response.status : 0;

      if (!requestId || !url || status < 200 || status >= 400) return;
      if (!TENCENT_DATA_DOMAIN_REGEX.test(url)) return;
      if (
        mimeType.includes("json") ||
        mimeType.includes("javascript") ||
        mimeType.includes("text/plain") ||
        /(\.json|zlkdatasys|apps\.game\.qq\.com|api|player|team|roster|match)/i.test(url)
      ) {
        trackedResponses.set(requestId, { url, mimeType });
      }
    });

    const pendingBodyFetches: Array<Promise<void>> = [];
    session.on("Network.loadingFinished", (params) => {
      const requestId = typeof params.requestId === "string" ? params.requestId : null;
      if (!requestId || !session) return;
      const meta = trackedResponses.get(requestId);
      if (!meta) return;
      trackedResponses.delete(requestId);

      const currentSession = session;
      const task = currentSession
        .send("Network.getResponseBody", { requestId }, 6_000)
        .then((res) => {
          const body = typeof res.body === "string" ? res.body : "";
          const base64Encoded = Boolean(res.base64Encoded);
          const decoded = base64Encoded ? Buffer.from(body, "base64").toString("utf-8") : body;
          if (!decoded || decoded.length > 8_000_000) return;
          if (!PLAYER_PAYLOAD_HINT_REGEX.test(decoded)) return;

          const payloadHash = createHash("sha256")
            .update(`${meta.url}::${decoded}`)
            .digest("hex")
            .slice(0, 16);
          if (seenPayloadHashes.has(payloadHash)) return;

          const parsed = parseJsonOrJsonp(decoded);
          if (parsed) {
            seenPayloadHashes.add(payloadHash);
            captured.push({ url: meta.url, captureMethod: "browser_xhr", payload: parsed });
          }
        })
        .catch(() => {
          // ignore transient response body eviction
        });
      pendingBodyFetches.push(task);
    });

    const visitedNavUrls = new Set<string>();
    const navQueue = [...entryUrls];

    for (let qi = 0; qi < navQueue.length && qi < 8; qi += 1) {
      const entryUrl = navQueue[qi];
      if (!entryUrl || visitedNavUrls.has(entryUrl)) continue;
      visitedNavUrls.add(entryUrl);

      console.log(`[gp-official] 浏览器打开官网页面捕获官方 JSON: ${entryUrl}`);
      try {
        await session.send("Page.navigate", { url: entryUrl }, 15_000);
      } catch {
        warnings.push(`浏览器导航超时: ${entryUrl}`);
        continue;
      }
      await sleep(PAGE_SETTLE_MS);

      // Verify no CAPTCHA / verification gate / 404 charity page
      const metaEval = await session
        .send("Runtime.evaluate", {
          expression:
            "JSON.stringify({ title: document.title || '', href: location.href, text: (document.body?.innerText || '').slice(0, 300) })",
          returnByValue: true,
        })
        .catch(() => null);
      const rawMeta = String(
        (metaEval?.result as Record<string, unknown> | undefined)?.value ?? "{}",
      );
      const pageMeta = JSON.parse(rawMeta) as { title?: string; href?: string; text?: string };
      const pageTitle = pageMeta.title ?? "";
      const pageSnippet = pageMeta.text ?? "";

      if (CAPTCHA_OR_GATE_REGEX.test(pageTitle)) {
        warnings.push(`检测到验证页（${pageTitle}），严格遵守规范立即跳过: ${entryUrl}`);
        continue;
      }
      if (ERROR_404_PAGE_REGEX.test(pageTitle) || ERROR_404_PAGE_REGEX.test(pageSnippet)) {
        warnings.push(`跳过 404 页面: ${entryUrl} (${pageTitle})`);
        continue;
      }

      // Discover sibling pages inside official match center (e.g. team.html, player.html, data.html)
      if (qi < 2) {
        const linksEval = await session
          .send("Runtime.evaluate", {
            expression: `(() => {
              const out = [];
              for (const a of Array.from(document.querySelectorAll('a[href]'))) {
                const href = a.href || '';
                const text = (a.textContent || '').trim();
                if (!href || !/^https?:\\/\\//.test(href)) continue;
                if (/a20210207match_data/i.test(href) && !/\\.(png|jpg|jpeg|gif|pdf)$/i.test(href)) {
                  out.push(href);
                } else if (/(赛事中心|战队列表|选手数据|选手榜|俱乐部)/i.test(text) && /gp\\.qq\\.com/i.test(href)) {
                  out.push(href);
                }
              }
              return Array.from(new Set(out)).slice(0, 6);
            })()`,
            returnByValue: true,
          })
          .catch(() => null);
        const discoveredLinks = (linksEval?.result as Record<string, unknown> | undefined)?.value;
        if (Array.isArray(discoveredLinks)) {
          for (const link of discoveredLinks) {
            if (typeof link === "string" && !visitedNavUrls.has(link) && !navQueue.includes(link)) {
              console.log(`[gp-official] 从官网导航自动发现赛事子页: ${link}`);
              navQueue.push(link);
            }
          }
        }
      }

      // Gently click visible roster/player/stage/season tabs to trigger ALL 20-club official XHR loads
      const tabLabels = [
        "选手榜",
        "选手数据",
        "选手",
        "战队榜",
        "战队",
        "俱乐部",
        "大名单",
        "常规赛",
        "突围赛",
        "季后赛",
        "周决赛",
        "总决赛",
        "春季赛",
        "夏季赛",
        "排行",
        "数据",
      ];
      for (const label of tabLabels) {
        const clickedEval = await session
          .send("Runtime.evaluate", {
            expression: `(() => {
              const els = Array.from(document.querySelectorAll('a, button, li, div[role="tab"], span, p'));
              for (const el of els) {
                const txt = (el.textContent || '').trim();
                if (txt.length > 0 && txt.length <= 12 && (txt === ${JSON.stringify(label)} || txt.includes(${JSON.stringify(label)}))) {
                  const rect = el.getBoundingClientRect();
                  if (rect.width > 12 && rect.height > 12 && rect.top >= -200 && rect.top < 2400) {
                    el.click();
                    return txt;
                  }
                }
              }
              return '';
            })()`,
            returnByValue: true,
          })
          .catch(() => null);
        const clickedText = String(
          (clickedEval?.result as Record<string, unknown> | undefined)?.value ?? "",
        );
        if (clickedText) {
          await sleep(TAB_SETTLE_MS);
        }
      }

      // Passive DOM snapshot: collect ONLY player-portrait imgs (/player/) hosted on official Tencent CDNs
      const domEval = await session
        .send("Runtime.evaluate", {
          expression: `(() => {
            const out = [];
            const imgs = Array.from(document.querySelectorAll('img'));
            for (const img of imgs) {
              const src = img.currentSrc || img.src || '';
              if (!/(res\\.hpjyesport\\.qq\\.com|game\\.gtimg\\.cn).*\\/player\\//i.test(src)) continue;
              const alt = (img.alt || '').trim();
              const container = img.closest('li, a, tr, div');
              const nearbyText = container ? (container.innerText || '').trim().split(/\\n+/)[0] || '' : '';
              const candidateName = (alt && alt.length <= 28 ? alt : nearbyText.slice(0, 28)).trim();
              if (candidateName && src) {
                out.push({ player_name: candidateName, head_img: src });
              }
            }
            return out;
          })()`,
          returnByValue: true,
        })
        .catch(() => null);

      const domRows = (domEval?.result as Record<string, unknown> | undefined)?.value;
      if (Array.isArray(domRows)) {
        const filteredRows = domRows.filter(
          (row): row is { player_name: string; head_img: string } => {
            if (!row || typeof row !== "object") return false;
            const img = (row as Record<string, unknown>).head_img;
            return typeof img === "string" && !IGNORED_DOM_IMG_REGEX.test(img);
          },
        );
        if (filteredRows.length > 0) {
          captured.push({
            url: `${entryUrl}#dom-images`,
            captureMethod: "browser_dom",
            payload: filteredRows,
          });
        }
      }
    }

    await Promise.allSettled(pendingBodyFetches);
    return captured;
  } finally {
    session?.close();
    child.kill();
    await sleep(300);
    await rm(tempProfileDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/**
 * Automatically harvests official PEL player roster JSON payloads from `gp.qq.com`,
 * trying fast static HTML/JS discovery first and falling back to a clean headless
 * local Edge/Chrome passive XHR listener (zero npm deps), then saving the snapshot locally.
 */
export async function harvestGpOfficialJson(options?: {
  savePath: string;
  entryUrls?: readonly string[];
  enableBrowser?: boolean;
}): Promise<GpHarvestSnapshot> {
  const entryUrls = options?.entryUrls ?? DEFAULT_GP_ENTRY_URLS;
  const warnings: string[] = [];

  console.log("[gp-official] 阶段 A：尝试直连 gp.qq.com 静态发现官方选手 JSON 接口...");
  const staticSources = await harvestViaStaticDiscovery(entryUrls, warnings);

  let browserSources: CapturedGpSource[] = [];
  const shouldUseBrowser = options?.enableBrowser !== false;
  if (shouldUseBrowser && staticSources.length === 0) {
    console.log(
      "[gp-official] 阶段 B：官网为动态 SPA，启动本机无头 Edge/Chrome 被动监听官方选手 JSON 响应...",
    );
    browserSources = await harvestViaHeadlessBrowser(entryUrls, warnings);
  }

  const snapshot: GpHarvestSnapshot = {
    capturedAt: new Date().toISOString(),
    entryUrlsTried: [...entryUrls],
    sources: [...staticSources, ...browserSources],
    warnings,
  };

  if (options?.savePath) {
    await mkdir(path.dirname(options.savePath), { recursive: true });
    await writeFile(options.savePath, `${JSON.stringify(snapshot, null, 2)}\n`, "utf-8");
  }

  return snapshot;
}
