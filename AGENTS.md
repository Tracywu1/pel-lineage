# AGENTS.md — PEL Lineage Repository Guidelines

Before planning or editing any file, ALWAYS read and strictly follow [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

## Mandatory Guardrails

1. **Non-Goals & V2 Full-Color Crest Arena Visual Spec**
   - Keep the V2 light cool-gray PEN chamfer arena aesthetic with a 100% full-screen open canvas and bottom `Cmd+K` AI historian bar + on-demand floating popover.
   - **Forbidden**: dark ops/dashboard themes, neon glow effects, fixed 7:3 sidebar chat layouts, and China geo map flight lines (cities are text metadata tags only).
   - **Hybrid rendering**: Canvas2D for 500+ curves, nodes, timeline ruler, pan/zoom; DOM for left full-color 20×20px team crest swimlane cards, chamfer detail cards, and AI floating window.
   - **Focus dimming**: keep related clubs 100% full-color with ink-black borders; dim unrelated lanes to `opacity: 0.32` + `grayscale(75%)`.
   - **45° chamfers**: strictly limited to 3 surfaces (top mode switcher, team swimlane card, marquee/detail card). NEVER mix CSS `clip-path` with native `border`; always use double-nested containers or SVG strokes.
   - Consume design tokens exclusively from `@pel/shared` (`PEL_TOKENS`).

2. **Unidirectional Dependency Topology**
   - `packages/shared` ← `packages/db` ← (`apps/agent-server`, `apps/web`); `packages/graph-engine` (0 runtime deps, 100% domain-free) ← (`apps/agent-server`, `apps/web`). No circular imports.
   - `packages/graph-engine` MUST NEVER import `react`, `react-dom`, `next`, `@pel/shared`, or any DOM UI framework or domain terminology (see `.agent/rules/graph-engine-boundary.md` and `docs/ADR/001-graph-engine-decoupling.md`).

3. **Database & AI Retrieval Baseline**
   - PostgreSQL 16 + `pgvector` + Drizzle ORM with fixed **`vector(1024)`** embeddings (`BAAI/bge-m3` / `text-embedding-v4`). NEVER pass an explicit `dimensions` parameter to Embedding API calls.
   - Chinese full-text search uses Node.js `Intl.Segmenter('zh-CN', { granularity: 'word' })` + PostgreSQL `simple` dictionary.

4. **Type Safety & Verification**
   - **Globally forbid `any`** (enforced by Biome `noExplicitAny: "error"`). Use `unknown` with type guards or Zod schemas instead.
   - Inherit `tsconfig.base.json` (`strict: true`, `noUncheckedIndexedAccess: true`). Ensure `pnpm lint`, `pnpm typecheck`, `pnpm test`, and `pnpm build` pass before completing work.
