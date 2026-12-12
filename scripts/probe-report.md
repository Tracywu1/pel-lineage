# Liquipedia PUBG Mobile / PEL 数据探针报告

- **生成时间**：`2026-12-12T21:04:51.393Z`
- **目标接口**：`https://liquipedia.net/pubgmobile/api.php`（严格仅使用 `action=query`，禁用 `action=parse`）
- **合规标识**：`User-Agent: PEL-Lineage-Research/0.1 (contact: dev@pel-lineage.local)` + `Accept-Encoding: gzip`
- **请求统计**：本次实际网络请求 `0` 次（每次间隔 ≥ 2500ms），缓存命中 `24` 次，强制刷新模式：`false`

## 1. 关键词检索命中摘要 (`action=query&list=search`)

| 检索目标 | 命中条数（抽样上限） | 前 5 条词条标题 |
| :--- | :---: | :--- |
| Portal:Transfers | 3 | `Portal:Transfers`, `Portal:Rumours`, `Portal:Teams` |
| Peacekeeper Elite League | 15 | `S-Tier Tournaments`, `Peacekeeper Elite League`, `Peacekeeper Elite League/2022/Summer`, `Peacekeeper Elite League/2021/Season 2`, `Peacekeeper Elite League/2021/Season 4` |
| Nova Esports | 8 | `Nova Esports`, `Nova Esports China`, `S-Tier Tournaments`, `Nova Esports NA`, `Coolboy` |
| Four Angry Men | 8 | `Four Angry Men`, `S-Tier Tournaments`, `Ming`, `Peacekeeper Elite League/Strongest Annihilation Squad Challenge/2026/Summer`, `SSS` |
| The Chosen | 8 | `The Chosen`, `Wyy`, `Alan (Chinese Player)`, `ZXiaoWen`, `Tian (Huang Yi)` |
| ThunderTalk | 8 | `ThunderTalk Gaming`, `Xing`, `Ajay`, `Jimmy`, `SiTing` |
| Weibo Gaming | 8 | `Weibo Gaming`, `S-Tier Tournaments`, `33z`, `Suk (Feng Shujie)`, `SuKi` |
| JD Gaming | 8 | `JD Gaming`, `Peacekeeper Elite League/Strongest Annihilation Squad Challenge/2026`, `Paraboy`, `Peacekeeper Elite League/Strongest Annihilation Squad Challenge/2026/Summer`, `Loongz` |

> **Portal:Transfers 结构发现**（来自 `Template:Transfers Navbox`）：`Portal:Transfers` 仅作为最新 50 条聚合入口（`{{Transfer List|limit=50}}`），历史转会按月存放在主命名空间 `Player Transfers/<YYYY>/<Month>`（共发现 `108` 个月度页，另有 `8` 个无来源页如 `Player Transfers/nosource/2025`）。2023–2026 示例：`Player Transfers/2026/December`, `Player Transfers/2026/November`, `Player Transfers/2026/October`, `Player Transfers/2026/September`, `Player Transfers/2026/August`, `Player Transfers/2026/July`, `Player Transfers/2026/June`, `Player Transfers/2026/May`

## 2. 已拉取原生 Wikitext 页面清单

| 类别 | 请求标题 | 规范标题（含重定向） | 状态 | 字节数 | 最新修订时间 |
| :--- | :--- | :--- | :---: | :---: | :--- |
| transfer | `Portal:Transfers` | `Portal:Transfers` | OK | 1,245 | 2026-09-25T07:26:06Z |
| transfer | `Player Transfers/2023/January` | `Player Transfers/2023/January` | OK | 63,244 | 2026-05-17T11:05:31Z |
| transfer | `Player Transfers/2023/May` | `Player Transfers/2023/May` | OK | 80,940 | 2026-08-31T17:24:44Z |
| transfer | `Player Transfers/2024/January` | `Player Transfers/2024/January` | OK | 102,878 | 2026-10-12T19:44:41Z |
| transfer | `Player Transfers/2024/May` | `Player Transfers/2024/May` | OK | 34,755 | 2026-06-25T04:55:07Z |
| transfer | `Player Transfers/2025/January` | `Player Transfers/2025/January` | OK | 67,565 | 2026-10-02T18:10:13Z |
| transfer | `Player Transfers/2025/May` | `Player Transfers/2025/May` | OK | 74,422 | 2026-10-17T13:54:21Z |
| league | `Peacekeeper Elite League` | `Peacekeeper Elite League` | OK | 1,653 | 2026-11-30T15:51:07Z |
| team | `Nova Esports` | `Nova Esports` | OK | 3,699 | 2025-10-23T06:26:33Z |
| team | `Nova Esports China` | `Nova Esports China` | OK | 5,978 | 2026-06-03T11:13:07Z |
| team | `Four Angry Men` | `Four Angry Men` | OK | 4,089 | 2026-02-03T00:48:31Z |
| team | `The Chosen` | `The Chosen` | OK | 9,715 | 2026-05-18T11:15:49Z |
| team | `ThunderTalk Gaming` | `ThunderTalk Gaming` | OK | 3,878 | 2026-05-19T01:49:22Z |
| team | `Weibo Gaming` | `Weibo Gaming` | OK | 4,018 | 2026-07-05T14:16:50Z |
| team | `JD Gaming` | `JD Gaming` | OK | 4,989 | 2026-05-18T11:17:48Z |

## 3. 目标 MediaWiki 模板统计（匹配 Transfer / Roster / Squad / Team / Player）

| 模板名 | 出现次数 | 出现页面数 | 覆盖页面（节选） |
| :--- | :---: | :---: | :--- |
| `{{Transfer Row}}` | 1560 | 6 | `Player Transfers/2023/January`, `Player Transfers/2023/May`, `Player Transfers/2024/January`, `Player Transfers/2024/May` 等 6 页 |
| `{{SquadAutoRow}}` | 153 | 6 | `Nova Esports China`, `Four Angry Men`, `The Chosen`, `ThunderTalk Gaming` 等 6 页 |
| `{{team}}` | 8 | 2 | `Nova Esports`, `Nova Esports China` |
| `{{Transfers Navbox}}` | 7 | 7 | `Portal:Transfers`, `Player Transfers/2023/January`, `Player Transfers/2023/May`, `Player Transfers/2024/January` 等 7 页 |
| `{{Team Tabs}}` | 7 | 7 | `Nova Esports`, `Nova Esports China`, `Four Angry Men`, `The Chosen` 等 7 页 |
| `{{Infobox team}}` | 7 | 7 | `Nova Esports`, `Nova Esports China`, `Four Angry Men`, `The Chosen` 等 7 页 |
| `{{TeamFooter}}` | 7 | 7 | `Nova Esports`, `Nova Esports China`, `Four Angry Men`, `The Chosen` 等 7 页 |
| `{{DISPLAYTITLE:Transfers}}` | 6 | 6 | `Player Transfers/2023/January`, `Player Transfers/2023/May`, `Player Transfers/2024/January`, `Player Transfers/2024/May` 等 6 页 |
| `{{Transfer Start}}` | 6 | 6 | `Player Transfers/2023/January`, `Player Transfers/2023/May`, `Player Transfers/2024/January`, `Player Transfers/2024/May` 等 6 页 |
| `{{Transfer End}}` | 6 | 6 | `Player Transfers/2023/January`, `Player Transfers/2023/May`, `Player Transfers/2024/January`, `Player Transfers/2024/May` 等 6 页 |
| `{{TimelineSquadAuto}}` | 6 | 6 | `Nova Esports China`, `Four Angry Men`, `The Chosen`, `ThunderTalk Gaming` 等 6 页 |
| `{{ActiveSquadAuto}}` | 6 | 6 | `Nova Esports China`, `Four Angry Men`, `The Chosen`, `ThunderTalk Gaming` 等 6 页 |
| `{{FormerSquadAuto}}` | 6 | 6 | `Nova Esports China`, `Four Angry Men`, `The Chosen`, `ThunderTalk Gaming` 等 6 页 |
| `{{Squad}}` | 4 | 2 | `Nova Esports`, `Nova Esports China` |
| `{{DISPLAYTITLE:Player Transfers: Latest}}` | 1 | 1 | `Portal:Transfers` |
| `{{Transfer List}}` | 1 | 1 | `Portal:Transfers` |
| `{{PlayerTournamentAppearances}}` | 1 | 1 | `Peacekeeper Elite League` |
| `{{InactiveSquadAuto}}` | 1 | 1 | `The Chosen` |
| `{{Liquipedia links/Team Weibo}}` | 1 | 1 | `Weibo Gaming` |

## 4. 核心模板原始 Wikitext 样本（每类前 5 条）

### `{{Transfer Row}}`（共 1560 次）

**样本 1** — 来源页面：`Player Transfers/2023/January`
```wikitext
{{Transfer Row|date=2023-01-28|name=阿魇|flag=cn|team1=tianba|role1=Inactive|team2=tianba|ref={{TRef|url=https://weibo.com/5261925371/Mqo7ieCNT}}}}
```

**样本 2** — 来源页面：`Player Transfers/2023/January`
```wikitext
{{Transfer Row|date=2023-01-25|name=神梦|flag=cn|team1=tec|team2=|role2=Retired|ref={{TRef|url=https://weibo.com/6163819106/MpZyErBd1}}}}
```

**样本 3** — 来源页面：`Player Transfers/2023/January`
```wikitext
{{Transfer Row|date=2023-01-17|name=吒宝|flag=cn|team1=kone|role1=Inactive|team2=kone|ref={{TRef|url=https://share.api.weibo.cn/share/361878304,4858823263915061.html?weibo_id=4858823263915061}}}}
```

**样本 4** — 来源页面：`Player Transfers/2023/January`
```wikitext
{{Transfer Row|date=2023-01-13|name=浅唱|flag=cn|team1=|team2=act cn|ref={{TRef|url=https://weibo.com/7325779232/Mo8xXjYnF}}}}
```

**样本 5** — 来源页面：`Player Transfers/2023/January`
```wikitext
{{Transfer Row|date=2023-01-13|name=夜行|flag=cn|team1=|team2=act cn|ref={{TRef|url=https://weibo.com/7325779232/Mo8mQt3Zw}}}}
```

### `{{SquadAutoRow}}`（共 153 次）

**样本 1** — 来源页面：`Nova Esports China`
```wikitext
{{SquadAutoRow|date=2020-11-15|text='''Nova Esports''' win the [[Peacekeeper_Elite_Championship/2020|PEC 2020]].}}
```

**样本 2** — 来源页面：`Nova Esports China`
```wikitext
{{SquadAutoRow|date=2020-11-17|text='''Nova Esports''' partnered with '''K1 Esports Club''' to create an E-Sports youth training system.<ref name="nova k1">{{cite web|url=https://weibo.com/7520516337/Ju2qMjARE|title=经过这一段时间的筹备，终于要正式向大家公布这个消息了——恭喜@虎牙不求人 成为NV合伙人@NV-XQF和平精英|publisher=[[K1电子竞技俱乐部 ]]|date=2020-11-17}}</ref>}}
```

**样本 3** — 来源页面：`Nova Esports China`
```wikitext
{{SquadAutoRow|date=2021-01-26|text='''Nova Esports''' become the global champions after winning the [[PUBG Mobile Global Championship/2020|PMGC 2020]].}}
```

**样本 4** — 来源页面：`Nova Esports China`
```wikitext
{{SquadAutoRow|date=2021-03-05|text=[[Nova Esports China]] collaborated with '''Tencent Video''' in PEL 2021 and changed to a new logo.<ref name="Nova Esports collaborated with Tencent Video">{{cite web|url=https://www.instagram.com/p/CMCRfi0gX7A/|title=Nova Esports collaborated with Tencent Video|publisher=[[Nova Esports]]|date=2021-03-05}}</ref>}}
```

**样本 5** — 来源页面：`Nova Esports China`
```wikitext
{{SquadAutoRow|date=2021-06-27|text=[[Mix6GG]] joins the team with transfer fee of ¥150,000 {{Abbr/CNY}} ( ~$23,000 {{Abbr/USD}} ).<ref name="pen s1 2021"> {{cite web|url=https://weibo.com/7307175708/Kma1pfMot|title=PEL 2021 选秀大会|date=2021-06-27|publisher='''PEL和平精英职业联赛'''}}</ref>}}
```

### `{{team}}`（共 8 次）

**样本 1** — 来源页面：`Nova Esports`
```wikitext
{{team|Nova_Esports}}
```

**样本 2** — 来源页面：`Nova Esports`
```wikitext
{{team|Nova Esports/Brazil}}
```

**样本 3** — 来源页面：`Nova Esports`
```wikitext
{{team|Nova Esports/China}}
```

**样本 4** — 来源页面：`Nova Esports`
```wikitext
{{team|Nova Esports NA}}
```

**样本 5** — 来源页面：`Nova Esports China`
```wikitext
{{team|Nova Esports China}}
```

### `{{Transfers Navbox}}`（共 7 次）

**样本 1** — 来源页面：`Portal:Transfers`
```wikitext
{{Transfers Navbox}}
```

### `{{Team Tabs}}`（共 7 次）

**样本 1** — 来源页面：`Nova Esports`
```wikitext
{{Team Tabs}}
```

### `{{Infobox team}}`（共 7 次）

**样本 1** — 来源页面：`Nova Esports`
```wikitext
{{Infobox team
|name=Nova Esports
|location=Hong Kong
|location2=Taiwan
|ceo={{Flag|tr}} Oktay Olcen
|website=https://novaesports.com/
|website2=
|twitter=NovaEsportsTeam
|facebook2=1468003169882363
|weibo=5724914000
|instagram=novaesportsgg
|twitch=novaesports
|tencent=
|youtube2=UC4JS5NiRp4Sy1wl6qFkW3GQ
|sponsor=[https://raven.gg/teams/novaesports/ Raven]<br>[https://gizer.io/ Gizer]<br>[http://yotaphone.com/gb-en/ YOTA B]<br>[https://www.Twitch.tv/ Twitch]<br>
|created=Organization: 2016-06-01
|disbanded=2020-??-??
}}
```

**样本 2** — 来源页面：`Nova Esports China`
```wikitext
{{Infobox team
|name=Nova Esports China
|image=Nova Esports LATAM Logo.png
|location=China
|region=Asia
|website=https://novaesports.com/
|twitter=NovaEsportsTeam
|facebook=1468003169882363
|youtube=channel/UC4JS5NiRp4Sy1wl6qFkW3GQ
|instagram=novaesportsgg
|twitch=novaesports
|weibo=u/6657502552
|created=2020-07-09
|achievements={{LeagueIconSmall/peacekeeper elite league|date=2020-08-23|link=Peacekeeper_Elite_League/2020/Season_2|name=PEL 2020 S2}}&nbsp;{{LeagueIconSmall/peacekeeper elite league|date=2021-10-03|link=Peacekeeper_Elite_League/2021/Season_3|name=PEL 2021 S3}}&nbsp;{{LeagueIconSmall/peacekeeper elite championship|Peacekeeper_Elite_Championship/2020|name=Peace Elite Championship 2020}}&nbsp;{{LeagueIconSmall/pubg mobile global championship|date=2020|PUBG_Mobile_Global_Championship/2020|name=2020-21 World Champion}}&nbsp;{{LeagueIconSmall/pubg mobile global championship|date=2021|PUBG_Mobile_Global_Championship/2021|name=2021-22 World Champion}}
}}
```

**样本 3** — 来源页面：`Four Angry Men`
```wikitext
{{Infobox team
|name=Four Angry Men
|image=Four Angry Men lightmode.png |imagedark=Four Angry Men darkmode.png
|location=China
|region=
|manager={{Flag|cn}} Zhang "'''[[洋葱]]'''" Sheng
|coaches={{Flag|cn}} Xiao "'''[[小黑]]'''" Wenli
|sponsor=[https://wwww.huya.com/ Huya 虎牙直播]<br>[https://www.wywk.cn/ 网鱼网咖]<br>[http://cn.razerzone.com/ Razer]
|website=
|weibo=u/6406762512?is_hot=1
|created=2019-02-20
|disbanded=
|achievements={{LeagueIconSmall/peacekeeper elite league|date=2019-12-15|link=Peacekeeper_Elite_Professional_League/2019|name=PEL 2019}}&nbsp;{{LeagueIconSmall/peacekeeper elite league|date=2020-10-25|link=Peacekeeper_Elite_League/2020/Season_3|name=PEL 2020 S3}}
}}
```

**样本 4** — 来源页面：`The Chosen`
```wikitext
{{Infobox team
|name=The Chosen
|platform=mobile
|location=China
|image=The_Chosen_2023_full_allmode.png
|imagedark=The_Chosen_2023_full_allmode.png
|coaches=
|website=
|sponsor=
|weibo=u/7073317448
|twitter=
|instagram=
|facebook=
|youtube=
|created=2020-07-01
}}
```

**样本 5** — 来源页面：`ThunderTalk Gaming`
```wikitext
{{Infobox team
|name=ThunderTalk Gaming
|image=TT Gaming Logo.png
|location=China
|region=Asia
|sponsor=
|website=
|twitter=gaming_sino
|weibo=u/6459417907
|facebook=profile.php?id=61577934015689
|instagram=ttesports_global
|achievements={{LeagueIconSmall/peacekeeper elite league|date=2025-05-18|Peacekeeper_Elite_League/2025/Spring|name=PEL Spring 2025}} {{LeagueIconSmall/peacekeeper elite league|date=2025-9-21|Peacekeeper_Elite_League/2025/Fall|name=PEL Fall 2025}}
|created={{Org}}: 2017<br>Peace Elite:2021-10-19
}}
```

### `{{TeamFooter}}`（共 7 次）

**样本 1** — 来源页面：`Nova Esports`
```wikitext
{{TeamFooter}}
```

**样本 2** — 来源页面：`Nova Esports China`
```wikitext
{{TeamFooter|refColumn=3|gallery=
===Logos===
<gallery mode="packed" heights="215px">
Cr Nova eSports Logo Large.png|Original logo prior to Mar 1, 2021
NOVA 2021.png|Second logo prior to Feb 4, 2023
</gallery>
}}
```

**样本 3** — 来源页面：`Four Angry Men`
```wikitext
{{TeamFooter|refColumn=3}}
```

**样本 4** — 来源页面：`The Chosen`
```wikitext
{{TeamFooter
|team={{FULLPAGENAME}}
|timeline=true
|media=
|gallery=
{{Gallery|height=300
|{{Json|lightmode=The Chosen.png|darkmode=|caption='''Original logo'''<br><small>July 1st, 2020 - Nov 30th, 2023</small>}}
}}
|refColumn=3
}}
```

**样本 5** — 来源页面：`Weibo Gaming`
```wikitext
{{TeamFooter|refColumn=2}}
```

### `{{DISPLAYTITLE:Transfers}}`（共 6 次）

**样本 1** — 来源页面：`Player Transfers/2023/January`
```wikitext
{{DISPLAYTITLE:Transfers {{#vardefineecho:year|{{#titleparts: {{BASEPAGENAME}} | | 2 }} }} - {{SUBPAGENAME}} }}
```

### `{{Transfer Start}}`（共 6 次）

**样本 1** — 来源页面：`Player Transfers/2023/January`
```wikitext
{{Transfer Start|ref=true}}
```

### `{{Transfer End}}`（共 6 次）

**样本 1** — 来源页面：`Player Transfers/2023/January`
```wikitext
{{Transfer End}}
```

### `{{TimelineSquadAuto}}`（共 6 次）

**样本 1** — 来源页面：`Nova Esports China`
```wikitext
{{TimelineSquadAuto
|{{SquadAutoRow|date=2020-11-15|text='''Nova Esports''' win the [[Peacekeeper_Elite_Championship/2020|PEC 2020]].}}
|{{SquadAutoRow|date=2020-11-17|text='''Nova Esports''' partnered with '''K1 Esports Club''' to create an E-Sports youth training system.<ref name="nova k1">{{cite web|url=https://weibo.com/7520516337/Ju2qMjARE|title=经过这一段时间的筹备，终于要正式向大家公布这个消息了——恭喜@虎牙不求人 成为NV合伙人@NV-XQF和平精英|publisher=[[K1电子竞技俱乐部 ]]|date=2020-11-17}}</ref>}}
|{{SquadAutoRow|date=2021-01-26|text='''Nova Esports''' become the global champions after winning the [[PUBG Mobile Global Championship/2020|PMGC 2020]].}}
|{{SquadAutoRow|date=2021-03-05|text=[[Nova Esports China]] collaborated with '''Tencent Video''' in PEL 2021 and changed to a new logo.<ref name="Nova Esports collaborated with Tencent Video">{{cite web|url=https://www.instagram.com/p/CMCRfi0gX7A/|title=Nova Esports collaborated with Tencent Video|publisher=[[Nova Esports]]|date=2021-03-05}}</ref>}}
|{{SquadAutoRow|date=2021-06-27|text=[[Mix6GG]] joins the team with transfer fee of ¥150,000 {{Abbr/CNY}} ( ~$23,000 {{Abbr/USD}} ).<ref name="pen s1 2021"> {{cite web|url=https://weibo.com/7307175708/Kma1pfMot|title=PEL 2021 选秀大会|
... [truncated, total 1857 chars]
```

**样本 2** — 来源页面：`Four Angry Men`
```wikitext
{{TimelineSquadAuto
|{{SquadAutoRow|date=2021-07-16|text=[[魏无羡]] join the team with transfer fee of ¥670,000 {{Abbr/CNY}} ( ~$100,000 {{Abbr/USD}} ). <ref name="pel s3 2021 july 2"> {{cite web|url=https://weibo.com/6406762512/KoZLv7spy|title=4AM电子竞技俱乐部人员变动公告|date=2021-07-16|publisher='''4AM战队'''}}</ref>}}
|{{SquadAutoRow|date=2022-01-27|text=[[Xinhe]] leaves the team.<ref name="pel s1 2022 1"> {{cite web|url=https://www.weibo.com/6406762512/LcJnZBIHx|title=上海4AM战队人员变动公告|date=2022-01-27|publisher='''4AM战队'''}}</ref> [[朔1812]] joins the team with transfer fee of ¥230,000 {{Abbr/CNY}} ( ~$36,000 {{Abbr/USD}} ).<ref name="pel s1 2022 2"> {{cite web|url=https://weibo.com/6406762512/LcJszmC5g|title=上海4AM战队人员变动公告|date=2022-01-27|publisher='''4AM战队'''}}</ref>}}
|{{SquadAutoRow|date=2022-06-06|text=[[扶风]] joins the team with transfer fee of ¥6,000 {{Abbr/CNY}} ( ~$900 {{Abbr/USD}} ). <ref name="pel s2 2022"> {{cite web|url=https://weibo.com/6406762512/LwEd6gST1|title=上海4AM战队人员变动公告|date=2022-06-06|publisher='''4AM战队'''}}</ref>}}
|{{SquadAutoRow|date=2023-05-21|text=[[黄sir]] join the team with transfer fee of ¥340,000 {{Abbr/CNY}} ( ~$49,000 {{Abbr/USD}} ).<ref name="pel s2 2023"> {{cite web|
... [truncated, total 1313 chars]
```

**样本 3** — 来源页面：`The Chosen`
```wikitext
{{TimelineSquadAuto

|{{SquadAutoRow|date=2020-07-01|text=Team established.<ref name="team est">  {{cite web|url=https://bbs.hupu.com/44737219.html|title=劈波逐浪，戮力前行——TC战队|date=2021-08-12|publisher=[[PEL和平精英职业联赛]]}}</ref>}}


|{{SquadAutoRow|date=2021-01-13|text=[[魏无羡]] join the team with transfer fee of ¥210,000 {{Abbr/CNY}} ( ~$32,535 {{Abbr/USD}} ) and [[Alan (Chinese Player)|Alan]] join the team with transfer fee of ¥160,000 {{Abbr/CNY}} ( ~$24,788 {{Abbr/USD}} ). [[Eagle]] and [[陈苏]] leave the team.<ref name="pel s1 2021"> {{cite web|url=https://bbs.hupu.com/40439896.html|title=PEL 2020 S3-2021 S1转会期选手转会名单公示|date=2021-01-13|publisher='''PEL和平精英职业联赛'''}}</ref>}}
|{{SquadAutoRow|date=2021-07-15|text=[[Suk (Feng Shujie)|Suk]] join the team with transfer fee of ¥5,300,000 {{Abbr/CNY}} ( ~$820,000 {{Abbr/USD}} ). <ref name="pel s3 2021 july"> {{cite web|url=https://www.weibo.com/7073317448/KoRDY5DWM|title=我们非常开心和大家宣布一个好消息，在尊重选手的意愿并进行充分的沟通下，经过多轮激烈竞拍|date=2021-07-15|publisher='''TC电竞和平精英分部'''}}</ref> [[自然灿]] leaves the team.<ref name="pel s3 2021 2"> {{cite web|url=https://www.weibo.com/6637426679/KoTql4OPE|title=AG和平精英人员变动公告|date=2021-07-15|publisher='''AG-和平精英'''}}</ref>}}
|{{SquadAu
... [truncated, total 4578 chars]
```

**样本 4** — 来源页面：`ThunderTalk Gaming`
```wikitext
{{TimelineSquadAuto
|{{SquadAutoRow|date=2022-01-27|text=[[Xinhe]] joins the team with transfer fee of ¥1,000,000 {{Abbr/CNY}} ( ~$158,000 {{Abbr/USD}} ).<ref name="pel s1 2022 1"> {{cite web|url=https://weibo.com/6459417907/LcJoTdhaC|title=TT和平精英战队人员变动公告|date=2022-01-27|publisher='''TT和平精英分部'''}}</ref> [[Liang]] joins the team with transfer fee of ¥60,000 {{Abbr/CNY}} ( ~$9,000 {{Abbr/USD}} ).<ref name="pel s1 2022 2"> {{cite web|url=https://www.weibo.com/6459417907/LcISy0OO4|title=TT和平精英战队人员变动公告|date=2022-01-27|publisher='''TT和平精英分部'''}}</ref>}}
|{{SquadAutoRow|date=2023-01-12|text=[[星尘]] joins the team with transfer fee of ¥450,000 {{Abbr/CNY}} ( ~$66,000 {{Abbr/USD}} ).<ref name="pel s1 2023 1"> {{cite web|url=https://weibo.com/6459417907/MnZmk4b9H|title=广州TT人员变动公告|date=2023-01-12|publisher='''广州TT和平精英分部'''}}</ref> [[小帅]] leaves the team.<ref name="pel s1 2023 2"> {{cite web|url=https://weibo.com/6459417907/MnZDS5mXQ|title=广州TT人员变动公告|date=2023-01-12|publisher='''广州TT和平精英分部'''}}</ref> [[梦杨]] joins the team with transfer fee of ¥890,000 {{Abbr/CNY}} ( ~$132,000 {{Abbr/USD}} ).<ref name="pel s1 2023 3"> {{cite web|url=https://weibo.com/6459417907/MnZHUl2RF|title=广州TT人员变动公告|date=20
... [truncated, total 1525 chars]
```

**样本 5** — 来源页面：`Weibo Gaming`
```wikitext
{{TimelineSquadAuto
|{{SquadAutoRow|date=2021-06-27|text=[[野猫]] joins the team with transfer fee of ¥1,030,000 {{Abbr/CNY}} ( ~$160,000 {{Abbr/USD}} ).<ref name="pen s1 2021"> {{cite web|url=https://weibo.com/7307175708/Km9Y0AGK9|title=PEL 2021 选秀大会|date=2021-06-27|publisher='''PEL和平精英职业联赛'''}}</ref>}}
|{{SquadAutoRow|date=2021-07-16|text=[[大泉]] joins the team with transfer fee of ¥6,610,000 {{Abbr/CNY}} ( ~$1,023,000 {{Abbr/USD}} ).<ref name="pel s3 2021"> {{cite web|url=https://www.weibo.com/6552683861/Kp2Q1FwFx|title=WBG和平精英战队人员变动公告|date=2021-07-16|publisher='''WBG和平精英战队'''}}</ref>}}

|{{SquadAutoRow|date=2022-01-27|text=[[惊人]] joins the team with transfer fee of ¥170,000 {{Abbr/CNY}} ( ~$27,000 {{Abbr/USD}} ).<ref name="pel s1 2022"> {{cite web|url=https://www.weibo.com/6552683861/LcJQHDhmR|title=WBG和平精英分部人员变动公告|date=2022-01-27|publisher='''WBG和平精英分部'''}}</ref>}}

|{{SquadAutoRow|date=2023-01-12|text=[[Z9]] and [[大泉]] leave the team.<ref name="pel s1 2023"> {{cite web|url=https://weibo.com/6552683861/MnZj583qf|title=北京WBG和平精英分部人员变动公告|date=2023-01-12|publisher='''北京WBG和平精英分部'''}}</ref><ref name="pel s1 2023 3"> {{cite web|url=https://weibo.com/6552683861/MnYAQ76Dx|title=北京WBG和平精
... [truncated, total 1773 chars]
```

### `{{ActiveSquadAuto}}`（共 6 次）

**样本 1** — 来源页面：`Nova Esports China`
```wikitext
{{ActiveSquadAuto
|{{SquadAutoRow|id=夏|name=Huang Chuangbin (黄创彬)|joindate=2026-06-03}}
}}
```

**样本 2** — 来源页面：`Four Angry Men`
```wikitext
{{ActiveSquadAuto
|{{SquadAutoRow|id=斌|name=Ling Guobin (凌国斌)|joindate=2025-04-14}}
|{{SquadAutoRow|id=路飞|name=Wu Yanze (吴炎泽)|joindate=2026-01-12}}
|{{SquadAutoRow|id=小锁|name=Deng Yuhang (邓宇航)|joindate=2024-12-07}}
}}
```

**样本 3** — 来源页面：`The Chosen`
```wikitext
{{ActiveSquadAuto
|{{SquadAutoRow|id=幕阳 |name=Wang Zhipeng (王志朋)|joindate=2026-01-12}}
}}
```

**样本 4** — 来源页面：`ThunderTalk Gaming`
```wikitext
{{ActiveSquadAuto
|{{SquadAutoRow|id=旧爱|name=Xu Zihua (许子华)|joindate=2026-01-13}}
|{{SquadAutoRow|id=清醒|name=Zhao Aobo (赵奥博)|joindate=2026-05-18}}
|{{SquadAutoRow|id=秋水|name=Xin Linsheng (辛林晟)|joindate=2026-05-18}}
}}
```

**样本 5** — 来源页面：`Weibo Gaming`
```wikitext
{{ActiveSquadAuto
|{{SquadAutoRow|id=小明|link=小明 (Jiang Jinhao)|name=Jiang Jinhao (蒋金豪)|joindate=2024-06-24}}
|{{SquadAutoRow|id=欣楠|name=Xiao Xinze (肖辛泽)|joindate=2026-05-18}}
}}
```

## 5. 观察到的脏数据与边界情况（供工单 #02 Schema & ETL 参考）

### 日期缺失 / 非标准日期格式

检查转会与阵容模板中缺失日期、含不确定占位符（如 `2020-??-??`）、缺少补零（如 `2025-9-21`）或纯年份/混合文本日期。

- [Nova Esports] {{Infobox team}} |disbanded=2020-??-??
- [Nova Esports] {{Squad}} |leavedate=2020-??-??
- [Nova Esports] {{Squad}} |joindate=2020-08-??
- [Nova Esports] {{Squad}} |leavedate=2020-08-??
- [Nova Esports China] {{Infobox team}} |date=2020
- [Nova Esports China] {{Squad}} |joindate=2021-04-29<ref name="roster pel 2 2021"/>
- [Nova Esports China] {{SquadAutoRow}} |joindate=20??-??-??
- [Nova Esports China] {{SquadAutoRow}} |joindate=2016-09-??

### 中文名 / ID 别名 / 词条消歧链接分离

观察选手在模板中同时存在中文 ID / 英文 ID、实名括号格式 `Pinyin (中文名)` 以及消歧义词条链接（如 `link=小明 (Jiang Jinhao)`、`[[Suk (Feng Shujie)|Suk]]`）。

- [Player Transfers/2023/January] {{Transfer Row|date=2023-01-31|name=rintaro|flag=jp|name2=Ryuta|flag2=jp|name3=Takeshi|flag3=jp|team1=Lag Gaming NEXT|team2=|ref={{TRef|url=https://twitter.com/LagGaming_GG/status/1620395666...
- [Player Transfers/2023/January] {{Transfer Row|date=2023-01-31|name=Bilbot25|link=Bilbot|flag=id|team2=Pigmy Team|ref={{TRef|url=https://www.instagram.com/p/CoFH9DHLaYt/|title=Please welcome PIGMYBilbot25🔥|publisher='''Pi...
- [Player Transfers/2023/January] {{Transfer Row|date=2023-01-31|name=mizuki|flag=jp|team1=lag|team2=|ref={{TRef|url=https://twitter.com/LagGaming_GG/status/1620395645571076097|title=【PUBG MOBILE部門】この度、mizuki選手 が選手活動休止の為、契約満...
- [Player Transfers/2023/January] {{Transfer Row|date=2023-01-31|name=Keyu|flag=kr|name2=Morizou|flag2=jp|name3=E|flag3=jp|name4=Ho2|flag4=jp|team1=hsg|team2=|ref={{TRef|url=https://harajuku-sg.com/news/2930|title=【PUBG MOBI...
- [Player Transfers/2023/January] {{Transfer Row|date=2023-01-30|name=Rookie|link=Rookie (Turkish player)|flag=tr|team1=New Worlds Esports|team2=FUT Esports|ref={{TRef|url=https://www.instagram.com/p/CoCyaf1ocq9/?igshid=YmMy...
- [Player Transfers/2023/January] {{Transfer Row|date=2023-01-29|name=Heaven|link=Heaven (Malaysian Player)|flag=my|team2=tfc esports|role2=Manager|ref={{TRef|url=https://www.instagram.com/p/Cn_9-lfSewe/|title=‼️PENGURUSAN P...
- [Player Transfers/2023/January] {{Transfer Row|date=2023-01-29|name=MayuC|flag=jp|team1=lag|team2=scarz|ref={{TRef|url=https://www.scarz.net/news/6979/|title=【PUBG MOBILE】MayuC選手移籍加入のお知らせ|trans_title=【PUBG MOBILE】Announcem...
- [Player Transfers/2023/January] {{Transfer Row|date=2023-01-29|name=DOGGY|flag=jp|name2=YEONJUN|flag2=kr|team1=scarz|team2=|ref={{TRef|url=https://www.scarz.net/news/6980/|title=【PUBG MOBILE】DOGGY選手、YEONJUN選手契約満了のお知らせ|tran...

### 租借 / 自由人 / 青训 / 教练 / 替补 / 退役标记

识别转会与阵容模板中非标准“正式选手永久转会”的状态标签（`role=`、`role1=`/`role2=`、`status=` 及公告正文关键词），用于工单 #02 枚举设计。

- [Player Transfers/2023/January] (Inactive) {{Transfer Row|date=2023-01-31|name=Molyx|flag=my|team1=guerilla |role=Inactive|team2=bapak esports|ref={{TRef|url=https://www.instagram.com/p/CoEVkRztPzv/|title=Transfer Locked 🔒 Kembaliny...
- [Player Transfers/2023/January] (Coach) {{Transfer Row|date=2023-01-30|name= Clover|flag=id|role2=Coach|team2=Dewa United|ref={{TRef|url=https://www.instagram.com/p/CoB7ZZHv5jY/}}}}
- [Player Transfers/2023/January] (Coach) {{Transfer Row|date=2023-01-30|name=Sh1sHH|flag=tr|team2=Fut Esports|role2=Coach|ref={{TRef|url=https://www.instagram.com/p/CoCyaf1ocq9/?igshid=YmMyMTA2M2Y=}}}}
- [Player Transfers/2023/January] (Retired) {{Transfer Row|date=2023-01-30|name=Salazar|flag=es|role2=Retired|ref={{TRef|url=https://www.instagram.com/p/CoCwNfIoMcH/?igshid=YmMyMTA2M2Y=}}}}
- [Player Transfers/2023/January] (Coach) {{Transfer Row|date=2023-01-30|name=ImPERium|flag=ireland|team2=XGeneration|role2=Coach|ref={{TRef|url=https://www.instagram.com/p/CoC17Q-I7Kl/?igshid=MWI4MTIyMDE=}}}}
- [Player Transfers/2023/January] (Manager) {{Transfer Row|date=2023-01-29|name=Heaven|link=Heaven (Malaysian Player)|flag=my|team2=tfc esports|role2=Manager|ref={{TRef|url=https://www.instagram.com/p/Cn_9-lfSewe/|title=‼️PENGURUSAN P...
- [Player Transfers/2023/January] (Manager) {{Transfer Row|date=2023-01-29|name=Nully|flag=my|team2=tfc esports|role2=Assistant Manager|ref={{TRef|url=https://www.instagram.com/p/Cn_9-lfSewe/|title=‼️PENGURUSAN PASUKAN TFC Esports‼️|p...
- [Player Transfers/2023/January] (Inactive) {{Transfer Row|date=2023-01-29|name=MilkyWay|flag=ru|team1=major pride|role1=Inactive|team2=de muerte|ref={{TRef|url=https://t.me/majorpride/897}}{{TRef|url=https://t.me/demuertee/1398}}}}

### 俱乐部更名 / 地区分部拆分 / 主场城市前缀变动

记录 Liquipedia 战队页面重定向、历史更名、冠名/主场前缀变更（如 `上海4AM` → `深圳4AM`、`JDE骁龙`、`Nova Esports` vs `Nova Esports China`），直接对应 `franchises` 与 `team_identities` 拆分需求。

- [Player Transfers/2023/May] {{Transfer Row|date=2023-05-31|name=Luk|flag=my|name2=Pal|flag2=my|name3=Molyx|flag3=my|name4=Nero|flag4=my|name5=Ayenz|flag5=my|team1=team ae|team2=glazer|wholeteam=yes|ref={{TRef|url=https
- [Player Transfers/2023/May] {{Transfer Row|date=2023-05-31|name=SENIOR|flag=pk|name2=FLANKY|flag2=pk|team1=Quantum Rage|ref={{TRef|url=https://www.instagram.com/p/Cs6p8AqIGeI/|title=Quantum Rage Disbanded}}}}
- [Player Transfers/2024/January] {{Transfer Row|date=2024-01-19|name=北斋|flag=cn|team1=wbg|team2=the chosen|ref={{TRef|url=https://weibo.com/6552683861/NCzL3muvY|title=北京WBG和平精英分部人员变动公告|publisher=Team Weibo}}}}
- [Player Transfers/2024/January] {{Transfer Row|date=2024-01-19|name=与扬|flag=cn|team1=ste|team2=wbg|ref={{TRef|url=https://weibo.com/6552683861/NCzPej7qi|title=北京WBG和平精英分部人员变动公告|publisher=北京WBG和平精英分部}}}}
- [Player Transfers/2024/May] {{Transfer Row|date=2024-05-15|name=DANTE|flag=bd|name2=RxJax|flag2=bd|name3=Rafi|flag3=bd|name4=GAARA|flag4=bd|name5=Head'Sup|flag5=bd|name6=Javed|flag6=bd|team1=inm monk|wholeteam=true|ref
- [Player Transfers/2025/January] {{Transfer Row|date=2025-01-13|name=L95kk|flag=cn|team1=|role1=|team2=4am|role2=Coach|ref={{TRef|url=https://weibo.com/6406762512/P9okJhFy2|title=深圳4AM战队和平精英分部人员变动公告|publisher=深圳4AM战队}} }}
- [Player Transfers/2025/January] {{Transfer Row|date=2025-01-13|name=Karpe|flag=cn|team1=4am|role1=Coach|team2=|role2=|ref={{TRef|url=https://weibo.com/6406762512/P9mmXsgtN|title=深圳4AM战队和平精英分部人员变动公告|publisher=深圳4AM战队}} }}
- [Peacekeeper Elite League] '''Peacekeeper Elite League''' (PEL) is China's highest level professional league for '''Peacekeeper Elite''' (Chinese rebranded version of '''PUBG Mobile'''). The league was created in 2019
- [Nova Esports] |name3={{team|Nova Esports/China}}
- [Nova Esports] |disbanded=2020-??-??

### 单条多人批量转会 / 空原队或空去向 / 转会费嵌在文本中

Liquipedia `Transfer Row` 常在单条模板中用 `name1`/`name2`/... 记录多名选手，或 `team1`/`team2` 留空表示自由人/退役；而 PEL 标王与转会费金额（`¥... CNY`）主要出现在战队页 `SquadAutoRow` 的 `text=` 自由文本中，而非 `Transfer Row` 结构化字段。

- [Player Transfers/2023/January] (empty-team1-or-team2) {{Transfer Row|date=2023-01-31|name=Kenzy|flag=tr|team1=|team2=ozarox esports|ref={{TRef|url=https://www.instagram.com/p/CoFCIzUIJwu/|title= İşte karşınızda PUBG MOBİLE takımımızın yeni oyun
- [Player Transfers/2023/January] (multi-player-row) {{Transfer Row|date=2023-01-31|name=rintaro|flag=jp|name2=Ryuta|flag2=jp|name3=Takeshi|flag3=jp|team1=Lag Gaming NEXT|team2=|ref={{TRef|url=https://twitter.com/LagGaming_GG/status/1620395666
- [Player Transfers/2023/January] (empty-team1-or-team2) {{Transfer Row|date=2023-01-31|name=mizuki|flag=jp|team1=lag|team2=|ref={{TRef|url=https://twitter.com/LagGaming_GG/status/1620395645571076097|title=【PUBG MOBILE部門】この度、mizuki選手 が選手活動休止の為、契約満
- [Player Transfers/2023/January] (multi-player-row) {{Transfer Row|date=2023-01-31|name=Keyu|flag=kr|name2=Morizou|flag2=jp|name3=E|flag3=jp|name4=Ho2|flag4=jp|team1=hsg|team2=|ref={{TRef|url=https://harajuku-sg.com/news/2930|title=【PUBG MOBI
- [Player Transfers/2023/January] (multi-player-row) {{Transfer Row|date=2023-01-31|name=TonyK|flag=th|name2=Beer11|flag2=th|team1=faze|ref={{TRef|url=https://web.facebook.com/FaZeClanTH/posts/pfbid0iwy2GpQreFN7mif5y8dLRa62JBo55Zn2tmFwwNZWgQy6
- [Player Transfers/2023/January] (multi-player-row) {{Transfer Row|date=2023-01-31|name=IronPRO|flag=my|name2=Rex|flag2=my|team2=mpx|ref={{TRef|url=https://www.instagram.com/p/CoE71QFO7fd/|title=No more 4IGLs - @mpxsquad_ is BACK! |publisher=
- [Player Transfers/2023/January] (empty-team1-or-team2) {{Transfer Row|date=2023-01-30|name= Cryzen|flag=id|team1=Dewa United|team2=|ref={{TRef|url=https://www.instagram.com/p/CoB7ZZHv5jY/}}}}
- [Player Transfers/2023/January] (multi-player-row) {{Transfer Row|date=2023-01-30|name= Chiko|flag=tr|name2=Gazap|flag2=tr|team2= Şahangiller Esports|ref={{TRef|type=tournament source|url=Lidoma_Esport/2023/EMEA_Invitational}}}}
- [Player Transfers/2023/January] (multi-player-row) {{Transfer Row|date=2023-01-30|name= Major|flag=tr|name2=Recent|flag2=tr|name3=AKSN|flag3=tr|team1= Şahangiller Esports|ref={{TRef|type=tournament source|url=Lidoma_Esport/2023/EMEA_Invitati
- [Player Transfers/2023/January] (multi-player-row) {{Transfer Row|date=2023-01-30|name=Kairos|flag=tr|name2= Savien|flag2=tr|team1=SuperMassive|team2=FUT Esports|ref={{TRef|url=https://www.instagram.com/p/CoCyaf1ocq9/?igshid=YmMyMTA2M2Y=}}}}
