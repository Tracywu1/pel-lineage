export type NonCoreClubTier = "pel_seat" | "pel_academy" | "pen_domestic" | "overseas";

export interface NonCoreClubInfo {
  canonicalName: string;
  tier: NonCoreClubTier;
  badgeLabel: string;
  /** Optional PEL active season range for historical/regional context */
  pelSpan?: string;
}

export interface ClubDisplayParts {
  /** Chinese city/province prefix (e.g. "苏州", "福州", "杭州"), or null when club has no regional prefix */
  region: string | null;
  /** Canonical short club code / name (e.g. "Tianba", "NV", "LGD", "DKG") */
  code: string;
}

/**
 * Splits a club's full regional Chinese name + canonical code into `[region] [code]` parts
 * so UI surfaces render `[Crest] 苏州 Tianba` / `[Crest] 福州 NV` cleanly without duplicating
 * the club code (eliminating redundant `Tianba 苏州Tianba` rendering).
 */
export function splitClubDisplayParts(
  canonicalNameZh: string,
  canonicalCode: string,
): ClubDisplayParts {
  const name = canonicalNameZh.trim();
  const code = canonicalCode.trim();
  if (!name || name.toLowerCase() === code.toLowerCase()) {
    return { region: null, code: code || name };
  }
  if (code.length > 0 && name.toLowerCase().endsWith(code.toLowerCase())) {
    const prefix = name.slice(0, name.length - code.length).trim();
    if (prefix.length > 0) {
      return { region: prefix, code };
    }
  }
  const cjkPrefixMatch = /^([\u4e00-\u9fff]{2,3})([A-Za-z0-9].*)$/.exec(name);
  if (cjkPrefixMatch?.[1] && cjkPrefixMatch[2]) {
    return { region: cjkPrefixMatch[1], code: cjkPrefixMatch[2] };
  }
  return { region: null, code: name };
}

interface ClubRule extends NonCoreClubInfo {
  aliases: readonly string[];
}

const NON_CORE_CLUB_RULES: readonly ClubRule[] = [
  // --- 1. PEL clubs (kept as fallback lookup in case raw text isn't matched to a franchise ID) ---
  {
    canonicalName: "江苏VS",
    tier: "pel_seat",
    badgeLabel: "PEL 俱乐部",
    aliases: ["vision esports", "vs", "js vs", "江苏vs"],
  },
  {
    canonicalName: "西安SR",
    tier: "pel_seat",
    badgeLabel: "PEL 俱乐部",
    aliases: ["six rabbits", "sr", "xian sr", "西安sr", "西安sr (six rabbits)"],
  },
  {
    canonicalName: "北京DRG",
    tier: "pel_seat",
    badgeLabel: "PEL 俱乐部",
    aliases: ["drg", "dragon ranger gaming", "北京drg"],
  },
  {
    canonicalName: "北京KBG",
    tier: "pel_seat",
    badgeLabel: "PEL 俱乐部",
    aliases: ["kbg", "keep best gaming", "北京kbg"],
  },
  {
    canonicalName: "青岛HHG",
    tier: "pel_seat",
    badgeLabel: "PEL 俱乐部",
    aliases: ["hhg", "hao han gaming", "hhg 浩瀚", "青岛hhg"],
  },
  {
    canonicalName: "南京LTG",
    tier: "pel_seat",
    badgeLabel: "PEL 俱乐部",
    aliases: ["ltg", "lt gaming", "南京ltg"],
  },
  {
    canonicalName: "浙江Crab",
    tier: "pel_seat",
    badgeLabel: "PEL 俱乐部",
    aliases: ["crab", "crab esports", "浙江crab"],
  },
  {
    canonicalName: "东莞ETK",
    tier: "pel_seat",
    badgeLabel: "PEL 俱乐部",
    aliases: ["etk", "etk-sports", "everyone take dreams e-sports", "东莞etk"],
  },
  {
    canonicalName: "PeRo",
    tier: "pel_seat",
    badgeLabel: "PEL 俱乐部",
    aliases: ["pero", "petrichor road"],
  },
  {
    canonicalName: "SMG",
    tier: "pel_seat",
    badgeLabel: "PEL 俱乐部",
    aliases: ["smg", "smg mobile", "team smg", "still moving under gunfire"],
  },
  {
    canonicalName: "深圳Wolves",
    tier: "pel_seat",
    badgeLabel: "PEL 俱乐部",
    aliases: [
      "wolves",
      "wolves esports",
      "深圳狼队",
      "深圳wolves",
      "重庆狼队",
      "重庆狼队 (wolves)",
    ],
  },
  {
    canonicalName: "DKG",
    tier: "pel_seat",
    badgeLabel: "PEL 俱乐部",
    aliases: ["dkg", "da kun gaming", "da kun gaming m", "dkg 大鲲"],
  },
  {
    canonicalName: "Q9",
    tier: "pel_seat",
    badgeLabel: "PEL 俱乐部",
    aliases: ["q9", "q9 mobile", "qing jiu club", "q9 情久"],
  },
  {
    canonicalName: "RNG",
    tier: "pel_seat",
    badgeLabel: "PEL 俱乐部",
    aliases: ["rng", "rng mobile", "royal never give up"],
  },
  {
    canonicalName: "Team Game",
    tier: "pel_seat",
    badgeLabel: "PEL 俱乐部",
    aliases: ["team game", "tg"],
  },
  {
    canonicalName: "YQL",
    tier: "pel_seat",
    badgeLabel: "PEL 俱乐部",
    aliases: ["yql", "yiqilang", "yql 弈棋狼"],
  },
  {
    canonicalName: "GM5",
    tier: "pel_seat",
    badgeLabel: "PEL 俱乐部",
    aliases: ["gm5", "give me five"],
  },
  {
    canonicalName: "ELG",
    tier: "pel_seat",
    badgeLabel: "PEL 俱乐部",
    aliases: ["elg", "elite esports", "elg (elite)"],
  },
  {
    canonicalName: "LGE",
    tier: "pel_seat",
    badgeLabel: "PEL 俱乐部",
    aliases: ["lge", "lge mobile"],
  },

  // --- 2. PEL youth / academy / second-team squads ---
  {
    canonicalName: "AG.Fox Black",
    tier: "pel_academy",
    badgeLabel: "青训 / 二队",
    aliases: ["agfox black", "ag.fox black"],
  },
  {
    canonicalName: "LGD Gaming Youth",
    tier: "pel_academy",
    badgeLabel: "青训 / 二队",
    aliases: ["lgd gaming youth", "lgd youth"],
  },
  {
    canonicalName: "Tong Jia Bao Youth",
    tier: "pel_academy",
    badgeLabel: "青训 / 二队",
    aliases: ["tong jia bao youth", "tjb youth"],
  },
  {
    canonicalName: "TeamPai.N",
    tier: "pel_academy",
    badgeLabel: "青训 / 二队",
    aliases: ["teampai.n"],
  },

  // --- 3. Genuine overseas / international PUBG Mobile clubs ---
  {
    canonicalName: "Nova Esports NA",
    tier: "overseas",
    badgeLabel: "海外分部 · 同属 Nova",
    aliases: ["nova na", "nova esports na"],
  },
  {
    canonicalName: "N Hyper Esports",
    tier: "overseas",
    badgeLabel: "外赛区",
    aliases: ["n hyper esports"],
  },
  {
    canonicalName: "Super Lazy Reflex",
    tier: "overseas",
    badgeLabel: "外赛区",
    aliases: ["super lazy reflex"],
  },
  {
    canonicalName: "The Infinity",
    tier: "overseas",
    badgeLabel: "外赛区",
    aliases: ["the infinity"],
  },
  {
    canonicalName: "IHC Esports",
    tier: "overseas",
    badgeLabel: "外赛区",
    aliases: ["ihc esports", "ihc"],
  },
  {
    canonicalName: "Stronger Esports",
    tier: "overseas",
    badgeLabel: "外赛区",
    aliases: ["stronger esports"],
  },
  {
    canonicalName: "Lazarus",
    tier: "overseas",
    badgeLabel: "外赛区",
    aliases: ["lazarus"],
  },
  {
    canonicalName: "NASR Esports",
    tier: "overseas",
    badgeLabel: "外赛区",
    aliases: ["nasr esports", "nasr"],
  },
  {
    canonicalName: "Genexus",
    tier: "overseas",
    badgeLabel: "外赛区",
    aliases: ["genexus"],
  },
  {
    canonicalName: "ABC Esports",
    tier: "overseas",
    badgeLabel: "外赛区",
    aliases: ["abc esports"],
  },

  // --- 4. Domestic PEN / non-PEL clubs (pretty capitalization) ---
  {
    canonicalName: "APC (A Pure Competitor)",
    tier: "pen_domestic",
    badgeLabel: "PEN / 次级联赛",
    aliases: ["a pure competitor", "apc", "apc (a pure competitor)"],
  },
  {
    canonicalName: "马家班",
    tier: "pen_domestic",
    badgeLabel: "PEN / 次级联赛",
    aliases: ["马家班", "ma jia ban"],
  },
  {
    canonicalName: "XingYue Esports",
    tier: "pen_domestic",
    badgeLabel: "PEN / 次级联赛",
    aliases: ["xingyue esports"],
  },
  {
    canonicalName: "TCG",
    tier: "pen_domestic",
    badgeLabel: "PEN / 次级联赛",
    aliases: ["tcg"],
  },
  {
    canonicalName: "Good Luck",
    tier: "pen_domestic",
    badgeLabel: "PEN / 次级联赛",
    aliases: ["good luck"],
  },
  {
    canonicalName: "Treasure Ship Gaming",
    tier: "pen_domestic",
    badgeLabel: "PEN / 次级联赛",
    aliases: ["treasure ship gaming"],
  },
  {
    canonicalName: "Marvel Gaming",
    tier: "pen_domestic",
    badgeLabel: "PEN / 次级联赛",
    aliases: ["marvel gaming"],
  },
  {
    canonicalName: "Lao Yue Gou",
    tier: "pen_domestic",
    badgeLabel: "PEN / 次级联赛",
    aliases: ["lao yue gou"],
  },
  {
    canonicalName: "Distinct Xanadu",
    tier: "pen_domestic",
    badgeLabel: "PEN / 次级联赛",
    aliases: ["distinct xanadu"],
  },
  {
    canonicalName: "Zhu Meng (逐梦)",
    tier: "pen_domestic",
    badgeLabel: "PEN / 次级联赛",
    aliases: ["zm", "zhu meng", "逐梦", "zhu meng (逐梦)"],
  },
  {
    canonicalName: "HYK1",
    tier: "pen_domestic",
    badgeLabel: "PEN / 次级联赛",
    aliases: ["hyk1"],
  },
  {
    canonicalName: "NWG Esports",
    tier: "pen_domestic",
    badgeLabel: "PEN / 次级联赛",
    aliases: ["nwg esports", "nwg"],
  },
  {
    canonicalName: "FPX Mobile",
    tier: "pen_domestic",
    badgeLabel: "PEN / 次级联赛",
    aliases: ["fpx mobile", "fpx"],
  },
  {
    canonicalName: "King Club",
    tier: "pen_domestic",
    badgeLabel: "PEN / 次级联赛",
    aliases: ["king club"],
  },
  {
    canonicalName: "B1U E-Sports Dream",
    tier: "pen_domestic",
    badgeLabel: "PEN / 次级联赛",
    aliases: ["b1u e-sports dream"],
  },
];

const CLUB_RULE_BY_KEY = new Map<string, NonCoreClubInfo>();
for (const rule of NON_CORE_CLUB_RULES) {
  const info: NonCoreClubInfo = {
    canonicalName: rule.canonicalName,
    tier: rule.tier,
    badgeLabel: rule.badgeLabel,
    ...(rule.pelSpan ? { pelSpan: rule.pelSpan } : {}),
  };
  CLUB_RULE_BY_KEY.set(rule.canonicalName.toLowerCase(), info);
  for (const alias of rule.aliases) {
    CLUB_RULE_BY_KEY.set(alias.toLowerCase(), info);
  }
}

/**
 * Classifies any external (non-franchise) club name into one of 4 accurate domain tiers:
 * - `pel_seat`: PEL club fallback (for raw text before franchise matching)
 * - `pel_academy`: PEL club youth/academy rosters (e.g. LGD Gaming Youth, AG.Fox Black)
 * - `overseas`: International / overseas PUBG Mobile clubs (e.g. Nova Esports NA, N Hyper Esports)
 * - `pen_domestic`: Domestic PEN / secondary-tier non-PEL clubs (e.g. APC, 马家班, Marvel Gaming)
 */
export function classifyNonCoreClub(rawName: string | null | undefined): NonCoreClubInfo | null {
  if (!rawName) {
    return null;
  }
  const cleaned = rawName.trim().replace(/\s+/g, " ");
  if (cleaned.length === 0) {
    return null;
  }
  const exact = CLUB_RULE_BY_KEY.get(cleaned.toLowerCase());
  if (exact) {
    return exact;
  }
  if (/(youth|academy|trainee|青训|二队)/i.test(cleaned)) {
    return {
      canonicalName: cleaned,
      tier: "pel_academy",
      badgeLabel: "青训 / 二队",
    };
  }
  return {
    canonicalName: cleaned,
    tier: "pen_domestic",
    badgeLabel: "次级 / 非PEL",
  };
}
