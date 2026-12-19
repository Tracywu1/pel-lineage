# PEL 国内高清定妆照本地导入收件箱（Avatars Inbox）

将任意官方高清定妆照（`.png` / `.jpg` / `.jpeg` / `.webp`）直接拖入本目录，命名支持以下任意一种：

- 选手现用 ID：`白小纯.jpg`、`诚c.png`、`Paraboy.jpg`
- 选手中文实名：`陈礼根.jpg`、`朱伯丞.png`
- 数据库 `playerId`：`p_xc_207f5c1d.jpg`

放入后执行：

```powershell
pnpm avatars:cn
```

脚本会自动：

1. 校验图片魔数（防止误存 HTML/损坏文件）；
2. 规范命名并复制到 `apps/web/public/avatars/players/<playerId>.<ext>`，自动清理旧后缀（例如用国内高清 `.jpg` 覆盖旧 Liquipedia `.png`）；
3. 标记为最高优先级 `manual_inbox`（后续运行 Liquipedia 兜底脚本不会覆盖）；
4. 同步写入 PostgreSQL `players.avatar_url`，且重跑 `pnpm db:seed` 永久生效。
