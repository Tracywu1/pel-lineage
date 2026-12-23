import { describe, expect, it } from "vitest";
import {
  isDomesticOrManualSource,
  readRasterDimensions,
  shouldReplaceAvatarSource,
} from "./avatar-sources.js";
import {
  buildBosPortraitDownloadUrls,
  buildPlayerLookupIndex,
  type CandidatePlayer,
  deriveTencentLegacyPortraitUrl,
  extractTencentPlayerPortraits,
  isVerifiedPelBaikeCard,
  matchKeyToUniquePlayer,
  splitTencentClubPrefixedName,
} from "./fetch-cn-avatars.js";
import { extractCandidateGpDataUrls, parseJsonOrJsonp } from "./fetch-gp-official-json.js";

function makePlayer(overrides: Partial<CandidatePlayer>): CandidatePlayer {
  return {
    id: "p_test_00000001",
    liquipediaSlug: "TestPlayer",
    currentHandle: "TestPlayer",
    realNameZh: null,
    realNamePinyin: null,
    primaryRole: "player",
    status: "active",
    currentFranchiseId: "tjb",
    currentClubCode: "TJB",
    currentClubName: "宜春童家堡",
    aliases: [],
    teammateCount: 10,
    transferCount: 2,
    priorityScore: 1012,
    ...overrides,
  };
}

describe("avatar-sources priority hierarchy", () => {
  it("always lets domestic and manual portraits overwrite Liquipedia fallbacks", () => {
    expect(shouldReplaceAvatarSource("liquipedia_infobox", "cn_baike")).toBe(true);
    expect(shouldReplaceAvatarSource("liquipedia_commons", "cn_official")).toBe(true);
    expect(shouldReplaceAvatarSource("cn_baike", "cn_official")).toBe(true);
    expect(shouldReplaceAvatarSource("cn_official", "manual_url")).toBe(true);
    expect(shouldReplaceAvatarSource("manual_url", "manual_inbox")).toBe(true);
  });

  it("blocks Liquipedia fallbacks from ever overwriting domestic or manual portraits", () => {
    expect(shouldReplaceAvatarSource("cn_baike", "liquipedia_infobox")).toBe(false);
    expect(shouldReplaceAvatarSource("cn_official", "liquipedia_infobox")).toBe(false);
    expect(shouldReplaceAvatarSource("manual_inbox", "liquipedia_commons")).toBe(false);
    expect(shouldReplaceAvatarSource("manual_url", "cn_baike")).toBe(false);
    expect(isDomesticOrManualSource("cn_baike")).toBe(true);
    expect(isDomesticOrManualSource("liquipedia_infobox")).toBe(false);
  });

  it("lets an HD portrait rescue a sub-HD thumbnail despite lower provenance rank", () => {
    expect(
      shouldReplaceAvatarSource("cn_official", "cn_baike", {
        existingWidthPx: 100,
        incomingWidthPx: 690,
      }),
    ).toBe(true);
    expect(
      shouldReplaceAvatarSource("cn_baike", "liquipedia_commons", {
        existingWidthPx: 120,
        incomingWidthPx: 1024,
      }),
    ).toBe(true);
  });

  it("never lets a sub-HD candidate overwrite an existing HD portrait", () => {
    expect(
      shouldReplaceAvatarSource("cn_baike", "liquipedia_infobox", {
        existingWidthPx: 690,
        incomingWidthPx: 100,
      }),
    ).toBe(false);
    expect(
      shouldReplaceAvatarSource("cn_official", "manual_url", {
        existingWidthPx: 1024,
        incomingWidthPx: 150,
      }),
    ).toBe(false);
  });

  it("keeps provenance rank authoritative when both candidates are above the HD floor", () => {
    expect(
      shouldReplaceAvatarSource("cn_official", "liquipedia_infobox", {
        existingWidthPx: 512,
        incomingWidthPx: 1024,
      }),
    ).toBe(false);
    expect(
      shouldReplaceAvatarSource("cn_baike", "cn_baike", {
        existingWidthPx: 512,
        incomingWidthPx: 900,
      }),
    ).toBe(false);
    expect(
      shouldReplaceAvatarSource("cn_baike", "cn_baike", {
        existingWidthPx: 512,
        incomingWidthPx: 900,
        allowSameTierRefresh: true,
      }),
    ).toBe(true);
  });
});

describe("readRasterDimensions", () => {
  it("reads intrinsic size from a PNG IHDR chunk", () => {
    const png = Buffer.alloc(33);
    png.write("\x89PNG", 0, "ascii");
    png.writeUInt32BE(640, 16);
    png.writeUInt32BE(900, 20);
    expect(readRasterDimensions(png)).toEqual({ width: 640, height: 900 });
  });

  it("scans JPEG start-of-frame markers and skips entropy/DHT segments", () => {
    const buf = Buffer.from([
      0xff,
      0xd8, // SOI
      0xff,
      0xe0,
      0x00,
      0x04,
      0x11,
      0x22, // APP0, segment length 4
      0xff,
      0xc4,
      0x00,
      0x02,
      0x00, // DHT (must not be mistaken for SOF)
      0xff,
      0xc2,
      0x00,
      0x11,
      0x08,
      0x02,
      0xd0,
      0x01,
      0x90,
      0x03,
      0x01, // SOF2 400x720
    ]);
    expect(readRasterDimensions(buf)).toEqual({ width: 400, height: 720 });
  });

  it("returns null for truncated or unrecognized buffers", () => {
    expect(readRasterDimensions(Buffer.from("not an image at all, just text"))).toBeNull();
    expect(readRasterDimensions(Buffer.alloc(4))).toBeNull();
  });
});

describe("isVerifiedPelBaikeCard anti-false-positive guard", () => {
  it("accepts genuine PEL players and coaches with matching identity", () => {
    expect(
      isVerifiedPelBaikeCard(
        {
          title: "王嘉周",
          desc: "《和平精英》职业选手",
          abstract: "王嘉周，游戏ID：任，中国《和平精英》职业选手。",
          card: [{ name: "中文名", value: ["王嘉周"] }],
        },
        { currentHandle: "任", realNameZh: "王嘉周" },
        ["Ren"],
      ),
    ).toBe(true);

    expect(
      isVerifiedPelBaikeCard(
        {
          title: "Temka",
          desc: "深圳STE电子竞技俱乐部原教练",
          abstract: "Temka，原深圳STE战队教练。",
        },
        { currentHandle: "Temka", realNameZh: null },
        [],
      ),
    ).toBe(true);
  });

  it("rejects actors, novel characters, martyrs, and non-PEL esports players", () => {
    // Actor with same real name as 77H (徐舟航)
    expect(
      isVerifiedPelBaikeCard(
        {
          title: "徐舟航",
          desc: "演员",
          abstract: "徐舟航，中国内地男演员，曾参演和平精英相关电竞短剧。",
        },
        { currentHandle: "77H", realNameZh: "徐舟航" },
        [],
      ),
    ).toBe(false);

    // Novel character 白小纯
    expect(
      isVerifiedPelBaikeCard(
        {
          title: "白小纯",
          desc: "长篇玄幻小说《一念永恒》及其衍生作品中的角色",
          abstract: "白小纯是耳根创作的仙侠小说主角。",
        },
        { currentHandle: "白小纯", realNameZh: "陈礼根" },
        ["xc"],
      ),
    ).toBe(false);

    // Martyr 陈礼根
    expect(
      isVerifiedPelBaikeCard(
        {
          title: "陈礼根",
          desc: "广东省东莞市望牛墩籍烈士",
          abstract: "陈礼根，革命烈士。",
        },
        { currentHandle: "白小纯", realNameZh: "陈礼根" },
        ["xc"],
      ),
    ).toBe(false);

    // Rhythm Master player 黄晨龙 (not PEL)
    expect(
      isVerifiedPelBaikeCard(
        {
          title: "黄晨龙",
          desc: "节奏大师职业选手",
          abstract: "黄晨龙，游戏ID阿龙，节奏大师职业选手。",
        },
        { currentHandle: "阿龙", realNameZh: null },
        [],
      ),
    ).toBe(false);

    // Conflicting Chinese real name
    expect(
      isVerifiedPelBaikeCard(
        {
          title: "张三",
          desc: "《和平精英》职业选手",
          abstract: "张三，别名测试。",
          card: [{ name: "中文名", value: ["张三"] }],
        },
        { currentHandle: "测试", realNameZh: "李四" },
        [],
      ),
    ).toBe(false);
  });
});

describe("buildBosPortraitDownloadUrls", () => {
  it("uses bare original BOS object URL first and keeps original API URL as fallback to avoid HTTP 400", () => {
    const res = buildBosPortraitDownloadUrls(
      "https://bkimg.cdn.bcebos.com/pic/abc123?x-bce-process=image/format,f_auto",
    );
    expect(res.preferredUrl).toBe("https://bkimg.cdn.bcebos.com/pic/abc123");
    expect(res.fallbackUrl).toBe(
      "https://bkimg.cdn.bcebos.com/pic/abc123?x-bce-process=image/format,f_auto",
    );
  });
});

describe("extractTencentPlayerPortraits & matchKeyToUniquePlayer", () => {
  it("recursively extracts nested Tencent PEL player avatar entries", () => {
    const sample = {
      code: 0,
      data: {
        teams: [
          {
            team_name: "TJB",
            members: [
              {
                player_name: "白小纯",
                real_name: "陈礼根",
                head_img: "//game.gtimg.cn/images/gp/act/a20210207match_data/player/60010399.png",
              },
            ],
          },
        ],
      },
    };
    const extracted = extractTencentPlayerPortraits(sample);
    expect(extracted).toHaveLength(1);
    expect(extracted[0]?.names).toEqual(["白小纯", "陈礼根"]);
    expect(extracted[0]?.imageUrl).toBe(
      "https://game.gtimg.cn/images/gp/act/a20210207match_data/player/60010399.png",
    );
  });

  it("resolves unique inbox filenames by playerId, handle, realNameZh, or unique active tie-break", () => {
    const pXc = makePlayer({
      id: "p_xc_207f5c1d",
      currentHandle: "白小纯",
      realNameZh: "陈礼根",
      aliases: ["xc"],
    });
    const pYddActive = makePlayer({
      id: "p_ydd_active",
      currentHandle: "Ydd",
      status: "active",
    });
    const pYddRetired = makePlayer({
      id: "p_ydd_retired",
      currentHandle: "Ydd",
      status: "retired",
    });
    const pDup1 = makePlayer({ id: "p_dup_1", currentHandle: "Dup", status: "inactive" });
    const pDup2 = makePlayer({ id: "p_dup_2", currentHandle: "Dup", status: "inactive" });

    const idx = buildPlayerLookupIndex([pXc, pYddActive, pYddRetired, pDup1, pDup2]);
    expect(matchKeyToUniquePlayer("p_xc_207f5c1d", idx).player?.id).toBe("p_xc_207f5c1d");
    expect(matchKeyToUniquePlayer("白小纯", idx).player?.id).toBe("p_xc_207f5c1d");
    expect(matchKeyToUniquePlayer("陈礼根", idx).player?.id).toBe("p_xc_207f5c1d");
    expect(matchKeyToUniquePlayer("XC", idx).player?.id).toBe("p_xc_207f5c1d");
    expect(matchKeyToUniquePlayer("Ydd", idx).player?.id).toBe("p_ydd_active");
    expect(matchKeyToUniquePlayer("Dup", idx).player).toBeNull();
  });

  it("handles Tencent Hungarian fields (sPlayerName / sHeadImg), prefers headshot over full_body, and ignores team_logo", () => {
    const sample = {
      list: [
        {
          sPlayerName: "白小纯",
          sRealName: "陈礼根",
          team_logo: "https://game.gtimg.cn/images/gp/pel/team_logo_tjb.png",
          full_body: "https://game.gtimg.cn/images/gp/pel/fullbody_xc.png",
          sHeadImg: "https://game.gtimg.cn/images/gp/act/a20210207match_data/player/60010399.png",
        },
        {
          sName: "TJB",
          team_logo: "https://game.gtimg.cn/images/gp/pel/team_logo_tjb.png",
        },
      ],
    };
    const extracted = extractTencentPlayerPortraits(sample);
    expect(extracted).toHaveLength(1);
    expect(extracted[0]?.names).toEqual(["白小纯", "陈礼根"]);
    expect(extracted[0]?.imageUrl).toBe(
      "https://game.gtimg.cn/images/gp/act/a20210207match_data/player/60010399.png",
    );
  });
  it("extracts 2026PEL_S2 hpjyesport icon portraits, strips club prefixes, rejects news thumbnails, and disambiguates homonyms by club", () => {
    expect(splitTencentClubPrefixedName("杭州LGD・阿福")).toEqual({
      handle: "阿福",
      clubHint: "杭州LGD",
    });
    expect(splitTencentClubPrefixedName("福州NV・Ydd")).toEqual({
      handle: "Ydd",
      clubHint: "福州NV",
    });

    const apiPayload = {
      data: {
        score_list: [
          {
            club_name: "福州NV",
            club_logo: "https://res.hpjyesport.qq.com/hpjy/static/image/team/tga/2026PEL_S2/nv.png",
            player_list: [
              {
                uid: "60010300",
                player_name: "福州NV・Ydd",
                icon: "https://res.hpjyesport.qq.com/hpjy/static/image/player/default/2026PEL_S2/60010300.png",
              },
            ],
          },
        ],
        news: [
          {
            player_name: "天",
            head_img: "https://static.gametalk.qq.com/image/182/article_cover.jpg",
          },
        ],
      },
    };

    const extracted = extractTencentPlayerPortraits(apiPayload);
    // The 100×100 current-season thumbnail is kept only as a fallback; its 400×400 legacy twin wins.
    expect(extracted.map((e) => e.imageUrl)).toEqual([
      "https://game.gtimg.cn/images/gp/act/a20210207match_data/player/60010300.png",
      "https://res.hpjyesport.qq.com/hpjy/static/image/player/default/2026PEL_S2/60010300.png",
    ]);
    expect(extracted[0]?.names).toEqual(["Ydd", "福州NV・Ydd"]);
    expect(extracted[0]?.clubHint).toBe("福州NV");

    const pYddNv = makePlayer({
      id: "p_ydd_nv",
      currentHandle: "Ydd",
      currentClubCode: "NV",
      currentClubName: "重庆NV",
      status: "active",
    });
    const pYddTec = makePlayer({
      id: "p_ydd_tec",
      currentHandle: "Ydd",
      currentClubCode: "TEC",
      currentClubName: "长沙TEC",
      status: "active",
    });
    const idx = buildPlayerLookupIndex([pYddNv, pYddTec]);
    expect(matchKeyToUniquePlayer("Ydd", idx, "福州NV").player?.id).toBe("p_ydd_nv");
  });
});

describe("deriveTencentLegacyPortraitUrl", () => {
  it("maps a current-season 100x100 thumbnail to its 400x400 legacy twin by uid", () => {
    expect(
      deriveTencentLegacyPortraitUrl(
        "https://res.hpjyesport.qq.com/hpjy/static/image/player/default/2026PEL_S2/60430809.png",
      ),
    ).toBe("https://game.gtimg.cn/images/gp/act/a20210207match_data/player/60430809.png");
  });

  it("returns null when the URL carries no numeric player uid", () => {
    expect(
      deriveTencentLegacyPortraitUrl("https://res.hpjyesport.qq.com/hpjy/team/logo.png"),
    ).toBeNull();
  });
});

describe("fetch-gp-official-json helpers", () => {
  it("parses strict JSON, JSONP callbacks, and JS data assignments", () => {
    expect(parseJsonOrJsonp('{"players":[{"name":"白小纯"}]}')).toEqual({
      players: [{ name: "白小纯" }],
    });
    expect(parseJsonOrJsonp('pelCallback({"code":0,"data":[1,2]});')).toEqual({
      code: 0,
      data: [1, 2],
    });
    expect(parseJsonOrJsonp('try{cb_123({"ok":true})}catch(e){}')).toEqual({ ok: true });
    expect(parseJsonOrJsonp('var pelRoster = [{"sPlayerName":"花花"}];')).toEqual([
      { sPlayerName: "花花" },
    ]);
  });

  it("extracts gp.qq.com zlkdatasys/match JSON URLs while filtering analytics and vendor scripts", () => {
    const html = `
      <script src="//ossweb-img.qq.com/images/js/jquery-1.11.3.min.js"></script>
      <script src="//gp.qq.com/zlkdatasys/data_zlk_pel_players.json"></script>
      <script>const api = "https://apps.game.qq.com/gp/pel/roster.json?v=1";</script>
      <script src="https://pingjs.qq.com/tcss.ping.https.js"></script>
    `;
    const urls = extractCandidateGpDataUrls(html, "https://gp.qq.com/match/");
    expect(urls).toEqual([
      "https://gp.qq.com/zlkdatasys/data_zlk_pel_players.json",
      "https://apps.game.qq.com/gp/pel/roster.json?v=1",
    ]);
  });
});
