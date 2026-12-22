# Verify Graph Engine Decoupling Workflow

> 自动验收 `packages/graph-engine` 领域解耦边界、依赖纯净性、独立构建单测与全仓质量门禁。

每次完成 `packages/graph-engine` 重构或适配层变更后，按以下顺序执行 4 条自动验收门禁；任一门禁失败即视为验收不通过。

## Gate 1: 领域词零命中扫描

确认 `packages/graph-engine/src` 下的源码、类型、注释与单测中完全不包含任何 PEL/电竞领域词（要求 **0 命中**，退出码非 0 且无任何输出）：

```bash
rg -i "\b(pel|club|player|season|transfer|roster|franchise|topBid|esports)\b" packages/graph-engine/src
```

若在未安装 `rg` 的 Windows PowerShell 环境中运行，可使用以下等效检查（同样要求输出 `PASS: 0 domain hits`）：

```powershell
node -e "const fs=require('fs'),path=require('path');const re=/\b(pel|club|player|season|transfer|roster|franchise|topBid|esports)\b/i;const hits=[];function walk(d){for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);if(e.isDirectory())walk(p);else if(/\.(ts|tsx|js|mjs|cjs)$/.test(e.name)){fs.readFileSync(p,'utf8').split(/\r?\n/).forEach((l,i)=>{if(re.test(l))hits.push(p+':'+(i+1)+': '+l.trim());});}}}walk('packages/graph-engine/src');if(hits.length){console.error(hits.join('\n'));process.exit(1);}console.log('PASS: 0 domain hits');"
```

## Gate 2: `packages/graph-engine/package.json` 依赖纯净性检查

校验 `packages/graph-engine/package.json` 中的 `dependencies`、`peerDependencies` 与 `devDependencies` 均不含 `react`、`react-dom`、`next` 及任何 `@pel/*` 业务包：

```bash
node -e "const pkg = JSON.parse(require('fs').readFileSync('packages/graph-engine/package.json', 'utf8')); const allDeps = Object.keys({ ...pkg.dependencies, ...pkg.peerDependencies, ...pkg.devDependencies }); const forbidden = allDeps.filter((d) => /^(react|react-dom|next)$/.test(d) || d.startsWith('@pel/')); if (forbidden.length > 0) { console.error('FAIL: Forbidden dependencies in graph-engine:', forbidden); process.exit(1); } console.log('PASS: graph-engine dependencies are clean:', allDeps);"
```

## Gate 3: 引擎独立单测与打包构建

在 `packages/graph-engine` 包内独立执行 Vitest 单元测试与 tsup 打包构建（含 `.d.ts` 生成与类型检查）：

```bash
pnpm --dir packages/graph-engine test
pnpm --dir packages/graph-engine typecheck
pnpm --dir packages/graph-engine build
```

## Gate 4: 全仓质量门禁（Biome + Typecheck + Build）

在仓库根目录执行 Biome 静态检查与全仓类型校验、全仓构建，确保零 `any`、零类型错误且全仓可完整构建：

```bash
pnpm biome check .
pnpm typecheck
pnpm build
```
