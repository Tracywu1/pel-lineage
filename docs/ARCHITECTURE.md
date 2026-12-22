# PEL Lineage — 项目架构文档

> **文档状态**：当前架构基线（Active Baseline）  
> 所有重大架构变更（视觉规范、依赖方向、表结构域边界、向量维度或渲染引擎契约）需同步更新本文档并在 [`docs/ADR/`](ADR/) 记录架构决策（ADR）。

---

## 1. 项目定位与产品形态

- **项目名称**：《PEL（和平精英职业联赛）转会谱系与关系图谱探索器》
- **数据覆盖范围**：覆盖 **2021 S1 — 2026 夏** 官方赛事周期（14 个官方赛季大名单、39 支历史/现役俱乐部席位、300+ 名选手、450+ 条跨队转会与 2,000+ 条共事关系边）。
- **核心页面与视图**：
  - **转会流动图谱（`/`）**：100% 全屏时间轴贝塞尔谱系画布，支持纯跨队空泳道过滤、赛季/俱乐部多选、顶部标尺快筛、单笔 `#0D0F12` 三层高亮、左侧 `出/入` 标识与可拖拽切角详情浮卡；
  - **队友关系图谱（`/?view=teammates`）**：基于确定性力导向的选手共事关系网络，支持圆形头像精灵渲染、集群微调与六度队友 BFS 最短路径探针；
  - **实体档案页（`/players/[id]`、`/teams/[id]`）**：选手生涯转会轨迹与俱乐部历史阵容 SSR 档案页；
  - **万级合成压测沙盒（`/benchmark`）**：零后端 / 零 PEL 数据依赖的独立性能验证页，支持 `1k / 5k / 10k` ForceGraph 与 `1k / 5k / 30k` TimelineGraph 运行时 A/B 性能对比。

---

## 2. 视觉与架构红线（Non-Goals）

以下设计与实现模式属于**禁止项**：

1. **禁止暗黑运维后台风与霓虹外发光**：严禁采用纯黑/深灰后台面板、高饱和荧光配色、卡片/连线霓虹外发光（glow）特效或传统 B 端管理表格布局。
2. **禁止固定侧边分屏挤压画布**：严禁在桌面端常驻固定宽度（如 7:3）的侧边栏挤占主图谱视口；检索与扩展对话入口仅以底部 `Cmd+K` 指令条及按需浮窗形态呈现。
3. **禁止领域逻辑侵入图谱引擎**：严禁在 `packages/graph-engine` 内硬编码 PEL 业务字段、颜色枚举或引入任何前端 UI 框架（详见 [ADR-001](ADR/001-graph-engine-decoupling.md)）。

---

## 3. 视觉体系与混合渲染架构

### 3.1 V2 浅冷灰 PEN 切角赛场风与全彩队标控噪

- **空间布局**：主视口由浅冷灰赛场画布（`#F2F3F5`）完全占据，顶部与四周仅保留极简悬浮控件（模式切换、赛季标尺、筛选浮囊与底部 `Cmd+K` 快速检索指令条）。
- **默认态与聚焦态控噪**：
  - 默认态以浅冷灰与墨黑/高对比文字作为中性基底，突出全彩战队队标与核心转会连线；
  - 聚焦态下，关联俱乐部泳道与队标保持 **100% 全彩**并强化 **墨黑边框**；非关联泳道平滑压暗至 **`opacity: 0.32` + `filter: grayscale(75%)`**。
- **45° 切角规范**：
  - 严格限定在 **3 处核心载体**使用 45° 切角：顶部模式切换控件、左侧战队泳道牌、标王/核心详情浮卡；
  - **描边实现约束**：严禁将 CSS `clip-path` 与原生 `border` 混用，统一采用**双层嵌套容器（外层描边背景 + 内层 `1px` inset 切角内容区）**或 SVG 描边实现完整闭环斜边描边；
  - **Design Token 单一数据源**：全部配色、几何尺寸、切角参数与聚焦态系数定义在 [`packages/shared/src/tokens.ts`](../packages/shared/src/tokens.ts)（`PEL_TOKENS`），供 Tailwind CSS v4 与业务适配器共享。

### 3.2 Canvas2D + DOM 混合渲染与引擎加速管线

- **Canvas2D 渲染层（`@pel/graph-engine`）**：
  - **三层离屏缓存（`OffscreenLayerCache`）**：将画布拆分为 Layer 0（静态底图/网格/标尺）、Layer 1（背景轨迹与淡化节点）与 Layer 2（前景交互高亮、BFS 路径与避让标签），在悬停/切焦点时跳过背景重绘；
  - **空间索引与贝塞尔拾取**：通过四叉树执行视口裁剪与粗筛，配合 De Casteljau 半段紧凑 AABB 与单步 Newton-Raphson 精算实现高密度曲线像素级拾取；
  - **零拷贝物理同步**：力导向布局采用扁平 TypedArray SoA Barnes-Hut 四叉树与零分配空间哈希碰撞检测，通过 Web Worker `Float32Array` + `Transferable` 双缓冲 Ping-Pong 协议（`DoubleBufferSwapper`）零拷贝回传坐标。
- **DOM 交互覆盖层（`apps/web`）**：
  - 负责渲染左侧全彩 `20×20px` 战队队标泳道牌、左侧 `出/入` 方向徽章、可拖拽切角详情浮卡、路径探针面板与底部 `Cmd+K` 指令条；
  - 全部 PEL 筛选规则、样式解析器（`StyleResolver`）、连续导轨与中心锚点策略统一收口于 [`apps/web/src/adapters/pel-graph-adapter.ts`](../apps/web/src/adapters/pel-graph-adapter.ts)。

---

## 4. Monorepo 单向依赖拓扑

项目采用 `pnpm workspace` + `Turborepo` 管理，依赖流向严格单向，**严禁循环引用**（详见 [ADR-001](ADR/001-graph-engine-decoupling.md)）：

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

- **依赖方向**：`packages/shared` ← `packages/db` ← (`apps/agent-server`, `apps/web`)；`packages/graph-engine` 独立零依赖 ← (`apps/agent-server`, `apps/web`)。
- **图谱引擎纯净性铁律**：`packages/graph-engine` 保持 100% 领域无关、框架无关的纯 TypeScript 实现，**严禁引入 `react`、`react-dom`、`next`、`@pel/shared` 或任何业务包/领域词**，通过泛型 `metadata` + `StyleResolver` + 回调接口由上层 Adapter 注入业务逻辑，并以 `tsup` 独立打包输出 ESM/CJS + `.d.ts`（`"sideEffects": false`）。

---

## 5. 数据存储、服务接口与检索基线

### 5.1 关系与向量数据库（已落地 `packages/db/src/schema.ts`）

- **技术栈**：**PostgreSQL 16** + **`pgvector`** + **Drizzle ORM**。
- **核心表结构（6 张核心业务表 + 1 张混合检索语料表）**：
  1. `franchises`：俱乐部席位主体，跨更名保持连续谱系；
  2. `team_identities`：战队分赛季名称、队标、主场城市标签及冠军标记；
  3. `players`：选手/教练/经理主档案；
  4. `player_aliases`：曾用 ID、中文名、外号与归一化别名索引；
  5. `transfers`：转会、租借、自由人签约、青训提拔与标王记录；
  6. `season_rosters`：各官方赛季大名单快照（驱动队友共事图谱与六度路径）；
  7. `esports_docs`：战报、转会公告与历史词条语料表（内置 `tsvector` GIN 索引与 `vector(1024)` HNSW 余弦索引）。

### 5.2 后端 API 服务（`apps/agent-server`）

基于 Hono 提供带内存 TTL 缓存与 Zod 契约校验的只读图谱与实体检索接口：

- `GET /health`：服务健康检查；
- `GET /api/graph/transfers`：完整转会时间轴图谱数据；
- `GET /api/graph/teammates`：队友共事无向关系图谱数据；
- `GET /api/graph/teammates/path?source=&target=`：基于 `@pel/graph-engine` 泛型加权 BFS 的最短路径查询；
- `GET /api/players/:id`、`GET /api/teams/:id`：选手与俱乐部完整档案数据；
- `GET /api/entities/search?q=&limit=`：多别名模糊检索（驱动底部 `Cmd+K` 指令条）。

### 5.3 向量维度与中文混合检索基线

- **向量维度锁死**：统一固定为 **`vector(1024)`**（默认适配 `BAAI/bge-m3`，兼容 `text-embedding-v4`）；调用 OpenAI 兼容 Embedding API 时**不得显式传递 `dimensions` 参数**。
- **中文全文检索**：不依赖需编译安装的 PostgreSQL 自定义 C 分词插件，采用 **Node.js 原生 `Intl.Segmenter('zh-CN', { granularity: 'word' })`** 完成中文分词后写入 `segmented_content`，通过 PostgreSQL 生成列 `to_tsvector('simple', segmented_content)` + GIN 索引与 `pgvector` 向量检索融合。

---

## 6. 工程质量护栏

- **运行环境与跨平台一致性**：Node.js `>= 20`、`pnpm` workspace + `turbo`，根目录 [`.gitattributes`](../.gitattributes) 统一文本文件为 `LF`。
- **TypeScript 严格模式**：[`tsconfig.base.json`](../tsconfig.base.json) 全局强制 `strict: true`、`noUncheckedIndexedAccess: true`。
- **代码规范**：全仓使用 **Biome** 统一 Lint 与 Format，强制开启 `noExplicitAny: "error"`（全局禁用 `any`）。
- **引擎覆盖率与提交/CI 门禁**：
  - `@pel/graph-engine` 单元测试覆盖率门禁 `>= 85%`（当前实测 `90.52%` Lines / `95.31%` Functions）；
  - `lefthook` + `commitlint`（Conventional Commits）在本地提交前拦截违规代码与提交信息；
  - GitHub Actions CI（[`.github/workflows/ci.yml`](../.github/workflows/ci.yml)）在每次 push / PR 自动执行：**引擎解耦边界校验** → `lint` → `typecheck` → `test` → `build`。
