import { describe, expect, it } from "vitest";
import { buildPelSeasonIds, extractRosterEntries } from "./fetch-gp-roster-api.js";

describe("buildPelSeasonIds", () => {
  it("covers every PEL season from 2021 to the current year, both splits", () => {
    const ids = buildPelSeasonIds(2026);
    expect(ids).toContain("2021PEL_S1");
    expect(ids).toContain("2026PEL_S2");
    expect(ids).toHaveLength(12);
    expect(ids).not.toContain("2020PEL_S1");
  });
});

describe("extractRosterEntries", () => {
  it("keys entries by uid even when a season payload carries no portrait URLs at all", () => {
    // 2023PEL_S1 returns 107 roster rows with `uid` + `player_name` but no `icon` field, which is why
    // joining on portrait URLs silently produced zero candidates for that season.
    const payload = {
      data: {
        score_list: [
          {
            club_name: "北京WBG",
            player_list: [
              { uid: "60010511", player_name: "北京WBG・导师", general_kill_num: "41" },
            ],
          },
        ],
      },
    };
    expect(extractRosterEntries(payload, "2023PEL_S1")).toEqual([
      {
        uid: "60010511",
        names: ["北京WBG・导师", "导师"],
        clubHints: ["北京WBG"],
        seasonIds: ["2023PEL_S1"],
      },
    ]);
  });

  it("drops rows without a numeric uid so stats-only placeholders cannot become portraits", () => {
    const payload = {
      data: {
        score_list: [
          {
            club_name: "苏州Tianba",
            player_list: [
              { uid: "", player_name: "青稚" },
              { player_name: "无 uid 选手" },
              { uid: "coach_1", player_name: "教练" },
            ],
          },
        ],
      },
    };
    expect(extractRosterEntries(payload, "2025PEL_S1")).toEqual([]);
  });

  it("merges the roster row and its portrait URL into one uid entry", () => {
    const payload = {
      data: {
        score_list: [
          {
            club_name: "杭州LGD",
            player_list: [
              {
                uid: "60276732",
                player_name: "杭州LGD・阿福",
                icon: "https://res.hpjyesport.qq.com/hpjy/static/image/player/default/2026PEL_S2/60276732.png",
              },
            ],
          },
        ],
      },
    };
    const entries = extractRosterEntries(payload, "2026PEL_S2");
    expect(entries).toHaveLength(1);
    expect(entries[0]?.uid).toBe("60276732");
    expect(entries[0]?.names).toEqual(["杭州LGD・阿福", "阿福"]);
  });
});
