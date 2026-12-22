# ADR-001: `@pel/graph-engine` 领域无关解耦、零拷贝物理同步与离屏分层渲染架构

> **状态**：已采纳（Accepted）  
> **日期**：2026-04-01  
> **关联范围**：`packages/graph-engine`、`apps/web/src/adapters/pel-graph-adapter.ts`、`apps/web/src/app/benchmark/`、`apps/agent-server/src/teammate-service.ts`

---

## 1. 背景与问题陈述

在重构之前，`packages/graph-engine` 虽已做到不依赖 React/Next.js，但仍与 PEL 电竞领域强耦合：

1. **包边界倒挂**：`packages/graph-engine/package.json` 直接依赖 `@pel/shared`，在源码中消费了 `TransferGraphResponse`、`TeammateGraphResponse`、`PEL_TOKENS` 与业务枚举（`isTopBid`、`seasonCode`、`franchiseId`、`playerId`）。
2. **渲染与业务硬编码耦合**：大量转会图谱过滤逻辑、俱乐部泳道样式、标王橙红高亮、`#0D0F12` / `#94A3B8` 三层聚焦态与选手头像缩写规则分散在 `apps/web` 与引擎内部，引擎无法脱离 PEL 后端独立复用或独立打包发布。
3. **万级节点/边规模下的性能瓶颈**：
   - 力导向 Worker 每次迭代通过结构化克隆或频繁分配数组回传坐标，导致主线程 GC 抖动与 Long Task；
   - 渲染未做静态层/背景层/交互高亮层分离，鼠标悬停或切换单笔焦点时需全量重绘 500–30,000 条边；
   - 曲线拾取缺乏分段包围盒裁剪与高精度求根，在密集边场景下命中性能与精度难以兼顾。

---

## 2. 架构决策

### 2.1 严格单向拓扑与 100% 领域无关边界

将 `packages/graph-engine` 彻底从 `@pel/shared` 剥离，成为**零运行时依赖（0 dependencies）**的纯 TypeScript 通用图谱内核，支持 ESM / CJS / `.d.ts` 独立打包（`tsup`，`"sideEffects": false`）：

```text
packages/shared        packages/graph-engine (0 runtime deps, domain-free)
       ▲                         ▲
       │                         │
packages/db                      │
       ▲                         │
       └──────────┬──────────────┘
                  │
        ┌─────────┴──────────┐
        │                    │
 apps/agent-server        apps/web (via adapters/pel-graph-adapter.ts)
```

- **强制防回退护栏**：在 `.agent/rules/graph-engine-boundary.md` 与 `.agent/workflows/verify-decoupling.md` 中固化 4 条自动门禁：
  1. 领域词零命中扫描（`pel|club|player|season|transfer|roster|franchise|topBid|esports` 在 `packages/graph-engine/src` 中必须 0 命中）；
  2. `packages/graph-engine/package.json` 零 `react` / `next` / `@pel/*` 依赖与 `sideEffects: false` 校验；
  3. 引擎独立 Vitest 覆盖率（实测 **90.52% Lines / 95.31% Functions**，高于 85% 门禁）+ `tsc` + `tsup` 构建；
  4. 全仓 `pnpm biome check .` + `typecheck` + `build`。

### 2.2 最小泛型契约与 `StyleResolver` 注入（选型权衡）

| 方案                                                       | 优点                                                                                                     | 缺点                                                                  | 决策     |
| :--------------------------------------------------------- | :------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------- | :------- |
| **A. `AbstractFactory` + 多层类继承体系**                  | 传统 OOP 扩展清晰                                                                                        | 样板代码膨胀、与 Canvas2D 逐帧热路径背道而驰、Tree-shaking 不友好     | 拒绝     |
| **B. 纯函数 + 泛型 `metadata` + `StyleResolver` 策略回调** | 零继承深度、类型全推导（零 `any`）、支持 `sideEffects: false` 精准裁剪、PEL 业务可集中收口到单个 Adapter | 调用方需提供一个无副作用的 `getBackgroundCacheSignature` 辅助缓存失效 | **采纳** |

核心泛型接口收口于 `packages/graph-engine/src/types.ts`：

- **Timeline 图谱**：`TimelineGraphData<TLaneMeta, TColumnMeta, TEdgeMeta>` + `TimelineStyleResolver<TLaneMeta, TColumnMeta, TEdgeMeta, TInteraction>` + `TimelineCanvasRenderer`；
- **Force 图谱**：`ForceGraphData<TNodeMeta, TEdgeMeta>` + `ForceStyleResolver<TNodeMeta, TEdgeMeta, TInteraction>` + `ForceCanvasRenderer`；
- **业务收口层**：全部 PEL 语义映射、V2 浅冷灰 PEN 切角配色（消费 `@pel/shared` 的 `PEL_TOKENS`）、纯跨队空泳道过滤、`#0D0F12` / `#94A3B8` / `#FF451A` 三层高亮、左侧 `出/入` 标识派生、核心居中锚点与六度队友 BFS 最短路径样式全部收口于 `apps/web/src/adapters/pel-graph-adapter.ts`。

---

## 3. 核心性能优化设计

### 3.1 `Float32Array` + `Transferable` 双缓冲 Ping-Pong 零拷贝协议

为彻底消除万级节点力导向模拟时的结构化克隆与 GC 压力，引擎在 `packages/graph-engine/src/force-worker-protocol.ts` 与 `force-layout.ts` 中实现三项协同升级：

1. **Packed TypedArray 初始化**：节点半径/簇索引/锚点标志及边起点/终点/权重在主线程打包为 `Float32Array` / `Int32Array` / `Uint8Array` / `Uint32Array`，连同 2 块定长 `Float32Array(nodeCount * 2)` 位置缓冲一次性 `Transferable` 移交 Worker。
2. **双缓冲 Ping-Pong 所有权流转**：Worker 将每批迭代坐标写入空闲 `Float32Array` 后以 `Transferable` 零拷贝移交主线程；主线程 `DoubleBufferSwapper` 接管最新帧并将上一帧不再使用的 `ArrayBuffer` 立刻 `recycle` 归还给 Worker 循环复用，稳定后堆内存分配趋近于零。
3. **扁平 SoA Barnes-Hut 四叉树与零分配开放寻址空间哈希**：在 `ForceSimulation` 内部使用扁平 `Float32Array` / `Int32Array` 存储 Barnes-Hut 节点质量/质心/子节点指针，并将碰撞检测重写为基于数值键的开放寻址空间哈希表，消除热循环中的临时对象与字符串键分配。

```mermaid
sequenceDiagram
    participant Main as "Main Thread (DoubleBufferSwapper)"
    participant Worker as "Force Layout Worker (SoA Barnes-Hut)"

    Main->>Worker: init (packed TypedArrays + Buffer A + Buffer B via Transferable)
    Note over Worker: Prewarm ticks -> write coordinates into Buffer A
    Worker->>Main: tick (generation, positions: Buffer A [transferred])
    Note over Main: Render frame with Buffer A (zero copy)
    Note over Worker: Next batch -> write coordinates into Buffer B
    Worker->>Main: tick (generation, positions: Buffer B [transferred])
    Main->>Worker: recycle (Buffer A [transferred back])
    Note over Main,Worker: Ping-Pong zero-copy ownership loop until settled
```

### 3.2 Canvas2D 离屏三层缓存与四叉树包围盒贝塞尔拾取

在 `packages/graph-engine/src/offscreen-layers.ts`、`timeline-renderer.ts` 与 `force-renderer.ts` 中实现三层离屏合成管线：

| 图层                           | 承载内容                                          | 缓存键失效条件                                         | 交互收益                                         |
| :----------------------------- | :------------------------------------------------ | :----------------------------------------------------- | :----------------------------------------------- |
| **Layer 0（静态底图/标尺层）** | 背景网格、泳道基准线、列高亮带                    | `viewport + dpr + camera + hoverColumn/selectedColumn` | 相机静止时 100% 命中，单次 `drawImage` 复用      |
| **Layer 1（背景图谱层）**      | 全部非聚焦背景边、淡化节点/轨迹                   | `viewport + dpr + camera + dataVersion + bgSignature`  | 悬停/切换焦点/拖拽浮卡时免重绘数千至上万条背景边 |
| **Layer 2（顶层交互高亮层）**  | 聚焦节点/边、三层高亮曲线、BFS 最短路径、避让标签 | 每帧按需直绘主画布                                     | 仅绘制少量前景元素，保持交互即时响应             |

**三阶段贝塞尔曲线快速拾取**（`packages/graph-engine/src/bezier.ts`）：

1. **粗筛**：通过 `Quadtree` 以世界坐标指针容差盒检索相交的曲线条目；
2. **中筛**：利用 De Casteljau 算法在 $t = 0.5$ 处将三次贝塞尔曲线拆分为左右半段，分别以紧凑半段 AABB 裁剪掉未命中的半曲线；
3. **精算**：在剩余半段上先均匀采样定位最近候选参数 $t_0$，再执行单步 Newton-Raphson 迭代精确收敛距离平方，兼顾万级边拾取速度与像素级精度。

---

## 4. 实测 Benchmark 数据

测试环境：本地 Next.js 开发构建，桌面视口 `1440×900`，路由 `/benchmark`（100% 领域无关合成生成器，零后端 / 零 PEL 数据依赖），通过自动化浏览器代理执行「4 秒两阶段压测」（前 45% 闭环轨道平移验证四叉树视口裁剪，后 55% 静态相机高频切换聚焦验证 L0/L1 离屏分层缓存）。

### 4.1 10,000 节点 / 30,000 边 ForceGraph 对比实测

| 指标                              | 全优化开启（四叉树 + 离屏缓存 + Worker 零拷贝）  | 基线全关闭（无裁剪 + 无离屏缓存 + 主线程同步） | 优化收益                                 |
| :-------------------------------- | :----------------------------------------------- | :--------------------------------------------- | :--------------------------------------- |
| **规模**                          | `10,000N / 30,000E`                              | `10,000N / 30,000E`                            | 同构对比                                 |
| **渲染耗时 Avg / P95**            | `13.06 / 23.70 ms`（稳态刷新 `9.07 / 10.40 ms`） | `35.45 / 53.20 ms`                             | **Avg 提速 2.7×~3.9×，P95 下降 55%~80%** |
| **Long Task (>50ms)**             | **`0 次 · 0 ms`**                                | `5 次 · 2,006 ms`（物理迭代期高达 `49 次`）    | **主线程长任务消除 100%**                |
| **视口裁剪可见节点 / 边**         | `287 / 3,535`（核心视口 `2,248 / 12,317`）       | `10,000 / 30,000`                              | **剔除 77%~97% 视口外节点与 59%~88% 边** |
| **L0 / L1 离屏缓存命中率**        | **`40% / 40%`**（两阶段混合；静态聚焦阶段 >90%） | `0% / 0%`                                      | 交互高亮切换免全量重绘                   |
| **Worker 零拷贝帧 / Buffer 归还** | **`78 / 77`**                                    | `0 / 0`                                        | 物理计算完全离主线程，Buffer 循环复用    |
| **JS Heap 内存**                  | `53.1 – 54.0 MB`（持续压测 `84.1 MB`）           | `58.3 MB`（持续压测 `123.5 MB`）               | 持续压测堆内存节省 ~32%                  |
| **Browser Console 错误**          | `0`                                              | `0`                                            | 零报错                                   |

### 4.2 30,000 边 TimelineGraph 压测与核心包质量指标

| 维度                                   | 实测结果                                                                                                                                            | 门禁要求         |
| :------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------- |
| **30k TimelineGraph（60L / 30,000E）** | 稳态 `60 FPS`，渲染 `31.02 / 44.10 ms`，Long Task `0 次 · 0 ms`，可见边裁剪至 `17,758 / 30,000`，L0/L1 命中 `38% / 25%`                             | 流畅无报错       |
| **引擎单测覆盖率（Vitest V8）**        | **90.52% Lines / 90.52% Statements / 95.31% Functions**（15 个测试文件、51 个用例全绿）                                                             | ≥ 85%            |
| **独立构建产物（tsup）**               | `dist/index.js` (ESM) + `dist/index.cjs` (CJS) + `dist/index.d.ts` + `dist/index.d.cts`，`"sideEffects": false`                                     | 零依赖可独立打包 |
| **PEL 双图谱防回归验收**               | 转会图谱（459 笔 / 39 队，空泳道过滤、标尺快筛、`#0D0F12` 三层高亮、左侧 `出/入`、可拖拽浮卡）与队友图谱（237 人 / 904 边、BFS 最短路径）全部零回归 | 零视觉与交互回归 |

---

## 5. 重构中定位并修复的真实边界 Bug

1. **TypeScript 5.8 `Float32Array<ArrayBufferLike>` 与 `Transferable` 类型收紧**：
   - _现象_：TypeScript 5.8 将默认 `Float32Array` 泛型参数默认为 `ArrayBufferLike`（含 `SharedArrayBuffer`），导致将 `positions.buffer` 传入 `Transferable[]` 时报 `TS2322`。
   - _修复_：在 `ForceWorkerOutMessage` 与 `DoubleBufferSwapper` 中显式收紧为 `Float32Array<ArrayBuffer>`，并确保所有后备缓冲均通过 `new Float32Array(new ArrayBuffer(byteLength))` 分配。
2. **领域词门禁命中 Web Worker `transfer` 参数名**：
   - _现象_：Gate 1 领域词正则 `\b(...|transfer|...)\b` 在 `force-worker-protocol.ts` 的 `postMessage(msg, transfer?: Transferable[])` 中误报命中。
   - _修复_：将参数与注释统一语义化为 `transferables?: Transferable[]` 与 `"zero-copy handoff"`，在保留浏览器原生 `Transferable` 类型的同时实现严格 0 命中。
3. **`getBackgroundCacheSignature` 过度细分导致 L1 缓存失效（浏览器实测捕获）**：
   - _现象_：首轮 `/benchmark` 浏览器压测显示 `L0 / L1 缓存命中: 0% / 0%`。排查发现压测页的 `getBackgroundCacheSignature` 拼接了当前 `focusedNodeId`，导致高频切换焦点节点时每帧都在重建相同的淡化背景层。
   - _修复_：收口为仅反映背景视觉状态的二态签名（`dimmed` / `idle`），重新压测后 L0/L1 命中率立刻跃升至 `40% / 40%`，Long Task 归零。
4. **10k 力导向收敛后未二次构图导致视野偏移（浏览器实测捕获）**：
   - _现象_：万级节点仅在首批 6 次 prewarm 帧触发 `fitAll`，物理完全展开收敛后节点群超出初始视野范围。
   - _修复_：在 `msg.settled` 时补触发一次自动居中适配，使收敛后的万级拓扑完整居中展示。
5. **Windows 下 `vitest` 与 `@vitest/coverage-v8` 版本/盘符大小写错配**：
   - _现象_：跨次版本安装 `@vitest/coverage-v8@^3.1.0` 搭配 `vitest@3.2.7` 时，Windows 小写盘符路径触发每文件双重统计（正常行 + 0% 幽灵条目），覆盖率被腰斩至 35.92%。
   - _修复_：精确锁定 `@vitest/coverage-v8@3.2.7` 与 `vitest` 同版本，覆盖率恢复真实 V8 统计（90.52%）。
6. **React `useEffect` 依赖项导致切换渲染优化开关时意外重建 Worker**：
   - _现象_：若将 `enableOptimization` / `enableOffscreenCache` 放入挂载 Effect 依赖，每次 A/B 切换都会销毁并重启 10k 物理 Worker。
   - _修复_：挂载期通过 `optFlagsRef` 读取初值，运行时切换仅调用 `renderer.setEnableOptimization(...)` / `renderer.setEnableOffscreenCache(...)` 原地生效。

---

## 6. 后续演进建议

- 当未来节点规模继续扩展至 50,000+ 边或需要更复杂的着色特效时，可在保留当前 `StyleResolver` 契约的前提下为 `@pel/graph-engine` 增补可选的 WebGL2 / WebGPU Renderer 后端；
- 可在 CI 中直接引入 `.agent/workflows/verify-decoupling.md` 的四项门禁，确保 `packages/graph-engine` 永久保持零领域污染与独立可发布状态。
