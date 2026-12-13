import { serve } from "@hono/node-server";
import {
  getPlayerProfileById,
  getTeammateGraphData,
  getTeamProfileById,
  getTransferGraphData,
  searchPelEntities,
} from "@pel/db";
import {
  EntitySearchResultSchema,
  PlayerProfileResponseSchema,
  TeammateGraphResponseSchema,
  TeammateShortestPathResponseSchema,
  TeamProfileResponseSchema,
  TransferGraphResponseSchema,
} from "@pel/shared";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { z } from "zod";
import { findShortestTeammatePathFromDb } from "./teammate-service.js";

const HealthResponseSchema = z.object({
  status: z.literal("ok"),
  service: z.literal("pel-agent-server"),
});

export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export const app = new Hono();

const allowedOrigins = (process.env.CORS_ORIGIN ?? "http://localhost:3000")
  .split(",")
  .map((origin) => origin.trim())
  .filter((origin) => origin.length > 0);

app.use(
  "*",
  cors({
    origin:
      allowedOrigins.length === 1 ? (allowedOrigins[0] ?? "http://localhost:3000") : allowedOrigins,
    allowMethods: ["GET", "OPTIONS"],
    allowHeaders: ["Content-Type"],
  }),
);

app.get("/health", (c) => {
  const payload = HealthResponseSchema.parse({
    status: "ok",
    service: "pel-agent-server",
  });
  return c.json(payload);
});

const GRAPH_CACHE_TTL_MS = 30_000;

interface CachedEntry<T> {
  value: T;
  expiresAt: number;
}

function createTtlCache<T>(loader: () => Promise<T>, ttlMs: number): () => Promise<T> {
  let cached: CachedEntry<T> | null = null;
  let inflight: Promise<T> | null = null;

  return async () => {
    const now = Date.now();
    if (cached && cached.expiresAt > now) {
      return cached.value;
    }
    if (inflight) {
      return inflight;
    }
    inflight = loader()
      .then((value) => {
        cached = { value, expiresAt: Date.now() + ttlMs };
        return value;
      })
      .finally(() => {
        inflight = null;
      });
    return inflight;
  };
}

const getCachedTransferGraphPayload = createTtlCache(async () => {
  const data = await getTransferGraphData();
  return TransferGraphResponseSchema.parse(data);
}, GRAPH_CACHE_TTL_MS);

const getCachedTeammateGraphPayload = createTtlCache(async () => {
  const data = await getTeammateGraphData();
  return TeammateGraphResponseSchema.parse(data);
}, GRAPH_CACHE_TTL_MS);

app.get("/api/graph/transfers", async (c) => {
  const payload = await getCachedTransferGraphPayload();
  c.header("Cache-Control", "private, max-age=30");
  return c.json(payload);
});

app.get("/api/graph/teammates", async (c) => {
  const payload = await getCachedTeammateGraphPayload();
  c.header("Cache-Control", "private, max-age=30");
  return c.json(payload);
});

app.get("/api/graph/teammates/path", async (c) => {
  const source = (c.req.query("source") ?? "").trim();
  const target = (c.req.query("target") ?? "").trim();
  if (source.length === 0 || target.length === 0) {
    return c.json({ error: "Both source and target player IDs are required" }, 400);
  }
  const result = await findShortestTeammatePathFromDb(source, target);
  const payload = TeammateShortestPathResponseSchema.parse(result);
  return c.json(payload);
});

app.get("/api/players/:id", async (c) => {
  const id = c.req.param("id").trim();
  if (id.length === 0) {
    return c.json({ error: "Invalid player id" }, 400);
  }
  const profile = await getPlayerProfileById(id);
  if (!profile) {
    return c.json({ error: "Player not found", id }, 404);
  }
  const payload = PlayerProfileResponseSchema.parse(profile);
  return c.json(payload);
});

app.get("/api/teams/:id", async (c) => {
  const id = c.req.param("id").trim();
  if (id.length === 0) {
    return c.json({ error: "Invalid team id" }, 400);
  }
  const profile = await getTeamProfileById(id);
  if (!profile) {
    return c.json({ error: "Team not found", id }, 404);
  }
  const payload = TeamProfileResponseSchema.parse(profile);
  return c.json(payload);
});

app.get("/api/entities/search", async (c) => {
  const q = c.req.query("q") ?? "";
  const limitRaw = c.req.query("limit");
  const parsedLimit = limitRaw !== undefined ? Number.parseInt(limitRaw, 10) : 12;
  const limit = Number.isNaN(parsedLimit) ? 12 : parsedLimit;

  const result = await searchPelEntities(q, limit);
  const payload = EntitySearchResultSchema.parse(result);
  return c.json(payload);
});

app.onError((err, c) => {
  console.error("[pel-agent-server] Unhandled error:", err);
  return c.json({ error: "Internal server error" }, 500);
});

const isMainModule =
  typeof process !== "undefined" &&
  process.argv[1] !== undefined &&
  (process.argv[1].endsWith("index.ts") || process.argv[1].endsWith("index.js"));

if (isMainModule) {
  const port = Number(process.env.PORT ?? 4000);
  serve(
    {
      fetch: app.fetch,
      port,
    },
    (info) => {
      console.log(`pel-agent-server listening on http://localhost:${info.port}`);
    },
  );
}
