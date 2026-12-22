# GEMINI.md — PEL Lineage AI 开发强制约束

在规划、阅读或修改任何代码前，**必须先完整阅读并严格遵守** [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)。

## 强制红线（不可违背）

1. **非目标红线与 V2 彩标视觉规范**
   - 保持 V2 浅冷灰 PEN 切角赛场风 + 全彩队标控噪，100% 全屏开放画布，AI 史官仅作底部 `Cmd+K` 指令条及按需浮窗。
   - **严禁**：暗黑运维后台风、发光霓虹效果、固定 7:3 侧边聊天栏、中国地理地图飞线（城市仅作标签字段）。
   - 渲染采用 **Canvas2D（曲线/节点/标尺/相机）+ DOM（左侧全彩 20×20px 队标泳道牌/切角详情浮卡/AI 浮窗）** 混合架构。
   - 聚焦态：关联俱乐部 100% 全彩 + 墨黑强边框；非关联泳道平滑压暗至 `opacity: 0.32` + `grayscale(75%)`。
   - 45° 切角仅限 3 处（顶部模式切换、战队泳道牌、标王详情浮卡）；**严禁 `clip-path` 与原生 `border` 混用**，必须使用双层嵌套或 SVG 描边。
   - Design Token 唯一数据源为 `@pel/shared`（`PEL_TOKENS`）。

2. **单向依赖与图谱纯净性**
   - 严格单向拓扑：`packages/shared` ← `packages/db` ← (`apps/agent-server`, `apps/web`)；`packages/graph-engine`（零运行时依赖、100% 领域无关）← (`apps/agent-server`, `apps/web`)，严禁循环引用。
   - `packages/graph-engine` **严禁引入 `react`、`react-dom`、`next`、`@pel/shared` 或任何 DOM UI 框架与领域词**（详见 `.agent/rules/graph-engine-boundary.md` 与 `docs/ADR/001-graph-engine-decoupling.md`）。

3. **数据与 AI 检索基线**
   - PostgreSQL 16 + pgvector + Drizzle ORM；向量维度锁死 **`vector(1024)`**（适配 `BAAI/bge-m3` / `text-embedding-v4`），**调用 Embedding API 严禁显式传递 `dimensions` 参数**。
   - 中文全文检索使用 Node.js 原生 `Intl.Segmenter('zh-CN', { granularity: 'word' })` + PostgreSQL `simple` 分词器。

4. **类型与质量门禁**
   - **全局严禁使用 `any`**（Biome `noExplicitAny: "error"`），类型不明时使用 `unknown` + 类型守卫 / Zod 收窄。
   - 严格遵守 `tsconfig.base.json`（`strict: true`、`noUncheckedIndexedAccess: true`），改动后保证 `pnpm lint`、`pnpm typecheck`、`pnpm test`、`pnpm build` 全部通过。
