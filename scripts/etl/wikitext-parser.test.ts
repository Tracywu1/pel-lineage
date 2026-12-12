import { describe, expect, it } from "vitest";
import { createFranchiseMatcher, PEL_FRANCHISES } from "./pel-franchises.js";
import {
  deriveSeasonAndWindow,
  normalizeLiquipediaDate,
  parseTeamPage,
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

describe("splitRealName & deriveSeasonAndWindow", () => {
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

  it("maps dates to PEL season codes and transfer windows", () => {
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
    expect(deriveSeasonAndWindow("2024-05-15")).toEqual({
      seasonCode: "2024-Summer",
      windowType: "summer",
    });
    expect(deriveSeasonAndWindow("2025-05-18")).toEqual({
      seasonCode: "2025-Summer",
      windowType: "summer",
    });
    expect(deriveSeasonAndWindow("2025-06-10")).toEqual({
      seasonCode: "2025-Summer",
      windowType: "summer",
    });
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
    // 6 expanded PEL events (2 from multi-player act cn row), 0 overseas events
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

describe("parseTeamPage", () => {
  it("extracts PEL championships, multi-fee SquadAutoRow transfers, docs, and active squad real names", () => {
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
    expect(parsed.championships[1]).toEqual({
      seasonCode: "2025-Fall",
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
    expect(parsed.timelineFeeTransfers[2]?.sourceUrl).toBe(
      "https://www.weibo.com/7073317448/KoRDY5DWM",
    );

    expect(parsed.timelineDocs).toHaveLength(2);
    expect(parsed.squadMembers).toEqual([
      {
        handle: "小明",
        liquipediaSlug: "小明 (Jiang Jinhao)",
        realNamePinyin: "Jiang Jinhao",
        realNameZh: "蒋金豪",
        role: "player",
        squadSection: "active",
        joinedDate: "2024-06-24",
        leftDate: null,
      },
    ]);
  });
});
