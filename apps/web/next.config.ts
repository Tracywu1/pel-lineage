import type { NextConfig } from "next";

const agentServerUrl = (process.env.AGENT_SERVER_URL ?? "http://localhost:4000").replace(
  /\/+$/,
  "",
);

const nextConfig: NextConfig = {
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

export default nextConfig;
