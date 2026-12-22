import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

const agentServerUrl = (process.env.AGENT_SERVER_URL ?? "http://localhost:4000").replace(
  /\/+$/,
  "",
);

export default function createNextConfig(phase: string): NextConfig {
  const isDev = phase === PHASE_DEVELOPMENT_SERVER;
  const useApiBackend = process.env.NEXT_PUBLIC_DATA_SOURCE === "api";
  const isStaticExport = !isDev && !useApiBackend;

  const baseConfig: NextConfig = {
    // Isolate dev cache from `next build` so running `pnpm build` never corrupts a live `next dev` server.
    distDir: isDev ? ".next-dev" : ".next",
    transpilePackages: ["@pel/shared", "@pel/graph-engine"],
    serverExternalPackages: ["pg"],
    images: {
      unoptimized: true,
    },
  };

  if (isStaticExport) {
    return {
      ...baseConfig,
      output: "export",
    };
  }

  return {
    ...baseConfig,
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
