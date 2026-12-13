import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

const agentServerUrl = (process.env.AGENT_SERVER_URL ?? "http://localhost:4000").replace(
  /\/+$/,
  "",
);

export default function createNextConfig(phase: string): NextConfig {
  return {
    // Isolate dev cache from `next build` so running `pnpm build` never corrupts a live `next dev` server.
    distDir: phase === PHASE_DEVELOPMENT_SERVER ? ".next-dev" : ".next",
    transpilePackages: ["@pel/shared", "@pel/graph-engine"],
    serverExternalPackages: ["pg"],
    async rewrites() {
      return [
        {
          source: "/api/backend/:path*",
          destination: `${agentServerUrl}/:path*`,
        },
      ];
    },
  };
}
