# PEL 转会谱系与 AI 电竞史官探索器 — 项目架构基线

> **文档状态**：已冻结基线（Frozen Baseline）  
> 所有后续工单、代码生成与设计评审必须严格遵守本文件。任何涉及视觉红线、依赖方向、表结构域边界或向量维度的重大变更，必须先在 `docs/ADR/` 新增架构决策记录（ADR）。

---

## 1. 项目定位与数据覆盖范围

- **项目名称**：《PEL（和平精英职业联赛）转会谱系与 AI 电竞史官探索器》
- **时间与数据规模**：覆盖 **2021 S1 — 2026 夏**，约 **20 支俱乐部（Franchise）**、**200+ 名选手**、**500+ 条转会记录**。
- **核心产品形态**：面向和平精英电竞赛事研究与观众探索的「全屏交互式时间轴转会谱系图谱 + 按需唤起 AI 电竞史官」应用。

---

## 2. 严禁违背的非目标红线（Non-Goals）

以下设计与实现模式属于**严格禁止项**：

1. **禁止暗黑运维后台风**：严禁采用纯黑/深灰后台面板、高饱和荧光配色或传统 B 端管理表格布局。
2. **禁止发光霓虹与固定 7:3 侧边聊天栏**：严禁给卡片/连线添加霓虹外发光（glow）特效；严禁在桌面端常驻固定宽度的 7:3 分屏聊天侧边栏挤占图谱画布。
3. **禁止中国地理地图飞线**：不做地理底图与省市飞线动画；俱乐部所属主场城市仅作为文本/标签元数据字段（例如「重庆」「深圳」）。

---

## 3. 视觉体系（V2 浅冷灰 PEN 切角赛场风 + 全彩队标控噪）

### 3.1 空间布局与交互约束

- **100% 全屏开放画布**：主视口由浅冷灰赛场画布完全占据，顶部与四周仅保留极简悬浮控件（模式切换、赛季标尺、筛选浮囊）。
- **AI 史官交互形态**：默认收起，仅作为底部 **`Cmd+K` / `Ctrl+K` 指令条**存在；触发提问后以**按需浮窗**形态展示回答与图谱联动高亮，不破坏画布完整性。

### 3.2 渲染架构：Canvas2D + DOM 混合架构

- **Canvas2D 渲染层**：负责绘制 **500+ 条转会贝塞尔曲线**、赛季/转会节点、时间标尺网格，以及 60fps 相机缩放与平移（Pan / Zoom）。
- **DOM 交互覆盖层**：负责渲染左侧 **全彩 `20×20px` 战队队标泳道牌**、悬浮切角详情浮卡（标王/选手/俱乐部）与 AI 史官浮窗，保证文字清晰度、可访问性与精准事件响应。

### 3.3 全彩队标控噪与聚焦态规则

- **默认态**：画布以浅冷灰与墨黑/高对比文字作为中性基底，控制页面色彩噪声，将视觉重心聚焦于全彩战队队标与核心转会连线。
- **聚焦态（聚焦单人或转会路径）**：
  - 关联俱乐部泳道与队标保持 **100% 全彩** 并强化 **墨黑边框**。
  - 非关联俱乐部泳道平滑压暗至 **`opacity: 0.32` + `filter: grayscale(75%)`**，避免强彩色队标分散注意力。

### 3.4 45° 切角规范与实现约束

- **严格限定 3 处使用 45° 切角**（避免满屏切角造成视觉廉价感）：
  1. 顶部模式切换控件
  2. 左侧战队泳道牌
  3. 标王 / 核心详情浮卡
- **描边实现铁律**：**严禁将 CSS `clip-path` 与原生 `border` 混用**（原生 border 会在切角斜边被裁切缺失）。必须采用 **双层嵌套容器（外层充当描边背景 + 内层 `1px` inset 切角内容区）** 或 **SVG 描边** 实现完整闭环斜边描边。
- **Design Token 单一数据源**：所有颜色、几何尺寸、切角参数与聚焦态系数统一定义在 `packages/shared/src/tokens.ts`（`PEL_TOKENS`），供 Tailwind CSS v4 与 Canvas2D 共同消费。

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
- **图谱引擎纯净性铁律**：`packages/graph-engine` 必须保持 100% 领域无关、框架无关的纯 TypeScript 实现，**严禁引入 `react`、`react-dom`、`next`、`@pel/shared` 或任何业务包/领域词**，通过泛型 `metadata` + `StyleResolver` + 回调接口由上层 Adapter 注入业务逻辑，确保其可在浏览器 Canvas2D、Web Worker 与 Node.js 单测环境中独立运行与独立打包发布（ESM/CJS + `.d.ts`，`sideEffects: false`）。

---

## 5. 数据存储与 AI 混合检索基线

### 5.1 关系与向量数据库

- **技术栈**：**PostgreSQL 16** + **`pgvector`** + **Drizzle ORM**。
- **核心表规划**（共 6 张核心业务表 + 1 张语料检索表，具体建表 Schema 待 Liquipedia 探针报告确认后在工单 #02 落地）：
  1. `franchises`（席位/俱乐部主体，跨更名保持连续谱系）
  2. `team_identities`（战队历史名称、队标、简称、主场城市标签及生效区间）
  3. `players`（选手主档案）
  4. `player_aliases`（选手曾用 ID、中文名、外号与历史别名映射）
  5. `transfers`（转会、租借、自由人签约、青训提拔、退役/复出事件）
  6. `season_rosters`（各赛季大名单快照）
  7. `esports_docs`（赛事战报、转会公告、历史词条与向量检索语料表）

### 5.2 模型接入与向量维度约束

- **向量维度锁死**：统一固定为 **`vector(1024)`**。
  - 默认适配硅基流动 `BAAI/bge-m3`，并兼容阿里千问 `text-embedding-v4`。
  - **接口调用铁律**：调用 Embedding API 时**不得显式传递 `dimensions` 参数**（由所选 1024 维模型原生输出决定，避免部分 OpenAI 兼容网关报错或截断异常）。
- **对话模型**：默认使用 DeepSeek (`deepseek-chat`)。
- **协议解耦**：LLM 与 Embedding 均通过标准 OpenAI 兼容协议（`BASE_URL` / `API_KEY` / `MODEL` 环境变量）解耦，不在业务代码中硬编码厂商私有 SDK。

### 5.3 中文全文检索方案（Hybrid Search）

- 不依赖 `zhparser` / `pg_jieba` 等需要编译安装的 PostgreSQL 自定义 C 分词插件。
- 采用 **Node.js 原生 `Intl.Segmenter('zh-CN', { granularity: 'word' })`** 在写入/查询预处理阶段完成中文分词（以空格拼接词元），再交由 PostgreSQL 内置 **`simple`** 分词配置生成 `tsvector` 并建 GIN 索引，与 `pgvector` 向量检索通过 RRF（Reciprocal Rank Fusion）融合。

---

## 6. 工程质量护栏

- **运行环境**：Node.js `>= 20`，`pnpm` workspace + `turbo`。
- **TypeScript 严格模式**：根配置 `tsconfig.base.json` 强制开启 `strict: true`、`noUncheckedIndexedAccess: true`、`noEmit: true`。
- **代码规范**：全仓使用 **Biome** 统一执行 Lint 与 Format，强制开启 `noExplicitAny: "error"`（全局禁止 `any`）。
- **提交与 CI 门禁**：`lefthook` + `commitlint`（Conventional Commits）在本地提交前拦截违规代码与提交信息；GitHub Actions CI 在 push/PR 时按序校验 `lint` → `typecheck` → `test` → `build`。
