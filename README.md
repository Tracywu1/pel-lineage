# PEL Lineage — 和平精英职业联赛转会谱系与 AI 电竞史官探索器

面向和平精英职业联赛（PEL, 2021 S1 — 2026 夏）的**全屏交互式转会谱系与队友关系图谱应用**，内置**100% 领域无关的高性能 Canvas2D 图谱引擎（`@pel/graph-engine`）**与零后端依赖的万级节点合成压测沙盒（`/benchmark`）。

---

## 核心特性

- **V2 浅冷灰 PEN 切角赛场视觉**：100% 全屏开放画布、Canvas2D + DOM 混合渲染（左侧 `20×20px` 全彩战队队标泳道牌、聚焦态墨黑强化与非关联泳道 `opacity: 0.32` + `grayscale(75%)` 控噪、底部按需 `Cmd+K` 指令条）。
- **转会流动图谱（Timeline Graph）**：
  - 加权 Barycenter 泳道重排与边交叉最小化；
  - 纯跨队空泳道过滤、顶部赛季标尺快筛、俱乐部/赛季多选；
  - 单笔转会 `#0D0F12` / `#94A3B8` / `#FF451A` 三层高亮、左侧 `出/入` 标识与可拖拽切角详情浮卡；
  - 三阶段贝塞尔快速拾取（四叉树粗筛 + De Casteljau 半段 AABB 裁剪 + Newton-Raphson 精算）。
- **队友关系图谱（Force Graph）**：
  - 确定性 Barnes-Hut 四叉树斥力 + 零分配开放寻址空间哈希碰撞模拟；
  - Web Worker `Float32Array` + `Transferable` 双缓冲 Ping-Pong 零拷贝坐标同步；
  - 选手六度关系 BFS 最短路径探针（同跳数按共事赛季总权重择优）与画布共事微标签。
- **独立万级节点合成压测沙盒（`/benchmark`）**：
  - 零后端 / 零业务数据依赖，支持 `1k / 5k / 10k` ForceGraph 与 `1k / 5k / 30k` TimelineGraph 一键切换；
  - 支持运行时 A/B 开关（四叉树视口裁剪、三层离屏缓存、Worker 零拷贝）与实时 FPS、单帧 Avg/P95 耗时、Long Task、JS Heap、缓存命中率与 Buffer 归还计数遥测。
- **PostgreSQL 16 + `pgvector(1024)` 混合检索基线**：采用 Node.js 原生 `Intl.Segmenter('zh-CN')` 中文分词 + PostgreSQL `simple` 全文检索与 `vector(1024)` 向量检索融合。

---

## Monorepo 架构拓扑

项目采用 `pnpm workspace` + `Turborepo` 管理，依赖方向严格单向：

```text
packages/shared        packages/graph-engine (0 runtime deps, 100% domain-free)
       ▲                         ▲
       │                         │
packages/db                      │
       ▲                         │
       └──────────┬──────────────┘
                  │
        ┌─────────┴──────────┐
        │                    │
 apps/agent-server        apps/web (adapters/pel-graph-adapter.ts)
```

| 目录                                             | 职责说明                                                                                                                                              |
| :----------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`apps/web`](apps/web)                           | Next.js 15 前端应用（转会图谱、队友关系图谱、选手/战队档案、`/benchmark` 万级合成压测页，PEL 业务规则集中收口于 `src/adapters/pel-graph-adapter.ts`） |
| [`apps/agent-server`](apps/agent-server)         | Hono API 与 AI 检索服务（图谱接口、六度路径查询、历史语料检索）                                                                                       |
| [`packages/graph-engine`](packages/graph-engine) | 100% 领域无关、框架无关的纯 TypeScript Canvas2D 图谱引擎（ESM + CJS + `.d.ts`，`sideEffects: false`，Vitest V8 覆盖率 90.52%）                        |
| [`packages/db`](packages/db)                     | PostgreSQL 16 + `pgvector(1024)` + Drizzle ORM Schema 与查询层                                                                                        |
| [`packages/shared`](packages/shared)             | 共享 Zod Schema、API 契约与 V2 Design Token 单一数据源（`PEL_TOKENS`）                                                                                |
| [`scripts/etl`](scripts/etl)                     | Liquipedia / 官方数据幂等清洗与入库管道                                                                                                               |
| [`docs`](docs)                                   | 架构基线、量化压测报告与架构决策记录（ADR）                                                                                                           |

---

## 万级压测实测数据（`/benchmark` · 10,000N / 30,000E）

| 指标                       | 全优化开启（四叉树 + 离屏缓存 + Worker 零拷贝）  | 基线全关闭（无裁剪 + 无缓存 + 主线程同步） |
| :------------------------- | :----------------------------------------------- | :----------------------------------------- |
| **渲染耗时 Avg / P95**     | **`13.06 / 23.70 ms`**（稳态 `9.07 / 10.40 ms`） | `35.45 / 53.20 ms`                         |
| **Long Task (>50ms)**      | **`0 次 · 0 ms`**                                | `5 次 · 2,006 ms`（物理期高达 `49 次`）    |
| **视口可见节点 / 边**      | `287 / 3,535`（核心区 `2,248 / 12,317`）         | `10,000 / 30,000`                          |
| **L0 / L1 离屏缓存命中**   | **`40% / 40%`**（静态聚焦阶段 >90%）             | `0% / 0%`                                  |
| **Worker 零拷贝帧 / 归还** | **`78 / 77`**                                    | `0 / 0`                                    |

更多实测细节与架构权衡见 [`docs/ADR/001-graph-engine-decoupling.md`](docs/ADR/001-graph-engine-decoupling.md) 与 [`docs/BENCHMARK.md`](docs/BENCHMARK.md)。

---

## 快速开始

### 1. 环境准备

- Node.js `>= 20`（推荐 `22`）
- `pnpm` `10.x`
- Docker（仅运行完整数据库与后端服务时需要；单独访问 `/benchmark` 无需数据库）

### 2. 安装依赖与启动

```bash
# 安装全仓依赖
pnpm install

# 如需仅体验零后端依赖的万级图谱压测沙盒（http://localhost:3000/benchmark）
pnpm --filter @pel/web dev
```

如需启动完整的 PEL 图谱与数据库：

```bash
# 1. 复制环境变量模板并按需填写
cp .env.example .env

# 2. 启动本地 PostgreSQL 16 + pgvector
docker compose up -d

# 3. 推送表结构并执行幂等数据入库
pnpm db:push
pnpm db:seed

# 4. 启动前后端开发服务
pnpm dev
```

---

## 常用质量门禁命令

```bash
pnpm lint          # Biome 代码检查与格式校验（全局禁用 any）
pnpm typecheck     # 全仓 TypeScript strict 类型检查
pnpm test          # 全仓 Vitest 单元测试（含 ETL 解析测试）
pnpm build         # Turborepo 全仓产物构建（含 @pel/graph-engine ESM/CJS）

# 单独验证 @pel/graph-engine 覆盖率（门禁 >= 85%）
pnpm --filter @pel/graph-engine test:coverage
```

---

## 核心文档

- 架构基线：[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- 架构决策记录（引擎解耦与性能优化）：[`docs/ADR/001-graph-engine-decoupling.md`](docs/ADR/001-graph-engine-decoupling.md)
- 性能压测报告：[`docs/BENCHMARK.md`](docs/BENCHMARK.md)
- 图谱引擎独立说明：[`packages/graph-engine/README.md`](packages/graph-engine/README.md)
- 引擎解耦边界规则与门禁：[`graph-engine-boundary.md`](.agent/rules/graph-engine-boundary.md)、[`verify-decoupling.md`](.agent/workflows/verify-decoupling.md)
