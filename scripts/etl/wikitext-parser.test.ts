import type { NewTransfer } from "@pel/db";
import { classifyNonCoreClub, OFFICIAL_PEL_SEASONS, splitClubDisplayParts } from "@pel/shared";
import { describe, expect, it } from "vitest";
import {
  applyCommunityFeesToTransfers,
  CommunityFeeEntrySchema,
  CommunityFeesFileSchema,
} from "./community-fees.js";
import {
  buildBoundedSeasonRosters,
  coalesceSplitStaffTransfers,
  deduplicatePreTransferReleases,
  normalizeNationality,
  PlayerRegistry,
  preferCanonicalDisplayCasing,
  reconcilePlayerStatusesAndDebutTypes,
} from "./data-hygiene.js";
import { extractPlayerInfoboxImage, isPlaceholderAvatarFilename } from "./fetch-player-avatars.js";
import { createFranchiseMatcher, PEL_FRANCHISES } from "./pel-franchises.js";
import { applyTransferOverrides } from "./transfer-overrides.js";
import {
  classifyPersonRole,
  deriveSeasonAndWindow,
  normalizeLiquipediaDate,
  normalizeSourceUrl,
  parsePlayerInfobox,
  parsePlayerPageFees,
  parseTeamPage,
  parseTournamentPageRosters,
  parseTransferRows,
  splitRealName,
} from "./wikitext-parser.js";

describe("normalizeLiquipediaDate", () => {
  it("handles dirty Liquipedia dates observed in probe-report.md", () => {
    expect(normalizeLiquipediaDate("2020-??-??")).toEqual({
      normalizedDate: "2020-01-01",
      rawDateText: "2020-??-??",
      precision: "year",
    });

    expect(normalizeLiquipediaDate("2020-08-??")).toEqual({
      normalizedDate: "2020-08-01",
      rawDateText: "2020-08-??",
      precision: "month",
    });

    expect(normalizeLiquipediaDate("2025-9-21")).toEqual({
      normalizedDate: "2025-09-21",
      rawDateText: "2025-9-21",
      precision: "day",
    });

    expect(normalizeLiquipediaDate('2021-04-29<ref name="roster pel 2 2021"/>')).toEqual({
      normalizedDate: "2021-04-29",
      rawDateText: '2021-04-29<ref name="roster pel 2 2021"/>',
      precision: "day",
    });

    expect(normalizeLiquipediaDate("20??-??-??")).toEqual({
      normalizedDate: null,
      rawDateText: "20??-??-??",
      precision: "unknown",
    });

    expect(normalizeLiquipediaDate("{{Org}}: 2017<br>Peace Elite:2021-10-19")).toEqual({
      normalizedDate: "2021-10-19",
      rawDateText: "{{Org}}: 2017<br>Peace Elite:2021-10-19",
      precision: "day",
    });
  });
});

describe("official 14-season registry & deriveSeasonAndWindow", () => {
  it("contains exactly 14 official PEL 2021–2026 seasons with no ghost seasons", () => {
    expect(OFFICIAL_PEL_SEASONS).toHaveLength(14);
    const codes = OFFICIAL_PEL_SEASONS.map((s) => s.code);
    expect(codes).toEqual([
      "2021-S1",
      "2021-S2",
      "2021-S3",
      "2021-S4",
      "2022-Spring",
      "2022-Summer",
      "2023-Spring",
      "2023-Summer",
      "2024-Spring",
      "2024-Fall",
      "2025-Spring",
      "2025-Summer",
      "2026-Spring",
      "2026-Summer",
    ]);
    expect(codes).not.toContain("2024-Summer");
    expect(codes).not.toContain("2025-Fall");
    expect(codes).not.toContain("2026-Fall");
  });

  it("splits Pinyin (Chinese) names accurately", () => {
    expect(splitRealName("Jiang Jinhao (蒋金豪)")).toEqual({
      realNamePinyin: "Jiang Jinhao",
      realNameZh: "蒋金豪",
    });
    expect(splitRealName("Huang Chuangbin (黄创彬)")).toEqual({
      realNamePinyin: "Huang Chuangbin",
      realNameZh: "黄创彬",
    });
  });

  it("maps dates strictly to the 14 official PEL seasons and eliminates ghost seasons", () => {
    expect(deriveSeasonAndWindow("2021-07-15")).toEqual({
      seasonCode: "2021-S3",
      windowType: "summer",
    });
    expect(deriveSeasonAndWindow("2023-05-20")).toEqual({
      seasonCode: "2023-Summer",
      windowType: "summer",
    });
    expect(deriveSeasonAndWindow("2024-01-19")).toEqual({
      seasonCode: "2024-Spring",
      windowType: "winter",
    });
    // June–August 2024 transfers map to 2024-Fall (no 2024-Summer ghost season)
    expect(deriveSeasonAndWindow("2024-06-24")).toEqual({
      seasonCode: "2024-Fall",
      windowType: "summer",
    });
    expect(deriveSeasonAndWindow("2024-08-05")).toEqual({
      seasonCode: "2024-Fall",
      windowType: "fall",
    });
    // Late 2025 and late 2026 map to Summer (no 2025-Fall / 2026-Fall ghost seasons)
    expect(deriveSeasonAndWindow("2025-07-15")).toEqual({
      seasonCode: "2025-Summer",
      windowType: "summer",
    });
    expect(deriveSeasonAndWindow("2025-09-21")).toEqual({
      seasonCode: "2025-Summer",
      windowType: "fall",
    });
    expect(deriveSeasonAndWindow("2026-08-30")).toEqual({
      seasonCode: "2026-Summer",
      windowType: "fall",
    });
    // Pre-2021-S1 dates return null
    expect(deriveSeasonAndWindow("2020-07-15")).toBeNull();
  });
});

describe("PlayerRegistry deduplication & canonical casing", () => {
  it("merges case/whitespace variants (paraboy vs Paraboy) and preserves canonical casing", () => {
    expect(preferCanonicalDisplayCasing("paraboy", "Paraboy")).toBe("Paraboy");
    expect(preferCanonicalDisplayCasing("Paraboy", "paraboy")).toBe("Paraboy");
    expect(preferCanonicalDisplayCasing("flowerc", "FlowerC")).toBe("FlowerC");

    const registry = new PlayerRegistry();
    const p1 = registry.upsertPlayer({
      liquipediaSlug: "paraboy",
      handle: "paraboy",
      franchiseId: "jdg",
      eventDate: "2024-06-24",
    });
    const p2 = registry.upsertPlayer({
      liquipediaSlug: " Paraboy ",
      handle: "Paraboy",
      franchiseId: "nv",
      eventDate: "2021-03-11",
    });

    expect(p1).toBe(p2);
    expect(registry.all()).toHaveLength(1);
    expect(p1.currentHandle).toBe("Paraboy");
    expect(p1.liquipediaSlug).toBe("Paraboy");

    // Manual alias upgrades casing and backfills Chinese real name
    const reg2 = new PlayerRegistry();
    const lowerOnly = reg2.upsertPlayer({
      liquipediaSlug: "paraboy",
      handle: "paraboy",
      eventDate: "2024-06-24",
    });
    reg2.addManualAlias("Paraboy", "朱伯丞", "real_name_zh");
    reg2.addManualAlias("Paraboy", "伞兵", "nickname");
    expect(lowerOnly.currentHandle).toBe("Paraboy");
    expect(lowerOnly.liquipediaSlug).toBe("Paraboy");
    expect(lowerOnly.realNameZh).toBe("朱伯丞");
    expect(reg2.findBySlugOrAlias("伞兵")).toBe(lowerOnly);
  });

  it("merges bare handle with disambiguated slug without collapsing distinct disambiguated players", () => {
    const registry = new PlayerRegistry();
    const sukDisambig = registry.upsertPlayer({
      liquipediaSlug: "Suk (Feng Shujie)",
      handle: "Suk",
      eventDate: "2021-07-15",
    });
    const sukBare = registry.upsertPlayer({
      liquipediaSlug: "suk",
      handle: "suk",
      eventDate: "2023-01-12",
    });
    expect(sukBare).toBe(sukDisambig);
    expect(sukDisambig.currentHandle).toBe("Suk");

    const alanCn = registry.upsertPlayer({
      liquipediaSlug: "Alan (Chinese Player)",
      handle: "Alan",
      eventDate: "2021-01-13",
    });
    const alanKr = registry.upsertPlayer({
      liquipediaSlug: "Alan (Korean Player)",
      handle: "Alan",
      eventDate: "2021-01-13",
    });
    expect(alanCn).not.toBe(alanKr);
  });

  it("merges MediaWiki player redirects and enriches Qz -> Qzz / 青稚 (张庆波) & 雕稳健 + Eagle", () => {
    const registry = new PlayerRegistry();
    registry.registerCanonicalRedirect("Qz", "Qzz");
    registry.registerCanonicalRedirect("雕稳健", "Eagle");

    const qz = registry.upsertPlayer({
      liquipediaSlug: "Qz",
      handle: "Qz",
      franchiseId: "tianba",
      eventDate: "2024-06-24",
    });

    const eagleZh = registry.upsertPlayer({
      liquipediaSlug: "雕稳健",
      handle: "雕稳健",
      franchiseId: "tec",
      eventDate: "2021-03-09",
    });
    const eagleEn = registry.upsertPlayer({
      liquipediaSlug: "Eagle",
      handle: "Eagle",
      franchiseId: "tianba",
      eventDate: "2026-05-18",
    });

    expect(eagleZh).toBe(eagleEn);

    const qzzInfo = parsePlayerInfobox(
      `{{Infobox player|id=Qzz|localid=青稚|ids=青稚, Qz|name=张庆波|romanized_name=Zhang Qingbo}}`,
      "Qzz",
    );
    const eagleInfo = parsePlayerInfobox(
      `{{Infobox player|id=Eagle|localid=雕稳健|ids=啊雕|name=陈世杰|romanized_name=Chen Shijie}}`,
      "Eagle",
    );
    expect(qzzInfo).not.toBeNull();
    expect(eagleInfo).not.toBeNull();
    if (qzzInfo) registry.applyPlayerInfobox(qzzInfo);
    if (eagleInfo) registry.applyPlayerInfobox(eagleInfo);

    // Qz upgrades to canonical Qzz with full aliases (青稚, Qz) and real name (张庆波)
    expect(qz.currentHandle).toBe("Qzz");
    expect(qz.realNameZh).toBe("张庆波");
    expect(qz.realNamePinyin).toBe("Zhang Qingbo");
    expect(registry.findBySlugOrAlias("青稚")).toBe(qz);
    expect(registry.findBySlugOrAlias("Qz")).toBe(qz);

    // 雕稳健 keeps familiar Chinese PEL handle while merging Eagle & adding real name
    expect(eagleZh.currentHandle).toBe("雕稳健");
    expect(eagleZh.realNameZh).toBe("陈世杰");
    expect(registry.findBySlugOrAlias("Eagle")).toBe(eagleZh);
  });
});

describe("buildBoundedSeasonRosters overflow prevention", () => {
  it("prevents fuzzy/unknown dates and missing FormerSquadAuto leavedates from overflowing 14 seasons", () => {
    const registry = new PlayerRegistry();
    const pFuzzy = registry.upsertPlayer({ liquipediaSlug: "FuzzyPlayer", handle: "FuzzyPlayer" });
    const pFormerWithNext = registry.upsertPlayer({
      liquipediaSlug: "FormerNext",
      handle: "FormerNext",
    });
    const pFormerNoNext = registry.upsertPlayer({
      liquipediaSlug: "FormerSolo",
      handle: "FormerSolo",
    });
    const pActiveLong = registry.upsertPlayer({
      liquipediaSlug: "ActiveVeteran",
      handle: "ActiveVeteran",
    });

    const { rosterRows } = buildBoundedSeasonRosters({
      playerRegistry: registry,
      squadMembers: [
        // 1. Year-fuzzy / unknown dates MUST NOT expand across full cycle
        {
          franchiseId: "nv",
          member: {
            handle: "FuzzyPlayer",
            liquipediaSlug: "FuzzyPlayer",
            realNamePinyin: null,
            realNameZh: null,
            role: "player",
            squadSection: "former",
            joinedDate: "2020-01-01",
            joinedPrecision: "year",
            joinedRaw: "2020-??-??",
            leftDate: null,
            leftPrecision: "unknown",
            leftRaw: "",
          },
        },
        // 2. FormerSquadAuto without leavedate -> bounded by next transfer on 2022-01-20
        {
          franchiseId: "nv",
          member: {
            handle: "FormerNext",
            liquipediaSlug: "FormerNext",
            realNamePinyin: null,
            realNameZh: null,
            role: "player",
            squadSection: "former",
            joinedDate: "2021-03-01",
            joinedPrecision: "day",
            joinedRaw: "2021-03-01",
            leftDate: null,
            leftPrecision: "unknown",
            leftRaw: "",
          },
        },
        // 3. FormerSquadAuto without leavedate AND no subsequent transfer -> capped to 1 single season
        {
          franchiseId: "wbg",
          member: {
            handle: "FormerSolo",
            liquipediaSlug: "FormerSolo",
            realNamePinyin: null,
            realNameZh: null,
            role: "player",
            squadSection: "former",
            joinedDate: "2021-07-10",
            joinedPrecision: "day",
            joinedRaw: "2021-07-10",
            leftDate: null,
            leftPrecision: "unknown",
            leftRaw: "",
          },
        },
        // 4. Active veteran since 2020 -> capped strictly to 14 official seasons (2021-S1..2026-Summer)
        {
          franchiseId: "4am",
          member: {
            handle: "ActiveVeteran",
            liquipediaSlug: "ActiveVeteran",
            realNamePinyin: null,
            realNameZh: null,
            role: "player",
            squadSection: "active",
            joinedDate: "2020-07-01",
            joinedPrecision: "day",
            joinedRaw: "2020-07-01",
            leftDate: null,
            leftPrecision: "unknown",
            leftRaw: "",
          },
        },
      ],
      transfers: [
        {
          playerId: pFormerWithNext.id,
          fromFranchiseId: "nv",
          toFranchiseId: "jdg",
          transferDate: "2022-01-20",
          rawDateText: "2022-01-20",
          datePrecision: "day",
          seasonCode: "2022-Spring",
          transferType: "permanent",
        },
      ],
    });

    // Fuzzy date produced 0 rows
    expect(rosterRows.filter((r) => r.playerId === pFuzzy.id)).toHaveLength(0);

    // FormerNext was bounded before 2022-01-20 at NV (2021-S1..2021-S4) + 2022-Spring at JDG
    const nvStints = rosterRows
      .filter((r) => r.playerId === pFormerWithNext.id && r.franchiseId === "nv")
      .map((r) => r.seasonCode);
    expect(nvStints).toEqual(["2021-S1", "2021-S2", "2021-S3", "2021-S4"]);

    // FormerSolo had no next event -> strictly 1 single season (2021-S3)
    const soloStints = rosterRows
      .filter((r) => r.playerId === pFormerNoNext.id)
      .map((r) => r.seasonCode);
    expect(soloStints).toEqual(["2021-S3"]);

    // ActiveVeteran capped strictly at 14 official seasons (2021-S1..2026-Summer)
    const activeStints = rosterRows
      .filter((r) => r.playerId === pActiveLong.id)
      .map((r) => r.seasonCode);
    expect(activeStints).toHaveLength(14);
    expect(activeStints[0]).toBe("2021-S1");
    expect(activeStints[activeStints.length - 1]).toBe("2026-Summer");
  });
});

describe("community-fees schema & merge precedence", () => {
  const matchFranchise = createFranchiseMatcher(PEL_FRANCHISES);

  it("rejects ghost seasons and enforces official > community_reported precedence", () => {
    expect(() =>
      CommunityFeeEntrySchema.parse({
        playerSlugOrHandle: "Paraboy",
        toFranchise: "JDG",
        seasonCode: "2025-Fall",
        feeCny: 5000000,
        feeSourceNote: "test",
      }),
    ).toThrow();

    const validFile = CommunityFeesFileSchema.parse({
      schemaVersion: 1,
      entries: [
        {
          playerSlugOrHandle: "Paraboy",
          toFranchise: "JDG",
          seasonCode: "2024-Fall",
          feeCny: 6000000,
          feeSourceNote: "虎扑转会帖示例",
        },
        {
          playerSlugOrHandle: "Suk",
          toFranchise: "TC",
          seasonCode: "2021-S3",
          feeCny: 9999999,
          feeSourceNote: "不应覆盖官方价",
        },
      ],
    });

    const registry = new PlayerRegistry();
    const paraboy = registry.upsertPlayer({ liquipediaSlug: "Paraboy", handle: "Paraboy" });
    const suk = registry.upsertPlayer({ liquipediaSlug: "Suk (Feng Shujie)", handle: "Suk" });

    const transferList: NewTransfer[] = [
      {
        sourceKey: "tr_1",
        playerId: paraboy.id,
        fromFranchiseId: "nv",
        toFranchiseId: "jdg",
        transferDate: "2024-06-24",
        rawDateText: "2024-06-24",
        datePrecision: "day",
        seasonCode: "2024-Fall",
        windowType: "summer",
        transferType: "permanent",
        roleFrom: null,
        roleTo: null,
        feeCny: null,
        feeSource: "undisclosed",
        feeSourceNote: null,
        isTopBid: false,
        sourceUrl: null,
        sourcePage: "test",
        notes: null,
      },
      {
        sourceKey: "tr_2",
        playerId: suk.id,
        fromFranchiseId: "4am",
        toFranchiseId: "tc",
        transferDate: "2021-07-15",
        rawDateText: "2021-07-15",
        datePrecision: "day",
        seasonCode: "2021-S3",
        windowType: "summer",
        transferType: "permanent",
        roleFrom: null,
        roleTo: null,
        feeCny: 5300000,
        feeSource: "official",
        feeSourceNote: "Liquipedia",
        isTopBid: true,
        sourceUrl: null,
        sourcePage: "test",
        notes: null,
      },
    ];

    const result = applyCommunityFeesToTransfers({
      transfers: transferList,
      entries: validFile.entries,
      playerRegistry: registry,
      matchFranchise,
    });

    expect(result.appliedCount).toBe(1);
    expect(result.skippedOfficialCount).toBe(1);
    expect(transferList[0]?.feeCny).toBe(6000000);
    expect(transferList[0]?.feeSource).toBe("community_reported");
    expect(transferList[0]?.feeSourceNote).toBe("虎扑转会帖示例");
    // Official fee remains untouched
    expect(transferList[1]?.feeCny).toBe(5300000);
    expect(transferList[1]?.feeSource).toBe("official");
  });
});

describe("parseTransferRows", () => {
  const matchFranchise = createFranchiseMatcher(PEL_FRANCHISES);

  it("expands multi-player rows, filters non-PEL teams, and classifies roles/types", () => {
    const sampleWikitext = `
{{Transfer Start|ref=true}}
{{Transfer Row|date=2023-01-28|name=阿魇|flag=cn|team1=tianba|role1=Inactive|team2=tianba|ref={{TRef|url=https://weibo.com/5261925371/Mqo7ieCNT}}}}
{{Transfer Row|date=2023-01-25|name=神梦|flag=cn|team1=tec|team2=|role2=Retired|ref={{TRef|url=https://weibo.com/6163819106/MpZyErBd1}}}}
{{Transfer Row|date=2023-01-13|name=浅唱|flag=cn|name2=夜行|flag2=cn|team1=|team2=act cn|ref={{TRef|url=https://weibo.com/7325779232/Mo8xXjYnF}}}}
{{Transfer Row|date=2024-01-19|name=北斋|flag=cn|team1=wbg|team2=the chosen|ref={{TRef|url=https://weibo.com/6552683861/NCzL3muvY|title=北京WBG和平精英分部人员变动公告}}}}
{{Transfer Row|date=2025-01-13|name=L95kk|flag=cn|team1=|role1=|team2=4am|role2=Coach|ref={{TRef|url=https://weibo.com/6406762512/P9okJhFy2|title=深圳4AM战队和平精英分部人员变动公告}}}}
{{Transfer Row|date=2023-01-31|name=rintaro|flag=jp|name2=Ryuta|flag2=jp|team1=Lag Gaming NEXT|team2=|ref={{TRef|url=https://twitter.com/LagGaming_GG/status/1620395666}}}}
{{Transfer Row|date=2023-01-29|name=Heaven|link=Heaven (Malaysian Player)|flag=my|team2=tfc esports|role2=Manager|ref={{TRef|url=https://www.instagram.com/p/Cn_9-lfSewe/}}}}
{{Transfer End}}
`;

    const result = parseTransferRows(
      sampleWikitext,
      "Player Transfers/2023/January",
      matchFranchise,
    );
    expect(result.totalRowsScanned).toBe(7);
    expect(result.events).toHaveLength(6);

    const statusChange = result.events.find((e) => e.playerHandle === "阿魇");
    expect(statusChange?.fromFranchiseId).toBe("tianba");
    expect(statusChange?.toFranchiseId).toBe("tianba");
    expect(statusChange?.transferType).toBe("status_change");

    const retire = result.events.find((e) => e.playerHandle === "神梦");
    expect(retire?.fromFranchiseId).toBe("tec");
    expect(retire?.toFranchiseId).toBeNull();
    expect(retire?.transferType).toBe("retire");

    const multiPlayers = result.events.filter((e) => e.toFranchiseId === "act");
    expect(multiPlayers.map((e) => e.playerHandle)).toEqual(["浅唱", "夜行"]);
    expect(multiPlayers[0]?.transferType).toBe("free_agent_in");

    const permanent = result.events.find((e) => e.playerHandle === "北斋");
    expect(permanent?.fromFranchiseId).toBe("wbg");
    expect(permanent?.toFranchiseId).toBe("tc");
    expect(permanent?.transferType).toBe("permanent");

    const coach = result.events.find((e) => e.playerHandle === "L95kk");
    expect(coach?.personRole).toBe("coach");
    expect(coach?.transferType).toBe("staff");
    expect(coach?.toFranchiseId).toBe("4am");
  });
});

describe("parseTeamPage & parsePlayerPageFees", () => {
  const matchFranchise = createFranchiseMatcher(PEL_FRANCHISES);

  it("extracts PEL championships normalized to official 14 seasons, multi-fee transfers, and squad dates", () => {
    const tcFranchise = PEL_FRANCHISES.find((f) => f.id === "tc");
    expect(tcFranchise).toBeDefined();
    if (!tcFranchise) {
      return;
    }

    const wikitext = `
{{Infobox team
|name=The Chosen
|created=2020-07-01
|achievements={{LeagueIconSmall/peacekeeper elite league|date=2025-05-18|Peacekeeper_Elite_League/2025/Spring|name=PEL Spring 2025}} {{LeagueIconSmall/peacekeeper elite league|date=2025-9-21|Peacekeeper_Elite_League/2025/Fall|name=PEL Fall 2025}}
}}
{{TimelineSquadAuto
|{{SquadAutoRow|date=2021-01-13|text=[[魏无羡]] join the team with transfer fee of ¥210,000 {{Abbr/CNY}} ( ~$32,535 {{Abbr/USD}} ) and [[Alan (Chinese Player)|Alan]] join the team with transfer fee of ¥160,000 {{Abbr/CNY}} ( ~$24,788 {{Abbr/USD}} ).<ref name="pel s1 2021">{{cite web|url=https://bbs.hupu.com/40439896.html|title=PEL 2020 S3-2021 S1转会期选手转会名单公示|date=2021-01-13}}</ref>}}
|{{SquadAutoRow|date=2021-07-15|text=[[Suk (Feng Shujie)|Suk]] join the team with transfer fee of ¥5,300,000 {{Abbr/CNY}} ( ~$820,000 {{Abbr/USD}} ).<ref name="pel s3 2021 july">{{cite web|url=https://www.weibo.com/7073317448/KoRDY5DWM|title=转会公告|date=2021-07-15}}</ref>}}
}}
{{ActiveSquadAuto
|{{SquadAutoRow|id=小明|link=小明 (Jiang Jinhao)|name=Jiang Jinhao (蒋金豪)|joindate=2024-06-24}}
}}
`;

    const parsed = parseTeamPage(wikitext, tcFranchise);

    expect(parsed.foundedDate).toBe("2020-07-01");
    expect(parsed.championships).toHaveLength(2);
    expect(parsed.championships[0]).toEqual({
      seasonCode: "2025-Spring",
      championshipTitle: "PEL Spring 2025",
      date: "2025-05-18",
    });
    // 2025-09-21 maps cleanly to official 2025-Summer instead of ghost 2025-Fall
    expect(parsed.championships[1]).toEqual({
      seasonCode: "2025-Summer",
      championshipTitle: "PEL Fall 2025",
      date: "2025-09-21",
    });

    expect(parsed.timelineFeeTransfers).toHaveLength(3);
    expect(parsed.timelineFeeTransfers[0]?.liquipediaSlug).toBe("魏无羡");
    expect(parsed.timelineFeeTransfers[0]?.feeCny).toBe(210000);
    expect(parsed.timelineFeeTransfers[1]?.liquipediaSlug).toBe("Alan (Chinese Player)");
    expect(parsed.timelineFeeTransfers[1]?.feeCny).toBe(160000);
    expect(parsed.timelineFeeTransfers[2]?.liquipediaSlug).toBe("Suk (Feng Shujie)");
    expect(parsed.timelineFeeTransfers[2]?.feeCny).toBe(5300000);

    expect(parsed.squadMembers).toEqual([
      {
        handle: "小明",
        liquipediaSlug: "小明 (Jiang Jinhao)",
        realNamePinyin: "Jiang Jinhao",
        realNameZh: "蒋金豪",
        role: "player",
        squadSection: "active",
        joinedDate: "2024-06-24",
        joinedPrecision: "day",
        joinedRaw: "2024-06-24",
        leftDate: null,
        leftPrecision: "unknown",
        leftRaw: "",
      },
    ]);
  });

  it("extracts official transfer fees from player page wikitext", () => {
    const playerWikitext = `
==Trivia==
* On 2021-01-13, transferred to [[LGD Gaming]] for a record fee of ¥11,780,000 {{Abbr/CNY}}.
`;
    const fees = parsePlayerPageFees({
      wikitext: playerWikitext,
      playerSlug: "诚c",
      playerHandle: "诚c",
      matchFranchise,
    });
    expect(fees).toHaveLength(1);
    expect(fees[0]?.toFranchiseId).toBe("lgd");
    expect(fees[0]?.feeCny).toBe(11780000);
    expect(fees[0]?.seasonCode).toBe("2021-S1");
  });

  it("extracts real player infobox portraits and rejects placeholder/silhouette files", () => {
    expect(isPlaceholderAvatarFilename("PlayerImagePlaceholder.png")).toBe(true);
    expect(isPlaceholderAvatarFilename("Silhouette_male.png")).toBe(true);
    expect(isPlaceholderAvatarFilename("Paraboy NOVA Esports China 2020.png")).toBe(false);

    expect(
      extractPlayerInfoboxImage(
        `{{Infobox player|id=Paraboy|image=Paraboy NOVA Esports China 2020.png}}`,
      ),
    ).toBe("Paraboy NOVA Esports China 2020.png");
    expect(
      extractPlayerInfoboxImage(`{{Infobox player|id=Test|image=PlayerImagePlaceholder.png}}`),
    ).toBeNull();
  });

  it("resolves multi-hop transitive redirects (青稚 -> Qz -> Qzz) into a single player", () => {
    const registry = new PlayerRegistry();
    registry.registerCanonicalRedirect("青稚", "Qz");
    registry.registerCanonicalRedirect("Qz", "Qzz");

    const fromEn = registry.upsertPlayer({
      liquipediaSlug: "Qzz",
      handle: "Qzz",
      realNameZh: "张庆波",
      franchiseId: "tianba",
      status: "active",
      eventDate: "2023-08-02",
    });
    const fromOld = registry.upsertPlayer({
      liquipediaSlug: "Qz",
      handle: "Qz",
      franchiseId: "tianba",
      status: "active",
      eventDate: "2022-02-12",
    });
    const fromZh = registry.upsertPlayer({
      liquipediaSlug: "青稚",
      handle: "青稚",
      franchiseId: "tianba",
      status: "active",
      eventDate: "2021-08-14",
    });

    expect(fromEn.id).toBe(fromOld.id);
    expect(fromEn.id).toBe(fromZh.id);
    expect(registry.all()).toHaveLength(1);
    expect(fromEn.liquipediaSlug).toBe("Qzz");
    expect(fromEn.currentHandle).toBe("青稚");
    expect(registry.findBySlugOrAlias("Qzz")?.id).toBe(fromEn.id);
    expect(registry.findBySlugOrAlias("青稚")?.id).toBe(fromEn.id);
  });

  it("expands continuous transfer tenure for active players without exceeding 14 seasons", () => {
    const registry = new PlayerRegistry();
    const qzz = registry.upsertPlayer({
      liquipediaSlug: "Qzz",
      handle: "青稚",
      franchiseId: "tianba",
      status: "active",
      eventDate: "2023-08-02",
    });
    const gujuju = registry.upsertPlayer({
      liquipediaSlug: "顾居居",
      handle: "顾居居",
      franchiseId: "tianba",
      status: "active",
      eventDate: "2024-01-19",
    });
    const departed = registry.upsertPlayer({
      liquipediaSlug: "DepartedStar",
      handle: "DepartedStar",
      franchiseId: null,
      status: "retired",
      eventDate: "2024-06-01",
    });

    const { rosterRows } = buildBoundedSeasonRosters({
      playerRegistry: registry,
      squadMembers: [],
      transfers: [
        {
          playerId: qzz.id,
          fromFranchiseId: null,
          toFranchiseId: "tianba",
          transferDate: "2023-08-02",
          rawDateText: "2023-08-02",
          datePrecision: "day",
          seasonCode: "2023-Summer",
          transferType: "loan_return",
        },
        {
          playerId: gujuju.id,
          fromFranchiseId: "tc",
          toFranchiseId: "tianba",
          transferDate: "2024-01-19",
          rawDateText: "2024-01-19",
          datePrecision: "day",
          seasonCode: "2024-Spring",
          transferType: "permanent",
        },
        {
          playerId: departed.id,
          fromFranchiseId: "tianba",
          toFranchiseId: "wbg",
          transferDate: "2023-06-20",
          rawDateText: "2023-06-20",
          datePrecision: "day",
          seasonCode: "2023-Summer",
          transferType: "permanent",
        },
        {
          playerId: departed.id,
          fromFranchiseId: "wbg",
          toFranchiseId: null,
          transferDate: "2024-06-01",
          rawDateText: "2024-06-01",
          datePrecision: "day",
          seasonCode: "2024-Fall",
          transferType: "retire",
        },
      ],
    });

    const qzzSeasons = rosterRows
      .filter((r) => r.playerId === qzz.id && r.franchiseId === "tianba")
      .map((r) => r.seasonCode);
    expect(qzzSeasons).toEqual([
      "2023-Summer",
      "2024-Spring",
      "2024-Fall",
      "2025-Spring",
      "2025-Summer",
      "2026-Spring",
      "2026-Summer",
    ]);

    const gujujuTianba = rosterRows
      .filter((r) => r.playerId === gujuju.id && r.franchiseId === "tianba")
      .map((r) => r.seasonCode);
    expect(gujujuTianba).toEqual([
      "2024-Spring",
      "2024-Fall",
      "2025-Spring",
      "2025-Summer",
      "2026-Spring",
      "2026-Summer",
    ]);
    // Preceding club TC credited for 2023-Summer before 2024-01-19 move
    expect(
      rosterRows.some(
        (r) => r.playerId === gujuju.id && r.franchiseId === "tc" && r.seasonCode === "2023-Summer",
      ),
    ).toBe(true);

    // Departed player bounded at WBG between 2023-06-20 and 2024-05-31 (no 2025/2026 leak!)
    const departedWbg = rosterRows
      .filter((r) => r.playerId === departed.id && r.franchiseId === "wbg")
      .map((r) => r.seasonCode);
    expect(departedWbg).toEqual(["2023-Summer", "2024-Spring"]);
  });

  it("classifies loan vs loan_return, external_in/external_out, and captures external club names", () => {
    const wikitext = `
{{Transfer Row|date=2022-02-12|name1=Qz|link1=Qz|flag1=cn|team1=Tianba|team2=nova na|role2=Loan|ref={{cite web|title=Nova NA Loan|date=2022-02-12}}}}
{{Transfer Row|date=2022-06-20|name1=Qz|link1=Qz|flag1=cn|team1=nova na|team1_2=Tianba|role1=Loan|team2=Tianba|ref={{TRef|type=inside source}}}}
{{Transfer Row|date=2023-03-01|name1=Qz|link1=Qz|flag1=cn|team1=Tianba|team2=nova esports na|ref={{cite web|title=Welcome Qz|date=2023-03-01}}}}
{{Transfer Row|date=2023-08-02|name1=Qzz|link1=Qzz|flag1=cn|team1=N Hyper Esports|team2=Tianba|ref={{cite web|title=青稚0802生日快乐|date=2023-08-02}}}}
`;
    const parsed = parseTransferRows(wikitext, "Transfers/2022", matchFranchise);
    expect(parsed.events).toHaveLength(4);
    expect(parsed.events[0]?.transferType).toBe("loan");
    expect(parsed.events[0]?.toExternalTeam).toBe("Nova Esports NA");
    expect(parsed.events[1]?.transferType).toBe("loan_return");
    expect(parsed.events[1]?.fromExternalTeam).toBe("Nova Esports NA");
    expect(parsed.events[2]?.transferType).toBe("external_out");
    expect(parsed.events[2]?.toExternalTeam).toBe("Nova Esports NA");
    expect(parsed.events[3]?.transferType).toBe("external_in");
    expect(parsed.events[3]?.fromExternalTeam).toBe("N Hyper Esports");

    // All 39 domestic PEL clubs (including 西安SR, 青岛HHG, 江苏VS, 深圳Wolves, SMG, etc.)
    // are equal first-class franchises in PEL_FRANCHISES with their own tracks (no separate "pel_seat" tier).
    const pelClubWikitext = `
{{Transfer Row|date=2025-06-30|name=宝藏涛|flag=cn|team1=jteam|team2=Six Rabbits}}
{{Transfer Row|date=2026-01-12|name=诚c|flag=cn|team1=rw|team2=hhg}}
{{Transfer Row|date=2021-10-04|name=遗|flag=cn|team1=nv|team2=Nova Esports NA}}
{{Transfer Row|date=2023-03-19|name=遗|flag=cn|team1=Nova Esports NA|team2=nv}}
`;
    const pelClubParsed = parseTransferRows(pelClubWikitext, "Transfers/2025", matchFranchise);
    expect(pelClubParsed.events).toHaveLength(4);
    expect(pelClubParsed.events[0]?.transferType).toBe("permanent");
    expect(pelClubParsed.events[0]?.fromFranchiseId).toBe("jt");
    expect(pelClubParsed.events[0]?.toFranchiseId).toBe("sr");
    expect(pelClubParsed.events[1]?.transferType).toBe("permanent");
    expect(pelClubParsed.events[1]?.fromFranchiseId).toBe("rw");
    expect(pelClubParsed.events[1]?.toFranchiseId).toBe("hhg");
    // NV <-> Nova Esports NA is same-company regional division dispatch, NEVER a transfer
    expect(pelClubParsed.events[2]?.transferType).toBe("internal_dispatch");
    expect(pelClubParsed.events[2]?.fromFranchiseId).toBe("nv");
    expect(pelClubParsed.events[2]?.toExternalTeam).toBe("Nova Esports NA");
    expect(pelClubParsed.events[3]?.transferType).toBe("internal_return");
    expect(pelClubParsed.events[3]?.fromExternalTeam).toBe("Nova Esports NA");
    expect(pelClubParsed.events[3]?.toFranchiseId).toBe("nv");

    expect(classifyNonCoreClub("Nova Esports NA")?.tier).toBe("overseas");
    expect(classifyNonCoreClub("Nova Esports NA")?.badgeLabel).toBe("海外分部 · 同属 Nova");
    expect(classifyNonCoreClub("A Pure Competitor")?.tier).toBe("pen_domestic");

    // Club display parts: "[Region] [Code]" without redundant suffix duplication
    expect(splitClubDisplayParts("苏州Tianba", "Tianba")).toEqual({
      region: "苏州",
      code: "Tianba",
    });
    expect(splitClubDisplayParts("福州NV", "NV")).toEqual({
      region: "福州",
      code: "NV",
    });
    expect(splitClubDisplayParts("深圳Wolves", "Wolves")).toEqual({
      region: "深圳",
      code: "Wolves",
    });
    expect(splitClubDisplayParts("DKG", "DKG")).toEqual({
      region: null,
      code: "DKG",
    });
    expect(splitClubDisplayParts("Team Game", "TG")).toEqual({
      region: null,
      code: "Team Game",
    });
    expect(PEL_FRANCHISES.length).toBe(39);
  });

  it("parses both TeamCard (2021-2025) and TeamParticipants (2026+) official tournament rosters", () => {
    const legacyWikitext = `
==Participants==
{{TeamCard
|team=Tianba
|p1=青稚|p1flag=cn
|p2=顾居居|p2flag=cn
|c=Carrot|cflag=cn
}}
`;
    const modernWikitext = `
==Participants==
{{TeamParticipants|playerinfo=true
|{{Opponent|Tianba
  |players={{Persons
    |{{Person|青稚|flag=cn|team=}}
    |{{Person|雕稳健|flag=cn|team=}}
    |{{Person|Brong|flag=cn|role=coach|type=staff}}
  }}
  |qualification={{Qualification|method=invite|text=}}
}}
}}
`;
    const r2024 = parseTournamentPageRosters(legacyWikitext, "2024-Fall", matchFranchise);
    expect(r2024.map((r) => `${r.handle}:${r.role}`)).toEqual([
      "青稚:player",
      "顾居居:player",
      "Carrot:coach",
    ]);

    const r2026 = parseTournamentPageRosters(modernWikitext, "2026-Summer", matchFranchise);
    expect(r2026.map((r) => `${r.handle}:${r.role}`)).toEqual([
      "青稚:player",
      "雕稳健:player",
      "Brong:coach",
    ]);
  });

  it("reconciles active rosters strictly to 2026-Summer and refines earliest free_agent_in to debut_join", () => {
    const registry = new PlayerRegistry();
    const qzz = registry.upsertPlayer({
      liquipediaSlug: "Qzz",
      handle: "青稚",
      franchiseId: "tianba",
      status: "active",
      eventDate: "2023-08-02",
    });
    const gujuju = registry.upsertPlayer({
      liquipediaSlug: "GGbond",
      handle: "顾居居",
      franchiseId: "tianba",
      status: "active",
      eventDate: "2024-01-19",
    });

    const tournamentRosters = [
      {
        franchiseId: "tianba",
        playerId: qzz.id,
        seasonCode: "2026-Spring" as const,
        role: "player" as const,
      },
      {
        franchiseId: "tianba",
        playerId: gujuju.id,
        seasonCode: "2026-Spring" as const,
        role: "player" as const,
      },
      {
        franchiseId: "tianba",
        playerId: qzz.id,
        seasonCode: "2026-Summer" as const,
        role: "player" as const,
      },
    ];

    const sampleTransfers = [
      {
        playerId: qzz.id,
        fromFranchiseId: null,
        toFranchiseId: "tianba",
        transferDate: "2021-08-14",
        seasonCode: "2021-S3",
        transferType: "free_agent_in",
      },
    ];

    const stats = reconcilePlayerStatusesAndDebutTypes({
      playerRegistry: registry,
      tournamentRosters,
      transfers: sampleTransfers,
    });

    // Qzz stays active on Tianba, debut_join refined; GGbond (absent from 2026-Summer) becomes inactive & cleared!
    expect(qzz.status).toBe("active");
    expect(qzz.currentFranchiseId).toBe("tianba");
    expect(gujuju.status).toBe("inactive");
    expect(gujuju.currentFranchiseId).toBeNull();
    expect(sampleTransfers[0]?.transferType).toBe("debut_join");
    expect(stats.debutRefinedCount).toBe(1);

    // Authoritative 2026-Summer tournament roster prevents GGbond from bleeding into 2026-Summer teammates
    const { rosterRows } = buildBoundedSeasonRosters({
      playerRegistry: registry,
      squadMembers: [],
      transfers: [
        {
          playerId: gujuju.id,
          fromFranchiseId: "jt",
          toFranchiseId: "tianba",
          transferDate: "2024-01-19",
          rawDateText: "2024-01-19",
          datePrecision: "day",
          seasonCode: "2024-Spring",
          transferType: "permanent",
        },
      ],
      tournamentRosters,
    });
    expect(rosterRows.some((r) => r.playerId === gujuju.id && r.seasonCode === "2026-Summer")).toBe(
      false,
    );
    expect(rosterRows.some((r) => r.playerId === gujuju.id && r.seasonCode === "2026-Spring")).toBe(
      true,
    );
  });

  it("classifies extended staff titles and enriches OrganizationAuto real names without creating orphans or colliding homonyms", () => {
    expect(classifyPersonRole("Training Director")).toBe("manager");
    expect(classifyPersonRole("Training Supervisor")).toBe("manager");
    expect(classifyPersonRole("Leader")).toBe("manager");
    expect(classifyPersonRole("Teaching assistant")).toBe("coach");
    expect(classifyPersonRole("Player")).toBe("player");

    const tecFranchise = PEL_FRANCHISES.find((f) => f.id === "tec");
    expect(tecFranchise).toBeDefined();
    if (!tecFranchise) {
      return;
    }

    const parsed = parseTeamPage(
      `
==Organization==
===Active===
{{ActiveOrganizationAuto
|{{SquadAutoRow|flag=cn|id=ydd|name=Bao Yinjiya (鲍音吉雅)|joindate=2022-02-25}}
}}
===Former===
{{FormerOrganizationAuto
|{{SquadAutoRow|flag=cn|id=Ghost2020|name=Old Staff (旧人)|joindate=2020-01-01}}
}}
`,
      tecFranchise,
    );
    expect(parsed.organizationMembers).toHaveLength(2);
    expect(parsed.organizationMembers[0]?.realNameZh).toBe("鲍音吉雅");

    const registry = new PlayerRegistry();
    const yddPlayer = registry.upsertPlayer({
      liquipediaSlug: "Ydd (Liu Bo)",
      handle: "Ydd",
      realNameZh: "刘搏",
      realNamePinyin: "Liu Bo",
      role: "player",
    });
    const yddCoach = registry.upsertPlayer({
      liquipediaSlug: "Ydd",
      handle: "Ydd",
      role: "coach",
    });

    for (const member of parsed.organizationMembers) {
      registry.enrichFromOrganizationMember(member);
    }

    // TEC coach Ydd receives his real name; player Ydd (Liu Bo) is untouched; pre-2021 Ghost2020 is NOT created
    expect(yddCoach.realNameZh).toBe("鲍音吉雅");
    expect(yddCoach.realNamePinyin).toBe("Bao Yinjiya");
    expect(yddPlayer.realNameZh).toBe("刘搏");
    expect(registry.all()).toHaveLength(2);
  });

  it("coalesces split staff announcements within 1 day, deduplicates stale copy-paste rosters, and applies drop/supplemental overrides", () => {
    const { transfers: merged, coalescedCount } = coalesceSplitStaffTransfers(
      [
        {
          sourceKey: "k_join",
          playerId: "p_seven7",
          fromFranchiseId: null,
          toFranchiseId: "tjb",
          transferDate: "2025-12-05",
          rawDateText: "2025-12-05",
          seasonCode: "2026-Spring",
          windowType: "winter",
          transferType: "staff",
          roleFrom: null,
          roleTo: "Coach",
          notes: "回归 TJB",
        },
        {
          sourceKey: "k_leave",
          playerId: "p_seven7",
          fromFranchiseId: "tianba",
          toFranchiseId: null,
          transferDate: "2025-12-06",
          rawDateText: "2025-12-06",
          seasonCode: "2026-Spring",
          windowType: "winter",
          transferType: "staff",
          roleFrom: "Coach",
          roleTo: null,
          notes: "Tianba 告别",
        },
        // 6 days apart should NOT be coalesced
        {
          sourceKey: "k_far_leave",
          playerId: "p_nubi",
          fromFranchiseId: "ksg",
          toFranchiseId: null,
          transferDate: "2025-05-30",
          rawDateText: "2025-05-30",
          seasonCode: "2025-Summer",
          windowType: "summer",
          transferType: "staff",
          roleFrom: "Coach",
          roleTo: null,
        },
        {
          sourceKey: "k_far_join",
          playerId: "p_nubi",
          fromFranchiseId: null,
          toFranchiseId: "ag",
          transferDate: "2025-06-05",
          rawDateText: "2025-06-05",
          seasonCode: "2025-Summer",
          windowType: "summer",
          transferType: "staff",
          roleFrom: null,
          roleTo: "Coach",
        },
      ],
      1,
    );
    expect(coalescedCount).toBe(1);
    expect(merged).toHaveLength(3);
    expect(merged[0]?.fromFranchiseId).toBe("tianba");
    expect(merged[0]?.toFranchiseId).toBe("tjb");
    expect(merged[0]?.transferDate).toBe("2025-12-05");

    // Stale multi-club tournament copy-paste deduplication (朗朗 transferred AG -> JDG before 2025-Spring)
    const registry = new PlayerRegistry();
    const langlang = registry.upsertPlayer({
      liquipediaSlug: "Stoicizz",
      handle: "朗朗",
      role: "coach",
    });
    const { rosterRows } = buildBoundedSeasonRosters({
      playerRegistry: registry,
      squadMembers: [],
      transfers: [
        {
          playerId: langlang.id,
          fromFranchiseId: "ag",
          toFranchiseId: "jdg",
          transferDate: "2024-10-14",
          rawDateText: "2024-10-14",
          datePrecision: "day",
          seasonCode: "2024-Fall",
          transferType: "staff",
        },
      ],
      tournamentRosters: [
        { franchiseId: "ag", playerId: langlang.id, seasonCode: "2025-Spring", role: "coach" },
        { franchiseId: "jdg", playerId: langlang.id, seasonCode: "2025-Spring", role: "coach" },
      ],
    });
    expect(
      rosterRows.filter((r) => r.seasonCode === "2025-Spring").map((r) => r.franchiseId),
    ).toEqual(["jdg"]);

    // Transfer overrides: drop duplicate + fill missing toFranchiseId + add supplemental
    const beizhai = registry.upsertPlayer({ liquipediaSlug: "Beizhai", handle: "北斋" });
    const a6 = registry.upsertPlayer({ liquipediaSlug: "A6", handle: "A6" });
    const list: NewTransfer[] = [
      {
        sourceKey: "tr_dup",
        playerId: beizhai.id,
        fromFranchiseId: "kone",
        toFranchiseId: null,
        fromExternalTeam: null,
        toExternalTeam: null,
        transferDate: "2024-01-18",
        rawDateText: "2024-01-18",
        datePrecision: "day",
        seasonCode: "2024-Spring",
        windowType: "winter",
        transferType: "release",
        roleFrom: null,
        roleTo: null,
        feeCny: null,
        feeSource: "undisclosed",
        feeSourceNote: null,
        isTopBid: false,
        sourceUrl: null,
        sourcePage: "Transfers/2024/January",
        notes: null,
      },
    ];
    const ovStats = applyTransferOverrides({
      transfers: list,
      playerRegistry: registry,
      overrides: {
        entries: [
          {
            playerSlugOrHandle: "北斋",
            transferDate: "2024-01-18",
            matchFromFranchiseId: "kone",
            drop: true,
          },
        ],
        supplementalTransfers: [
          {
            playerSlugOrHandle: "A6",
            transferDate: "2021-10-15",
            seasonCode: "2021-S4",
            windowType: "fall",
            transferType: "loan",
            fromFranchiseId: "pai",
            toFranchiseId: "tt",
            roleTo: "Loan",
          },
        ],
      },
    });
    expect(ovStats).toEqual({ appliedCount: 0, droppedCount: 1, addedCount: 1 });
    expect(list).toHaveLength(1);
    expect(list[0]?.playerId).toBe(a6.id);
    expect(list[0]?.toFranchiseId).toBe("tt");
  });

  it("normalizes nationality codes to ISO-2 and blocks cross-country Infobox collisions", () => {
    expect(normalizeNationality("Mongolia")).toBe("mn");
    expect(normalizeNationality("Saudi Arabia")).toBe("sa");
    expect(normalizeNationality("Hong Kong")).toBe("hk");
    expect(normalizeNationality("CN")).toBe("cn");

    const registry = new PlayerRegistry();
    const hopeCn = registry.upsertPlayer({
      liquipediaSlug: "hope",
      handle: "Hope",
      nationality: "cn",
      role: "coach",
    });
    const alexMn = registry.upsertPlayer({
      liquipediaSlug: "Alex (Mongolian Player)",
      handle: "Alex",
      nationality: "Mongolia",
      role: "player",
    });
    expect(alexMn.nationality).toBe("mn");

    // Cross-region Saudi Hope & Malaysian Alex infoboxes MUST be rejected
    registry.applyPlayerInfobox({
      canonicalTitle: "Hope",
      id: "Hope",
      localId: null,
      alternateIds: [],
      realNameZh: null,
      realNamePinyin: "Abdullah Alshammari",
      country: "Saudi Arabia",
      wikiStatus: "active",
    });
    registry.applyPlayerInfobox({
      canonicalTitle: "Alex",
      id: "Alex",
      localId: null,
      alternateIds: ["AlexER"],
      realNameZh: null,
      realNamePinyin: "Alex Er Yong Fong",
      country: "Malaysia",
      wikiStatus: "inactive",
    });
    expect(hopeCn.realNamePinyin).toBeNull();
    expect(alexMn.realNamePinyin).toBeNull();

    // Authentic Mongolian infobox succeeds
    registry.applyPlayerInfobox({
      canonicalTitle: "Alex (Mongolian Player)",
      id: "Alex",
      localId: null,
      alternateIds: [],
      realNameZh: null,
      realNamePinyin: "Khuselbaatar Khatanbaatar",
      country: "Mongolia",
      wikiStatus: "active",
    });
    expect(alexMn.realNamePinyin).toBe("Khuselbaatar Khatanbaatar");
  });

  it("normalizes dirty Weibo URLs, rejects bare /u/ homepages, and selects player-specific TRef when ref[0] is copy-paste duplicated", () => {
    expect(normalizeSourceUrl("http://m.weibo.cn/status/4901992977141282?")).toBe(
      "https://m.weibo.cn/status/4901992977141282",
    );
    expect(
      normalizeSourceUrl(
        "https://share.api.weibo.cn/share/360641894,4856483706052197.html?weibo_id=4856483706052197",
      ),
    ).toBe("https://m.weibo.cn/detail/4856483706052197");
    expect(normalizeSourceUrl("https://weibo.com/7479063227/Lv65SxGxT/")).toBe(
      "https://weibo.com/7479063227/Lv65SxGxT",
    );
    expect(normalizeSourceUrl("https://www.weibo.com/u/6637426679")).toBeNull();

    const matchFranchise = createFranchiseMatcher(PEL_FRANCHISES);
    const wikitext = `
{{Transfer Row|date=2026-05-17|name=白小纯|flag=cn|team1=tec|team2=tjb esports|ref={{TRef|url=https://weibo.com/7479063227/QFPn3oaq1|title=宜春童家堡电子竞技俱乐部人员变动公告|publisher=宜春童家堡电子竞技俱乐部}} {{TRef|url=https://weibo.com/6292668589/QFUIHqhZu|title=#TEC白小纯断开连接#|publisher=湖南TEC和平精英分部}}}}
{{Transfer Row|date=2026-05-17|name=利威尔|flag=cn|team1=ste|team2=tjb esports|ref={{TRef|url=https://weibo.com/7479063227/QFPn3oaq1|title=宜春童家堡电子竞技俱乐部人员变动公告|publisher=宜春童家堡电子竞技俱乐部}}}}
`;
    const parsed = parseTransferRows(wikitext, "Player Transfers/2026/May", matchFranchise);
    expect(parsed.events).toHaveLength(2);
    expect(parsed.events[0]?.playerHandle).toBe("白小纯");
    expect(parsed.events[0]?.sourceUrl).toBe("https://weibo.com/6292668589/QFUIHqhZu");
    expect(parsed.events[0]?.notes).toBe("#TEC白小纯断开连接#");
    expect(parsed.events[1]?.playerHandle).toBe("利威尔");
    expect(parsed.events[1]?.sourceUrl).toBe("https://weibo.com/7479063227/QFPn3oaq1");
  });

  it("canonicalizes www.weibo.com, strips tracking queries, rejects mapp.api.weibo.cn, and resolves tournament source TRefs", () => {
    expect(normalizeSourceUrl("https://www.weibo.com/7307175708/KxdcOmVgG")).toBe(
      "https://weibo.com/7307175708/KxdcOmVgG",
    );
    expect(
      normalizeSourceUrl(
        "https://www.weibo.com/7073317448/KoRDY5DWM?from=page_1006067073317448_profile&wvr=6&mod=weibotime",
      ),
    ).toBe("https://weibo.com/7073317448/KoRDY5DWM");
    expect(
      normalizeSourceUrl("https://mapp.api.weibo.cn/fx/a830ac21ae1918f23a37ccf9a41c5d76.html"),
    ).toBeNull();
  });

  it("promotes dual-slot team1_2/role1_2=Loan and team2_2/role2_2=Loan into accurate loan_return / loan edges", () => {
    const matchFranchise = createFranchiseMatcher(PEL_FRANCHISES);
    const wikitext = `
{{Transfer Row|date=2022-01-09|name=纯杰 |flag=cn |team1=rsg |team1_2=dkg|role1=Inactive |role1_2=Loan|team2=rsg |ref={{TRef|type=tournament source|url=Douyu_Gold_League/Mobile/Season_3}}}}
{{Transfer Row|date=2023-08-27|name=Lolita|flag=cn|team1=teampai|role1=Inactive|team1_2=ag|role1_2=Loan|team2=teampai|role2=|ref={{TRef|type=tournament source|url=PUBG_Mobile_Global_Championship/2023/PEL}}}}
{{Transfer Row|date=2022-06-01|name=TestOut|flag=cn|team1=rsg|team2=rsg|role2=Inactive|team2_2=ste|role2_2=Loan|ref={{TRef|url=https://www.weibo.com/6144305093/KptCL2OlC}}}}
`;
    const parsed = parseTransferRows(wikitext, "Player Transfers/2022/January", matchFranchise);
    expect(parsed.events).toHaveLength(3);

    expect(parsed.events[0]?.playerHandle).toBe("纯杰");
    expect(parsed.events[0]?.transferType).toBe("loan_return");
    expect(parsed.events[0]?.fromFranchiseId).toBe("dkg");
    expect(parsed.events[0]?.toFranchiseId).toBe("rsg");
    expect(parsed.events[0]?.sourceUrl).toBe(
      "https://liquipedia.net/pubgmobile/Douyu_Gold_League/Mobile/Season_3",
    );

    expect(parsed.events[1]?.playerHandle).toBe("Lolita");
    expect(parsed.events[1]?.transferType).toBe("loan_return");
    expect(parsed.events[1]?.fromFranchiseId).toBe("ag");
    expect(parsed.events[1]?.toFranchiseId).toBe("pai");
    expect(parsed.events[1]?.sourceUrl).toBe(
      "https://liquipedia.net/pubgmobile/PUBG_Mobile_Global_Championship/2023/PEL",
    );

    expect(parsed.events[2]?.playerHandle).toBe("TestOut");
    expect(parsed.events[2]?.transferType).toBe("loan");
    expect(parsed.events[2]?.fromFranchiseId).toBe("rsg");
    expect(parsed.events[2]?.toFranchiseId).toBe("ste");
    expect(parsed.events[2]?.sourceUrl).toBe("https://weibo.com/6144305093/KptCL2OlC");
  });

  it("deduplicates redundant pre-transfer farewell release rows superseded by same-club permanent transfers", () => {
    const sample = [
      {
        sourceKey: "tr_rel",
        playerId: "p_98k",
        fromFranchiseId: "vs",
        toFranchiseId: null,
        fromExternalTeam: null,
        toExternalTeam: null,
        transferDate: "2026-01-11",
        rawDateText: "2026-01-11",
        seasonCode: "2026-Spring",
        windowType: "winter",
        transferType: "release",
        feeCny: null,
      },
      {
        sourceKey: "tr_perm",
        playerId: "p_98k",
        fromFranchiseId: "vs",
        toFranchiseId: "hhg",
        fromExternalTeam: null,
        toExternalTeam: null,
        transferDate: "2026-01-12",
        rawDateText: "2026-01-12",
        seasonCode: "2026-Spring",
        windowType: "winter",
        transferType: "permanent",
        feeCny: null,
      },
      {
        sourceKey: "tr_real_rel",
        playerId: "p_other",
        fromFranchiseId: "rsg",
        toFranchiseId: null,
        fromExternalTeam: null,
        toExternalTeam: null,
        transferDate: "2025-01-10",
        rawDateText: "2025-01-10",
        seasonCode: "2025-Spring",
        windowType: "winter",
        transferType: "release",
        feeCny: null,
      },
      {
        sourceKey: "tr_later_fa",
        playerId: "p_other",
        fromFranchiseId: null,
        toFranchiseId: "ag",
        fromExternalTeam: null,
        toExternalTeam: null,
        transferDate: "2025-01-15",
        rawDateText: "2025-01-15",
        seasonCode: "2025-Spring",
        windowType: "winter",
        transferType: "free_agent_in",
        feeCny: null,
      },
    ];

    const res = deduplicatePreTransferReleases(sample, 15);
    expect(res.droppedCount).toBe(1);
    expect(res.transfers.map((t) => t.sourceKey)).toEqual([
      "tr_perm",
      "tr_real_rel",
      "tr_later_fa",
    ]);
  });
});
