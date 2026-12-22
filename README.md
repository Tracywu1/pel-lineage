<div align="center">

# PEL Lineage

**和平精英职业联赛（PEL）交互式转会谱系与队友关系图谱探索器**

覆盖 **2021 S1 — 2026 夏** 14 届官方赛事 · **39 支俱乐部** · **459 笔跨队转会** · **904+ 条选手共事关系**  
内置 **100% 领域无关、零运行时依赖的 Canvas2D 高性能图谱引擎（`@pel/graph-engine`）**

[![CI](https://github.com/Tracywu1/pel-lineage/actions/workflows/ci.yml/badge.svg)](https://github.com/Tracywu1/pel-lineage/actions/workflows/ci.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-Strict%20%7C%20Zero%20any-3178C6)
![Next.js](https://img.shields.io/badge/Next.js-15-0D0F12)
![Engine Coverage](https://img.shields.io/badge/%40pel%2Fgraph--engine-90.5%25%20V8%20Coverage-15803D)
![Zero Runtime Deps](https://img.shields.io/badge/Engine%20Deps-0%20runtime%20deps-FF451A)

</div>

![PEL Lineage 转会流动图谱全景](docs/images/01-transfer-timeline.png)

---

## 产品功能一览

### 1. 全屏转会流动图谱（Timeline Lineage Graph）

以「浅冷灰赛场画布 + 全彩 `20×20px` 战队队标泳道牌」呈现跨越 6 年、14 届官方赛季的 PEL 跨队人员流动全景：

- **自动降噪与交叉最小化**：加权 Barycenter 算法重排俱乐部泳道顺序（同窗跨队交叉数降低 **19.89%**），支持动态隐藏空泳道；
- **多维即时筛选**：支持点击顶部赛季标尺快筛、赛季/俱乐部多选组合、「仅看标王」过滤与底部 `Cmd+K` 选手/俱乐部多别名检索；
- **三层聚焦高亮与可拖拽切角浮卡**：选中任意选手或单笔转会后，当前主曲线以 `#0D0F12` 墨黑加粗、同选手历史轨迹为 `#94A3B8` 次级线、非关联泳道平滑压暗控噪（`opacity: 0.32` + `grayscale(75%)`），左侧同步标注 `出` / `入` 俱乐部方向徽章，右上角 45° 切角浮卡支持自由拖拽与一键复位。

![单笔转会三层聚焦、左右出入标识与切角详情浮卡（雕稳健 · KONE → Tianba）](docs/images/02-transfer-focus.png)

---

### 2. 队友关系力导向图谱 & 六度关系探针（Force Graph + Weighted BFS）

基于 14 届官方 PEL 注册大名单自动构建选手无向共事关系网，在后台 Web Worker 中通过确定性 Barnes-Hut 四叉树与 `Float32Array` 双缓冲零拷贝协议实时完成排布：

- **高清人脸精灵与集群星图**：自动聚合并高亮高共事核心选手，线粗映射共事赛季数、环色映射主属俱乐部，支持自由拖拽微调与平滑聚焦；
- **六度队友 BFS 最短路径**：任选两名选手（如 `青稚 ↔ 雕稳健`），毫秒级求解最少跳数且累计共事赛季数最优的路径，在画布中以 `#FF451A` 突出连线并精准避让绘制每段共事赛季微标签。

| 队友关系图谱全景（以青稚为核心 · 237 名选手 / 904 条共事边） |   队友关系路径查询（`青稚 ↔ 雕稳健` · Tianba 2026 夏）    |
| :----------------------------------------------------------: | :-------------------------------------------------------: |
|    ![队友关系图谱总览](docs/images/03-teammate-graph.png)    | ![队友关系路径查询](docs/images/04-teammate-bfs-path.png) |

---

### 3. 选手与俱乐部 SSR 完整档案（`/players/[id]` & `/teams/[id]`）

从图谱任意浮卡一键直达结构化档案页，完整呈现选手历史 ID/别名索引、标王次数、最高转会费与带官方/媒报信源标注的职业生涯变动时间线，并支持随时一键跳回转会图谱或队友图谱定位聚焦。

![选手生涯档案页（青稚 · 张庆波 / Qzz）](docs/images/05-player-profile.png)

---

### 4. 独立万级节点合成压测沙盒（`/benchmark`）

完全脱离后端服务与 PEL 业务数据，基于 `@pel/graph-engine` 内置确定性图生成器直接验证 **10,000 节点 / 30,000 边** 规模下的浏览器端真实渲染与物理同步性能：

- 一键切换 **ForceGraph（1k / 5k / 10k）** 与 **TimelineGraph（1k / 5k / 30k）**；
- 支持运行时实时开关 A/B 对比：**四叉树视口裁剪**、**三层离屏 Canvas2D 缓存**、**Worker `Float32Array` 双缓冲零拷贝**；
- 实时遥测面板输出 **FPS、单帧渲染 Avg/P95、Long Task (>50ms)、JS Heap、视口可见裁剪数、L0/L1 缓存命中率与零拷贝 Buffer 归还计数**。

![10,000 节点 / 30,000 边独立合成压测沙盒](docs/images/06-benchmark-10k.png)

#### 10,000N / 30,000E 实测性能对比（`1440×900` 浏览器实测）

| 指标                       | 全优化开启（四叉树 + 离屏缓存 + Worker 零拷贝）  | 基线全关闭（无裁剪 + 无缓存 + 主线程同步） |
| :------------------------- | :----------------------------------------------- | :----------------------------------------- |
| **渲染耗时 Avg / P95**     | **`13.06 / 23.70 ms`**（稳态 `9.07 / 10.40 ms`） | `35.45 / 53.20 ms`                         |
| **Long Task (>50ms)**      | **`0 次 · 0 ms`**                                | `5 次 · 2,006 ms`（物理期高达 `49 次`）    |
| **视口可见节点 / 边**      | `287 / 3,535`（核心区 `1,874 / 10,752`）         | `10,000 / 30,000`                          |
| **L0 / L1 离屏缓存命中**   | **`40% / 40%`**（静态聚焦阶段 >90%）             | `0% / 0%`                                  |
| **Worker 零拷贝帧 / 归还** | **`78 / 77`**                                    | `0 / 0`                                    |

---

## 架构设计与 Monorepo 拓扑

项目采用 `pnpm workspace` + `Turborepo` 管理，依赖方向严格单向。核心图形引擎 `@pel/graph-engine` 已彻底剥离领域概念与前端框架依赖，通过泛型 `metadata` + `StyleResolver` + 回调契约供上层适配器注入业务逻辑：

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

| 目录                                             | 职责说明                                                                                                                                       |
| :----------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------- |
| [`apps/web`](apps/web)                           | Next.js 15 前端应用（转会图谱、队友关系图谱、选手/战队档案、`/benchmark` 压测页；全部 PEL 业务规则收口于 `src/adapters/pel-graph-adapter.ts`） |
| [`apps/agent-server`](apps/agent-server)         | Hono 后端 API 服务（转会/队友图谱接口、六度 BFS 最短路径、选手/战队档案与多别名检索）                                                          |
| [`packages/graph-engine`](packages/graph-engine) | 100% 领域无关、框架无关的纯 TypeScript Canvas2D 图谱引擎（ESM + CJS + `.d.ts`，`sideEffects: false`，Vitest V8 覆盖率 **90.52%**）             |
| [`packages/db`](packages/db)                     | PostgreSQL 16 + Drizzle ORM Schema 与图谱/档案查询层                                                                                           |
| [`packages/shared`](packages/shared)             | 共享 Zod Schema、API 契约与 V2 Design Token 单一数据源（`PEL_TOKENS`）                                                                         |
| [`scripts/etl`](scripts/etl)                     | Liquipedia / 官方数据幂等清洗与入库管道                                                                                                        |
| [`docs`](docs)                                   | 架构基线、量化压测报告与架构决策记录（ADR）                                                                                                    |

---

## 快速开始

### 环境要求

- Node.js `>= 20`（推荐 `22`）
- `pnpm` `10.x`
- Docker（仅启动完整数据库与后端数据时需要；**直接体验 `/benchmark` 万级压测无需数据库**）

### 方式 A：零数据库极速本地预览（默认静态快照模式）

仓库已内置完整的 PEL 静态数据快照（含 554 份选手档案、39 份俱乐部档案与双图谱数据），**无需安装 Docker 或 PostgreSQL 即可直接运行完整站点与 `/benchmark` 压测页**：

```bash
pnpm install
pnpm --filter @pel/web dev
# 打开 http://localhost:3000（完整图谱与档案）或 http://localhost:3000/benchmark（万级压测）
```

### 方式 B：免费静态部署（Cloudflare Pages / Vercel · \$0/月）

`pnpm build` 默认导出 100% 静态站点至 `apps/web/out`（预渲染全部 598 个页面，零数据库、零后端、零冷启动）：

- **Cloudflare Pages**（推荐，免费不限流量且国内访问更稳）：关联本 GitHub 仓库，填写构建命令 `pnpm turbo run build --filter=@pel/web...`、输出目录 `apps/web/out`、环境变量 `NODE_VERSION=22`；
- **Vercel**：直接导入本仓库即可自动读取 [`vercel.json`](vercel.json) 一键部署。

### 方式 C：本地连接 PostgreSQL 实时库并刷新静态快照

```bash
# 1. 安装依赖并复制环境变量模板
pnpm install
cp .env.example .env

# 2. 启动本地 PostgreSQL 16 数据库并入库最新赛季数据
docker compose up -d
pnpm db:push
pnpm db:seed

# 3. 导出最新静态 JSON 快照（提交推送后自动触发线上更新）
pnpm snapshot:export

# 如需本地开发直连 Hono API 与 PostgreSQL，可设置 NEXT_PUBLIC_DATA_SOURCE=api 后运行 pnpm dev
```

---

## 工程门禁与常用命令

```bash
pnpm lint          # Biome 代码规范与格式校验（全局零 any）
pnpm typecheck     # 全仓 TypeScript strict 类型检查
pnpm test          # 全仓 Vitest 单元测试（含图谱引擎与 ETL 解析测试）
pnpm build         # Turborepo 全仓生产构建（含 @pel/graph-engine ESM/CJS）

# 单独校验 @pel/graph-engine 单元测试覆盖率（门禁 >= 85%）
pnpm --filter @pel/graph-engine test:coverage
```

---

## 相关文档

- 架构基线：[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- 架构决策记录（引擎解耦、零拷贝协议与分层渲染）：[`docs/ADR/001-graph-engine-decoupling.md`](docs/ADR/001-graph-engine-decoupling.md)
- 量化性能压测报告：[`docs/BENCHMARK.md`](docs/BENCHMARK.md)
- 图谱引擎独立包文档：[`packages/graph-engine/README.md`](packages/graph-engine/README.md)
- 引擎解耦边界规则与自动门禁：[`graph-engine-boundary.md`](.agent/rules/graph-engine-boundary.md)、[`verify-decoupling.md`](.agent/workflows/verify-decoupling.md)
