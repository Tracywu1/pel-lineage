export interface PelFranchiseConfig {
  id: string;
  canonicalCode: string;
  canonicalNameZh: string;
  canonicalNameEn: string;
  liquipediaPage: string;
  liquipediaAliases: string[];
  /**
   * Short or internationally shared abbreviations that require Chinese/PEL
   * context (flag=cn/hk/tw/mo, CJK handle, or Chinese ref URL/title) to avoid
   * colliding with non-PEL overseas PUBG Mobile teams.
   */
  ambiguousAliases?: string[];
  logoUrl: string;
  brandColor: string;
  homeCity: string;
  isActive: boolean;
}

export interface FranchiseMatchContext {
  flag?: string;
  playerName?: string;
  refText?: string;
  otherSideMatchedPel?: boolean;
}

export const PEL_FRANCHISES: readonly PelFranchiseConfig[] = [
  {
    id: "nv",
    canonicalCode: "NV",
    canonicalNameZh: "重庆NV",
    canonicalNameEn: "Nova Esports China",
    liquipediaPage: "Nova Esports China",
    liquipediaAliases: [
      "nova esports china",
      "nova china",
      "nova cn",
      "nv-xqf",
      "nv xqf",
      "xqf",
      "nova xqf",
      "chongqing nv",
      "cq nv",
      "nv",
      "nova",
      "nova esports",
    ],
    ambiguousAliases: ["nv", "nova", "nova esports"],
    logoUrl: "/logos/teams/nv.svg",
    brandColor: "#5B21B6",
    homeCity: "重庆",
    isActive: true,
  },
  {
    id: "4am",
    canonicalCode: "4AM",
    canonicalNameZh: "深圳4AM",
    canonicalNameEn: "Four Angry Men",
    liquipediaPage: "Four Angry Men",
    liquipediaAliases: [
      "4am",
      "four angry men",
      "sz 4am",
      "sh 4am",
      "shenzhen 4am",
      "shanghai 4am",
    ],
    logoUrl: "/logos/teams/4am.svg",
    brandColor: "#1E293B",
    homeCity: "深圳",
    isActive: true,
  },
  {
    id: "tc",
    canonicalCode: "TC",
    canonicalNameZh: "杭州TC",
    canonicalNameEn: "The Chosen",
    liquipediaPage: "The Chosen",
    liquipediaAliases: [
      "the chosen",
      "the chosen gaming",
      "tc gaming",
      "wuhan tc",
      "hangzhou tc",
      "tc",
    ],
    ambiguousAliases: ["tc"],
    logoUrl: "/logos/teams/tc.svg",
    brandColor: "#D97706",
    homeCity: "杭州",
    isActive: true,
  },
  {
    id: "tt",
    canonicalCode: "TT",
    canonicalNameZh: "广州TT",
    canonicalNameEn: "ThunderTalk Gaming",
    liquipediaPage: "ThunderTalk Gaming",
    liquipediaAliases: [
      "thundertalk",
      "thundertalk gaming",
      "tt gaming",
      "tt cn",
      "gz tt",
      "guangzhou tt",
      "tq",
      "tianqi",
      "tt",
    ],
    ambiguousAliases: ["tt", "tq"],
    logoUrl: "/logos/teams/tt.svg",
    brandColor: "#2563EB",
    homeCity: "广州",
    isActive: true,
  },
  {
    id: "wbg",
    canonicalCode: "WBG",
    canonicalNameZh: "北京WBG",
    canonicalNameEn: "Weibo Gaming",
    liquipediaPage: "Weibo Gaming",
    liquipediaAliases: [
      "wbg",
      "weibo",
      "weibo gaming",
      "team weibo",
      "bj wbg",
      "beijing wbg",
      "elg",
    ],
    logoUrl: "/logos/teams/wbg.svg",
    brandColor: "#DC2626",
    homeCity: "北京",
    isActive: true,
  },
  {
    id: "jdg",
    canonicalCode: "JDG",
    canonicalNameZh: "北京JDG",
    canonicalNameEn: "JD Gaming",
    liquipediaPage: "JD Gaming",
    liquipediaAliases: [
      "jdg",
      "jde",
      "jd gaming",
      "jd esports",
      "bj jdg",
      "bj jde",
      "beijing jdg",
      "beijing jde",
      "jde snapdragon",
    ],
    logoUrl: "/logos/teams/jdg.svg",
    brandColor: "#B91C1C",
    homeCity: "北京",
    isActive: true,
  },
  {
    id: "tec",
    canonicalCode: "TEC",
    canonicalNameZh: "长沙TEC",
    canonicalNameEn: "Titan Esports Club",
    liquipediaPage: "Titan Esports Club",
    liquipediaAliases: ["tec", "titan esports", "titan esports club", "cs tec", "changsha tec"],
    logoUrl: "/logos/teams/tec.svg",
    brandColor: "#0284C7",
    homeCity: "长沙",
    isActive: true,
  },
  {
    id: "tianba",
    canonicalCode: "Tianba",
    canonicalNameZh: "苏州Tianba",
    canonicalNameEn: "Tianba",
    liquipediaPage: "Tianba",
    liquipediaAliases: ["tianba", "tianba esports", "tianba gaming", "sz tianba", "suzhou tianba"],
    logoUrl: "/logos/teams/tianba.svg",
    brandColor: "#EA580C",
    homeCity: "苏州",
    isActive: true,
  },
  {
    id: "ste",
    canonicalCode: "STE",
    canonicalNameZh: "深圳STE",
    canonicalNameEn: "Six Two Eight",
    liquipediaPage: "Six Two Eight",
    liquipediaAliases: ["ste", "six two eight", "js ste", "sz ste", "shenzhen ste", "jiangsu ste"],
    logoUrl: "/logos/teams/ste.svg",
    brandColor: "#0D9488",
    homeCity: "深圳",
    isActive: true,
  },
  {
    id: "kone",
    canonicalCode: "KONE",
    canonicalNameZh: "江苏KONE",
    canonicalNameEn: "KONE",
    liquipediaPage: "KONE ESPORT",
    liquipediaAliases: ["kone", "kone esport", "kone esports", "kone gaming", "js kone"],
    logoUrl: "/logos/teams/kone.svg",
    brandColor: "#4F46E5",
    homeCity: "无锡",
    isActive: true,
  },
  {
    id: "ag",
    canonicalCode: "AG",
    canonicalNameZh: "成都AG",
    canonicalNameEn: "All Gamers",
    liquipediaPage: "All Gamers",
    liquipediaAliases: ["all gamers", "cd ag", "chengdu ag", "ag.fox", "ag fox", "ag"],
    ambiguousAliases: ["ag"],
    logoUrl: "/logos/teams/ag.svg",
    brandColor: "#E11D48",
    homeCity: "成都",
    isActive: true,
  },
  {
    id: "lgd",
    canonicalCode: "LGD",
    canonicalNameZh: "杭州LGD",
    canonicalNameEn: "LGD Gaming",
    liquipediaPage: "LGD Gaming",
    liquipediaAliases: ["lgd gaming", "hz lgd", "hangzhou lgd", "lgd cn", "lgd"],
    ambiguousAliases: ["lgd"],
    logoUrl: "/logos/teams/lgd.svg",
    brandColor: "#991B1B",
    homeCity: "杭州",
    isActive: true,
  },
  {
    id: "rsg",
    canonicalCode: "RSG",
    canonicalNameZh: "上海RSG",
    canonicalNameEn: "Regans Gaming",
    liquipediaPage: "Regans Gaming",
    liquipediaAliases: ["regans", "regans gaming", "rsg cn", "sh rsg", "rsg"],
    ambiguousAliases: ["rsg"],
    logoUrl: "/logos/teams/rsg.svg",
    brandColor: "#7C3AED",
    homeCity: "上海",
    isActive: true,
  },
  {
    id: "tjb",
    canonicalCode: "TJB",
    canonicalNameZh: "山东TJB",
    canonicalNameEn: "Tong Jia Bao Esports",
    liquipediaPage: "Tong Jia Bao Esports",
    liquipediaAliases: [
      "tjb",
      "tjb esports",
      "tong jia bao",
      "tong jia bao esports",
      "tongjiabao",
      "sd tjb",
    ],
    logoUrl: "/logos/teams/tjb.svg",
    brandColor: "#16A34A",
    homeCity: "济南",
    isActive: true,
  },
  {
    id: "st",
    canonicalCode: "ST",
    canonicalNameZh: "广东ST",
    canonicalNameEn: "ShowTime",
    liquipediaPage: "ShowTime",
    liquipediaAliases: ["showtime", "show time", "st gaming", "gd st", "st"],
    ambiguousAliases: ["st"],
    logoUrl: "/logos/teams/st.svg",
    brandColor: "#CA8A04",
    homeCity: "广州",
    isActive: true,
  },
  {
    id: "rw",
    canonicalCode: "RW",
    canonicalNameZh: "上海RW",
    canonicalNameEn: "Rogue Warriors",
    liquipediaPage: "Rogue Warriors",
    liquipediaAliases: ["rogue warriors", "rogue warriors cn", "sh rw", "jn rw", "rw"],
    ambiguousAliases: ["rw"],
    logoUrl: "/logos/teams/rw.svg",
    brandColor: "#B45309",
    homeCity: "上海",
    isActive: true,
  },
  {
    id: "ksg",
    canonicalCode: "KSG",
    canonicalNameZh: "苏州KSG",
    canonicalNameEn: "KuaiShou Gaming",
    liquipediaPage: "KuaiShou Gaming",
    liquipediaAliases: ["ksg", "kuaishou", "kuaishou gaming", "sz ksg", "ksg cn"],
    logoUrl: "/logos/teams/ksg.svg",
    brandColor: "#F97316",
    homeCity: "苏州",
    isActive: true,
  },
  {
    id: "act",
    canonicalCode: "ACT",
    canonicalNameZh: "广东ACT",
    canonicalNameEn: "Action Culture Technology",
    liquipediaPage: "Action Culture Technology",
    liquipediaAliases: ["act cn", "action culture technology", "gd act", "act gaming", "act"],
    ambiguousAliases: ["act"],
    logoUrl: "/logos/teams/act.svg",
    brandColor: "#059669",
    homeCity: "深圳",
    isActive: true,
  },
  {
    id: "jt",
    canonicalCode: "JT",
    canonicalNameZh: "北京JTeam",
    canonicalNameEn: "J Team",
    liquipediaPage: "J Team",
    liquipediaAliases: ["j team", "jteam", "bj jt", "j team cn", "jt"],
    ambiguousAliases: ["jt", "j team"],
    logoUrl: "/logos/teams/jt.svg",
    brandColor: "#334155",
    homeCity: "北京",
    isActive: true,
  },
  {
    id: "pai",
    canonicalCode: "PAI",
    canonicalNameZh: "江苏PAI",
    canonicalNameEn: "Team Pai",
    liquipediaPage: "TeamPai",
    liquipediaAliases: [
      "teampai",
      "team pai",
      "pai gaming",
      "pai",
      "vision esports",
      "vs",
      "js vs",
    ],
    ambiguousAliases: ["pai", "vs"],
    logoUrl: "/logos/teams/pai.svg",
    brandColor: "#0369A1",
    homeCity: "南京",
    isActive: true,
  },
] as const;

const PEL_FLAGS = new Set(["cn", "china", "hk", "tw", "mo"]);
const PEL_REF_HINT = /(weibo\.com|weibo\.cn|hupu\.com|bilibili\.com|pel|和平精英|人员变动|转会)/i;
const CJK_REGEX = /[\u4e00-\u9fff]/;

export function normalizeTeamKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/_/g, " ").replace(/\s+/g, " ");
}

function hasPelContext(ctx?: FranchiseMatchContext): boolean {
  if (!ctx) {
    return true;
  }
  if (ctx.otherSideMatchedPel) {
    return true;
  }
  const flag = ctx.flag?.trim().toLowerCase() ?? "";
  if (flag.length > 0 && PEL_FLAGS.has(flag)) {
    return true;
  }
  if (ctx.playerName && CJK_REGEX.test(ctx.playerName)) {
    return true;
  }
  if (ctx.refText && PEL_REF_HINT.test(ctx.refText)) {
    return true;
  }
  return false;
}

export type FranchiseMatcher = (
  rawTeam: string | undefined | null,
  ctx?: FranchiseMatchContext,
) => PelFranchiseConfig | null;

export function createFranchiseMatcher(
  franchises: readonly PelFranchiseConfig[] = PEL_FRANCHISES,
): FranchiseMatcher {
  const exactMap = new Map<string, PelFranchiseConfig>();
  const ambiguousSet = new Set<string>();

  for (const franchise of franchises) {
    const keys = [
      franchise.id,
      franchise.canonicalCode,
      franchise.canonicalNameEn,
      franchise.canonicalNameZh,
      franchise.liquipediaPage,
      ...franchise.liquipediaAliases,
    ];
    for (const key of keys) {
      const normalized = normalizeTeamKey(key);
      if (normalized.length > 0 && !exactMap.has(normalized)) {
        exactMap.set(normalized, franchise);
      }
    }
    for (const amb of franchise.ambiguousAliases ?? []) {
      ambiguousSet.add(normalizeTeamKey(amb));
    }
  }

  return (rawTeam, ctx) => {
    if (!rawTeam) {
      return null;
    }
    const normalized = normalizeTeamKey(rawTeam);
    if (normalized.length === 0) {
      return null;
    }

    const match = exactMap.get(normalized);
    if (!match) {
      return null;
    }

    if (ambiguousSet.has(normalized) && !hasPelContext(ctx)) {
      return null;
    }

    return match;
  };
}
