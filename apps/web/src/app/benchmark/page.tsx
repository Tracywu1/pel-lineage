import type { Metadata } from "next";
import { SyntheticBenchmarkClient } from "@/components/benchmark/synthetic-benchmark-client";

export const metadata: Metadata = {
  title: "Graph Engine Synthetic Benchmark — 10,000 Nodes / 30,000 Edges",
  description:
    "Domain-agnostic synthetic stress benchmark for @pel/graph-engine: Quadtree culling, 3-layer offscreen Canvas2D cache, and double-buffered Transferable Worker.",
};

export default function BenchmarkPage() {
  return <SyntheticBenchmarkClient />;
}
