# PEL Lineage Liquipedia ETL 入库汇总报告

- **生成时间**：`2026-12-13T16:35:36.936Z`
- **拉取统计**：本次网络请求 `0` 次，缓存命中 `126` 次
- **覆盖范围**：精确 `14` 个官方 PEL 赛季（2021 S1 — 2026 夏），PEL 战队页 `39` 页（缺失 `5` 页），月度转会页 `72` 页（共扫描 `13616` 条 `{{Transfer Row}}`）
- **转会费补充管道**：选手页官方补抓 `0` 条，`community-fees.json` 媒报回填 `188` 条
- **缺失战队页**：`Crab Esports`, `ETK-Sports`, `YQL`, `Give Me Five`, `LGE`

## 1. 数据库 7 张核心表入库统计

| 数据表 | 语义说明 | 行数 |
| :--- | :--- | :---: |
| `franchises` | PEL 俱乐部席位实体 | 39 |
| `team_identities` | 赛季身份、主场城市标签与夺冠标记 | 322 |
| `players` | 选手/教练/经理实体 | 554 |
| `player_aliases` | 多别名消歧索引 | 1642 |
| `transfers` | 有向转会与状态变更边 | 1333 |
| `season_rosters` | 赛季大名单快照（队友共事图） | 2165 |
| `esports_docs` | 中文预分词 RAG 语料 | 357 |

## 2. 转会费回填与标王统计

- **含真实转会费记录数（`fee_cny IS NOT NULL`）**：`276`（官方 `88` / 媒报 `188`）
- **自动标记标王记录数（`is_top_bid = true`）**：`16`

| 日期 | 赛季 | 选手 | 目的俱乐部 | 转会费 | 来源 |
| :--- | :--- | :--- | :---: | :---: | :---: |
| 2021-01-13 | 2021 S1 | 诚c | LGD | ¥1,178万 | `official` |
| 2021-07-16 | 2021 S3 | 大泉 | WBG | ¥661万 | `official` |
| 2021-10-08 | 2021 S4 | 舒寒 | Q9 | ¥573万 | `community_reported` |
| 2022-01-26 | 2022 春 | FlowerC | RSG | ¥441万 | `official` |
| 2022-06-06 | 2022 夏 | Suk | TEC | ¥534万 | `official` |
| 2023-01-12 | 2023 春 | Suk | WBG | ¥546万 | `official` |
| 2023-05-21 | 2023 夏 | 77H | Wolves | ¥353万 | `community_reported` |
| 2024-01-18 | 2024 春 | 诚c | AG | ¥881万 | `community_reported` |
| 2024-06-24 | 2024 秋 | 吒宝 | KSG | ¥771万 | `community_reported` |
| 2025-01-13 | 2025 春 | 98k | VS | ¥331万 | `community_reported` |
| 2025-01-13 | 2025 春 | 北陌 | VS | ¥331万 | `community_reported` |
| 2025-06-15 | 2025 夏 | SuKi | RW | ¥463万 | `community_reported` |
| 2026-01-11 | 2026 春 | 花花 | AG | ¥400万 | `community_reported` |
| 2026-05-18 | 2026 夏 | 龙崽 | JDG | 未公开（认证标王） | `undisclosed` |
| 2026-05-18 | 2026 夏 | 苏楠 | KONE | 未公开（认证标王） | `undisclosed` |
| 2026-05-18 | 2026 夏 | SuKi | WBG | 未公开（认证标王） | `undisclosed` |

## 3. 未匹配异常战队缩写 Top 15（出现在 PEL 关联转会行中）

| 排名 | 原始缩写/名称 | 出现次数 |
| :---: | :--- | :---: |
| 1 | `a pure competitor` | 10 |
| 2 | `马家班` | 8 |
| 3 | `nova na` | 5 |
| 4 | `nova esports na` | 5 |
| 5 | `marvel gaming` | 4 |
| 6 | `xingyue esports` | 3 |
| 7 | `tcg` | 2 |
| 8 | `distinct xanadu` | 2 |
| 9 | `agfox black` | 2 |
| 10 | `hyk1` | 2 |
| 11 | `teampai.n` | 2 |
| 12 | `tong jia bao youth` | 2 |
| 13 | `good luck` | 2 |
| 14 | `treasure ship gaming` | 2 |
| 15 | `nwg esports` | 2 |
