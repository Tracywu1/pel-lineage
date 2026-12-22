# `@pel/graph-engine`

Zero-dependency, framework-agnostic, 100% domain-agnostic Canvas2D graph visualization and layout engine written in strict TypeScript.

## Design Boundaries

- **Zero runtime dependencies**: Does not depend on React, Next.js, DOM UI frameworks, or any domain package.
- **Pure generic contracts**: Domain visuals, metadata, filtering, and interaction states are injected externally via `StyleResolver` and typed callbacks (`TimelineGraphData`, `ForceGraphData`).
- **Tree-shakeable dual bundle**: Built with `tsup` as ESM + CJS + `.d.ts` with `"sideEffects": false`.

## Capabilities

- **Timeline Graph (`TimelineCanvasRenderer`, `buildTimelineLayout`)**
  - Weighted Barycenter lane ordering to minimize edge crossings
  - Three-layer offscreen Canvas2D caching (`OffscreenLayerCache`: L0 static grid/ruler, L1 background edges, L2 interactive highlight & collision-free labels)
  - Three-stage cubic Bezier picking (Quadtree coarse filter -> De Casteljau half-curve AABB pruning -> Newton-Raphson distance refinement)
- **Force Graph (`ForceCanvasRenderer`, `ForceSimulation`, `createForceWorkerHandler`)**
  - Flat TypedArray SoA Barnes-Hut Quadtree repulsion + zero-allocation open-addressed spatial hash collision avoidance
  - Double-buffered `Float32Array` + `Transferable` Ping-Pong Web Worker protocol (`DoubleBufferSwapper`)
  - Quadtree-accelerated node & edge viewport culling and picking
- **Graph Topology & Utilities**
  - Weighted shortest-path BFS (`buildUndirectedAdjacency`, `findShortestWeightedPath`, `extractEgoSubgraph`)
  - Circular sprite cache (`CircularSpriteCache`, `deriveMonogram`)
  - Deterministic Mulberry32 synthetic graph generators (`generateSyntheticForceGraph`, `generateSyntheticTimelineGraph`) for 10k+ node / 30k+ edge stress testing

## Scripts

```bash
pnpm --filter @pel/graph-engine test
pnpm --filter @pel/graph-engine test:coverage
pnpm --filter @pel/graph-engine typecheck
pnpm --filter @pel/graph-engine build
```
