// Temporary Phase 1-3 legacy bridge so apps/web stays 100% functional & compilable
// while packages/graph-engine is completely domain-free. Removed in Phase 4 when
// apps/web/src/adapters/pel-graph-adapter.ts connects directly to the new generic renderers.
export * from "./layout";
export * from "./renderer";
export * from "./teammate-graph";
export * from "./teammate-renderer";
