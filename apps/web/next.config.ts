import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@pel/shared", "@pel/graph-engine"],
};

export default nextConfig;
