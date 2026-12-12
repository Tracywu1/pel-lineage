import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { z } from "zod";

const HealthResponseSchema = z.object({
  status: z.literal("ok"),
  service: z.literal("pel-agent-server"),
});

export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export const app = new Hono();

app.get("/health", (c) => {
  const payload = HealthResponseSchema.parse({
    status: "ok",
    service: "pel-agent-server",
  });
  return c.json(payload);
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
