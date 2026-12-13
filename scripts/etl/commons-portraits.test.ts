import { describe, expect, it } from "vitest";
import {
  buildCommonsPortraitIndex,
  isValidPubgmPortraitFilename,
  matchCommonsPortraitForPlayer,
} from "./commons-portraits.js";

describe("commons-portraits filtering and club-history matching", () => {
  it("accepts real PEL portrait allowlist exceptions and rejects logos / non-PUBGM games", () => {
    expect(isValidPubgmPortraitFilename("PEL_2021_S3_大泉_2021_lightmode.jpg")).toBe(true);
    expect(isValidPubgmPortraitFilename("PEL_S3_2021_86_2021_lightmode.jpg")).toBe(true);
    expect(isValidPubgmPortraitFilename("PELS3_JDE_YDD.jpg")).toBe(true);

    // Reject logos, modes, and other games (KPL, LoL Worlds, VCT, Dota)
    expect(isValidPubgmPortraitFilename("Nova_Esports_2022_lightmode.png")).toBe(false);
    expect(isValidPubgmPortraitFilename("Four_Angry_Men_allmode.png")).toBe(false);
    expect(isValidPubgmPortraitFilename("KPL_2024_AG_Yinuo.jpg")).toBe(false);
    expect(isValidPubgmPortraitFilename("Worlds_2023_JDG_Knight.jpg")).toBe(false);
    expect(isValidPubgmPortraitFilename("VCT_2025_DRG_Vo0kashu.jpg")).toBe(false);
    expect(isValidPubgmPortraitFilename("PEL_2024_Team_Roster_Photo.jpg")).toBe(false);
  });

  it("disambiguates homonym players (e.g. multiple Ydd entities) strictly by club history", () => {
    const index = buildCommonsPortraitIndex([
      "PELS3_JDE_YDD.jpg",
      "PEL_2021_S3_大泉_2021_lightmode.jpg",
      "4AM_朔1812.jpg",
      "PEL_2021_S1_77H.jpg",
      "PEL_2022_Spring_STE_Wyy.jpg",
      "PEL_2024_Summer_STE_Wyy.jpg",
    ]);

    // Ydd (JDG / NV) matches PELS3_JDE_YDD.jpg because JDG is in franchiseIds
    const yddJdg = matchCommonsPortraitForPlayer(
      {
        id: "p_ydd_jdg",
        currentHandle: "Ydd",
        liquipediaSlug: "Ydd",
        aliases: [],
        franchiseIds: new Set(["jdg", "nv"]),
        isHomonym: true,
      },
      index,
    );
    expect(yddJdg?.filename).toBe("PELS3_JDE_YDD.jpg");
    expect(yddJdg?.matchedClub).toBe(true);

    // Ydd (Liu Bo, NV / Tianba) NEVER steals JDE Ydd's photo!
    const yddLiuBo = matchCommonsPortraitForPlayer(
      {
        id: "p_ydd_liubo",
        currentHandle: "Ydd",
        liquipediaSlug: "Ydd (Liu Bo)",
        aliases: [],
        franchiseIds: new Set(["nv", "tianba"]),
        isHomonym: true,
      },
      index,
    );
    expect(yddLiuBo).toBeNull();

    // QingChen never falsely matches 4AM_朔1812.jpg; ShuZhan never falsely matches PEL_2021_S1_77H.jpg
    expect(
      matchCommonsPortraitForPlayer(
        {
          id: "p_qingchen",
          currentHandle: "QingChen",
          liquipediaSlug: "QingChen",
          aliases: ["清晨"],
          franchiseIds: new Set(["4am"]),
          isHomonym: false,
        },
        index,
      ),
    ).toBeNull();
    expect(
      matchCommonsPortraitForPlayer(
        {
          id: "p_shuzhan",
          currentHandle: "ShuZhan",
          liquipediaSlug: "ShuZhan",
          aliases: [],
          franchiseIds: new Set(["rng", "kone"]),
          isHomonym: false,
        },
        index,
      ),
    ).toBeNull();

    // Prefers newest portrait year when multiple photos exist
    const wyyMatch = matchCommonsPortraitForPlayer(
      {
        id: "p_wyy",
        currentHandle: "Wyy",
        liquipediaSlug: "Wyy",
        aliases: [],
        franchiseIds: new Set(["ste", "tc"]),
        isHomonym: false,
      },
      index,
    );
    expect(wyyMatch?.filename).toBe("PEL_2024_Summer_STE_Wyy.jpg");

    // Allowlist exception matches 大泉
    const daquanMatch = matchCommonsPortraitForPlayer(
      {
        id: "p_daquan",
        currentHandle: "大泉",
        liquipediaSlug: "DaQuan",
        aliases: ["大泉"],
        franchiseIds: new Set(["st", "wbg", "wolves"]),
        isHomonym: false,
      },
      index,
    );
    expect(daquanMatch?.filename).toBe("PEL_2021_S3_大泉_2021_lightmode.jpg");
  });
});
