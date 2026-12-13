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
  /**
   * Optional ISO cutoff date (`YYYY-MM-DD`) when a multi-region organization exited PEL
   * (e.g. Shenzhen Wolves sold its PEL slot to RW in June 2024 and later launched an
   * international PMSL roster under the same Liquipedia page `Wolves Esports`).
   */
  pelActiveUntil?: string;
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
    canonicalNameZh: "福州NV",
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
      "fuzhou nv",
      "fz nv",
      "福州nv",
      "福州nova",
      "shanghai nv",
      "chongqing nv",
      "cq nv",
      "nova esports/china",
      "nv",
      "nova",
      "nova esports",
    ],
    ambiguousAliases: ["nv", "nova", "nova esports"],
    logoUrl: "/logos/teams/nv.svg",
    brandColor: "#5B21B6",
    homeCity: "福州",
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
      "4am mobile",
      "four angry men/mobile",
    ],
    logoUrl: "/logos/teams/4am.svg",
    brandColor: "#1E293B",
    homeCity: "深圳",
    isActive: true,
  },
  {
    id: "tc",
    canonicalCode: "TC",
    canonicalNameZh: "广州TC",
    canonicalNameEn: "The Chosen",
    liquipediaPage: "The Chosen",
    liquipediaAliases: [
      "the chosen",
      "the chosen gaming",
      "tc gaming",
      "tc cn",
      "guangzhou tc",
      "gz tc",
      "wuhan tc",
      "hangzhou tc",
      "tc",
    ],
    ambiguousAliases: ["tc"],
    logoUrl: "/logos/teams/tc.svg",
    brandColor: "#D97706",
    homeCity: "广州",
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
      "weibo mobile",
      "weibo gaming/mobile",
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
    canonicalNameZh: "湖南TEC",
    canonicalNameEn: "Titan Esports Club",
    liquipediaPage: "Titan Esports Club",
    liquipediaAliases: [
      "tec",
      "titan esports",
      "titan esports club",
      "hunan tec",
      "hn tec",
      "cs tec",
      "changsha tec",
      "长沙tec",
    ],
    logoUrl: "/logos/teams/tec.svg",
    brandColor: "#0284C7",
    homeCity: "湖南",
    isActive: true,
  },
  {
    id: "tianba",
    canonicalCode: "Tianba",
    canonicalNameZh: "苏州Tianba",
    canonicalNameEn: "Tianba",
    liquipediaPage: "Tianba",
    liquipediaAliases: [
      "tianba",
      "tianba esports",
      "tianba gaming",
      "tianba mobile",
      "tianba/mobile",
      "sz tianba",
      "suzhou tianba",
    ],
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
    canonicalNameZh: "无锡KONE",
    canonicalNameEn: "KONE",
    liquipediaPage: "KONE ESPORT",
    liquipediaAliases: [
      "kone",
      "kone esport",
      "kone esports",
      "kone gaming",
      "wuxi kone",
      "wx kone",
      "js kone",
      "江苏kone",
    ],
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
    liquipediaAliases: [
      "all gamers",
      "all gamers/mobile",
      "ag mobile",
      "cd ag",
      "chengdu ag",
      "ag.fox",
      "ag fox",
      "ag",
    ],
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
    liquipediaAliases: [
      "lgd gaming",
      "lgd gaming/mobile",
      "lgd mobile",
      "hz lgd",
      "hangzhou lgd",
      "lgd cn",
      "lgd",
    ],
    ambiguousAliases: ["lgd"],
    logoUrl: "/logos/teams/lgd.svg",
    brandColor: "#991B1B",
    homeCity: "杭州",
    isActive: true,
  },
  {
    id: "rsg",
    canonicalCode: "RSG",
    canonicalNameZh: "浙江RSG",
    canonicalNameEn: "Regans Gaming",
    liquipediaPage: "Regans Gaming",
    liquipediaAliases: [
      "regans",
      "regans gaming",
      "rsg cn",
      "zhejiang rsg",
      "zj rsg",
      "sh rsg",
      "上海rsg",
      "rsg",
    ],
    ambiguousAliases: ["rsg"],
    logoUrl: "/logos/teams/rsg.svg",
    brandColor: "#7C3AED",
    homeCity: "浙江",
    isActive: true,
  },
  {
    id: "tjb",
    canonicalCode: "TJB",
    canonicalNameZh: "江西TJB",
    canonicalNameEn: "Tong Jia Bao Esports",
    liquipediaPage: "Tong Jia Bao Esports",
    liquipediaAliases: [
      "tjb",
      "tjb esports",
      "tong jia bao",
      "tong jia bao esports",
      "tongjiabao",
      "jiangxi tjb",
      "jx tjb",
      "yichun tjb",
      "宜春tjb",
      "sd tjb",
      "山东tjb",
    ],
    logoUrl: "/logos/teams/tjb.svg",
    brandColor: "#16A34A",
    homeCity: "江西",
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
    canonicalNameZh: "杭州KSG",
    canonicalNameEn: "KuaiShou Gaming",
    liquipediaPage: "KuaiShou Gaming",
    liquipediaAliases: [
      "ksg",
      "kuaishou",
      "kuaishou gaming",
      "hangzhou ksg",
      "hz ksg",
      "sz ksg",
      "苏州ksg",
      "ksg cn",
    ],
    logoUrl: "/logos/teams/ksg.svg",
    brandColor: "#F97316",
    homeCity: "杭州",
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
    homeCity: "广东",
    isActive: true,
  },
  {
    id: "vs",
    canonicalCode: "VS",
    canonicalNameZh: "江苏VS",
    canonicalNameEn: "Vision Esports",
    liquipediaPage: "Vision Esports",
    liquipediaAliases: ["vision esports", "js vs", "jiangsu vs", "vs"],
    ambiguousAliases: ["vs"],
    logoUrl: "/logos/teams/vs.svg",
    brandColor: "#0EA5E9",
    homeCity: "江苏",
    isActive: true,
  },
  {
    id: "hhg",
    canonicalCode: "HHG",
    canonicalNameZh: "青岛HHG",
    canonicalNameEn: "Hao Han Gaming",
    liquipediaPage: "Hao Han Gaming",
    liquipediaAliases: ["hao han gaming", "hhg 浩瀚", "qingdao hhg", "hhg"],
    ambiguousAliases: ["hhg"],
    logoUrl: "/logos/teams/hhg.svg",
    brandColor: "#2563EB",
    homeCity: "青岛",
    isActive: true,
  },
  {
    id: "ltg",
    canonicalCode: "LTG",
    canonicalNameZh: "南京LTG",
    canonicalNameEn: "LT Gaming",
    liquipediaPage: "LT Gaming",
    liquipediaAliases: ["lt gaming", "nanjing ltg", "ltg"],
    ambiguousAliases: ["ltg"],
    logoUrl: "/logos/teams/ltg.svg",
    brandColor: "#0891B2",
    homeCity: "南京",
    isActive: true,
  },
  {
    id: "crab",
    canonicalCode: "Crab",
    canonicalNameZh: "浙江Crab",
    canonicalNameEn: "Crab Esports",
    liquipediaPage: "Crab Esports",
    liquipediaAliases: ["crab esports", "zhejiang crab", "crab"],
    ambiguousAliases: ["crab"],
    logoUrl: "/logos/teams/crab.svg",
    brandColor: "#EF4444",
    homeCity: "浙江",
    isActive: true,
  },
  {
    id: "etk",
    canonicalCode: "ETK",
    canonicalNameZh: "东莞ETK",
    canonicalNameEn: "ETK-Sports",
    liquipediaPage: "ETK-Sports",
    liquipediaAliases: ["etk-sports", "everyone take dreams e-sports", "dongguan etk", "etk"],
    ambiguousAliases: ["etk"],
    logoUrl: "/logos/teams/etk.svg",
    brandColor: "#6366F1",
    homeCity: "东莞",
    isActive: true,
  },
  {
    id: "st",
    canonicalCode: "ST",
    canonicalNameZh: "山东ST",
    canonicalNameEn: "ShowTime",
    liquipediaPage: "ShowTime",
    liquipediaAliases: [
      "showtime",
      "show time",
      "st gaming",
      "shandong st",
      "shandong showtime",
      "sd st",
      "gd st",
      "广东st",
      "st",
    ],
    ambiguousAliases: ["st"],
    logoUrl: "/logos/teams/st.svg",
    brandColor: "#CA8A04",
    homeCity: "山东",
    isActive: false,
  },
  {
    id: "jt",
    canonicalCode: "JT",
    canonicalNameZh: "河南JT",
    canonicalNameEn: "J Team",
    liquipediaPage: "J Team",
    liquipediaAliases: ["j team", "jteam", "henan jt", "bj jt", "j team cn", "jt"],
    ambiguousAliases: ["jt", "j team"],
    logoUrl: "/logos/teams/jt.svg",
    brandColor: "#334155",
    homeCity: "河南",
    isActive: false,
  },
  {
    id: "pai",
    canonicalCode: "PAI",
    canonicalNameZh: "成都PAI",
    canonicalNameEn: "Team Pai",
    liquipediaPage: "TeamPai",
    liquipediaAliases: [
      "teampai",
      "team pai",
      "pai gaming",
      "chengdu pai",
      "chengdu teampai",
      "chongqing pai",
      "pai",
    ],
    ambiguousAliases: ["pai"],
    logoUrl: "/logos/teams/pai.svg",
    brandColor: "#0369A1",
    homeCity: "成都",
    isActive: false,
  },
  {
    id: "sr",
    canonicalCode: "SR",
    canonicalNameZh: "西安SR",
    canonicalNameEn: "Six Rabbits",
    liquipediaPage: "Six Rabbits",
    liquipediaAliases: ["six rabbits", "xian sr", "西安sr", "西安sr (six rabbits)", "sr"],
    ambiguousAliases: ["sr"],
    logoUrl: "/logos/teams/sr.svg",
    brandColor: "#EC4899",
    homeCity: "西安",
    isActive: false,
  },
  {
    id: "drg",
    canonicalCode: "DRG",
    canonicalNameZh: "北京DRG",
    canonicalNameEn: "Dragon Ranger Gaming",
    liquipediaPage: "Dragon Ranger Gaming",
    liquipediaAliases: ["dragon ranger gaming", "beijing drg", "drg"],
    ambiguousAliases: ["drg"],
    logoUrl: "/logos/teams/drg.svg",
    brandColor: "#10B981",
    homeCity: "北京",
    isActive: false,
  },
  {
    id: "kbg",
    canonicalCode: "KBG",
    canonicalNameZh: "北京KBG",
    canonicalNameEn: "Keep Best Gaming",
    liquipediaPage: "Keep Best Gaming",
    liquipediaAliases: ["keep best gaming", "beijing kbg", "kbg"],
    ambiguousAliases: ["kbg"],
    logoUrl: "/logos/teams/kbg.svg",
    brandColor: "#F59E0B",
    homeCity: "北京",
    isActive: false,
  },
  {
    id: "wolves",
    canonicalCode: "Wolves",
    canonicalNameZh: "深圳Wolves",
    canonicalNameEn: "Wolves Esports",
    liquipediaPage: "Wolves Esports",
    liquipediaAliases: [
      "wolves esports",
      "wolves",
      "shenzhen wolves",
      "深圳狼队",
      "重庆狼队",
      "重庆狼队 (wolves)",
    ],
    ambiguousAliases: ["wolves"],
    logoUrl: "/logos/teams/wolves.svg",
    brandColor: "#D97706",
    homeCity: "深圳",
    isActive: false,
    pelActiveUntil: "2024-06-30",
  },
  {
    id: "pero",
    canonicalCode: "PeRo",
    canonicalNameZh: "PeRo",
    canonicalNameEn: "Petrichor Road",
    liquipediaPage: "Petrichor Road",
    liquipediaAliases: ["petrichor road", "pero"],
    ambiguousAliases: ["pero"],
    logoUrl: "/logos/teams/pero.svg",
    brandColor: "#475569",
    homeCity: "",
    isActive: false,
  },
  {
    id: "smg",
    canonicalCode: "SMG",
    canonicalNameZh: "SMG",
    canonicalNameEn: "Still Moving Under Gunfire",
    liquipediaPage: "Still Moving Under Gunfire",
    liquipediaAliases: ["still moving under gunfire", "team smg", "smg mobile", "smg"],
    ambiguousAliases: ["smg"],
    logoUrl: "/logos/teams/smg.svg",
    brandColor: "#1D4ED8",
    homeCity: "",
    isActive: false,
  },
  {
    id: "dkg",
    canonicalCode: "DKG",
    canonicalNameZh: "DKG",
    canonicalNameEn: "Da Kun Gaming",
    liquipediaPage: "Da Kun Gaming",
    liquipediaAliases: ["da kun gaming", "da kun gaming m", "dkg 大鲲", "dkg"],
    ambiguousAliases: ["dkg"],
    logoUrl: "/logos/teams/dkg.svg",
    brandColor: "#0F766E",
    homeCity: "",
    isActive: false,
  },
  {
    id: "q9",
    canonicalCode: "Q9",
    canonicalNameZh: "Q9",
    canonicalNameEn: "Qing Jiu Club",
    liquipediaPage: "Qing Jiu Club",
    liquipediaAliases: ["qing jiu club", "q9 mobile", "q9 情久", "q9"],
    ambiguousAliases: ["q9"],
    logoUrl: "/logos/teams/q9.svg",
    brandColor: "#9333EA",
    homeCity: "",
    isActive: false,
  },
  {
    id: "rng",
    canonicalCode: "RNG",
    canonicalNameZh: "RNG",
    canonicalNameEn: "Royal Never Give Up",
    liquipediaPage: "Royal Never Give Up",
    liquipediaAliases: ["royal never give up", "rng mobile", "rng"],
    ambiguousAliases: ["rng"],
    logoUrl: "/logos/teams/rng.svg",
    brandColor: "#B45309",
    homeCity: "",
    isActive: false,
  },
  {
    id: "tg",
    canonicalCode: "TG",
    canonicalNameZh: "Team Game",
    canonicalNameEn: "Team Game",
    liquipediaPage: "Team Game",
    liquipediaAliases: ["team game", "tg"],
    ambiguousAliases: ["tg"],
    logoUrl: "/logos/teams/tg.svg",
    brandColor: "#64748B",
    homeCity: "",
    isActive: false,
  },
  {
    id: "yql",
    canonicalCode: "YQL",
    canonicalNameZh: "YQL",
    canonicalNameEn: "YQL",
    liquipediaPage: "YQL",
    liquipediaAliases: ["yiqilang", "yql 弈棋狼", "yql"],
    ambiguousAliases: ["yql"],
    logoUrl: "/logos/teams/yql.svg",
    brandColor: "#7C2D12",
    homeCity: "",
    isActive: false,
  },
  {
    id: "elg",
    canonicalCode: "ELG",
    canonicalNameZh: "ELG",
    canonicalNameEn: "Elite Esports",
    liquipediaPage: "Elite Esports",
    liquipediaAliases: ["elite esports", "elg (elite)", "elg"],
    ambiguousAliases: ["elg"],
    logoUrl: "/logos/teams/elg.svg",
    brandColor: "#DC2626",
    homeCity: "",
    isActive: false,
  },
  {
    id: "gm5",
    canonicalCode: "GM5",
    canonicalNameZh: "GM5",
    canonicalNameEn: "Give Me Five",
    liquipediaPage: "Give Me Five",
    liquipediaAliases: ["give me five", "gm5"],
    ambiguousAliases: ["gm5"],
    logoUrl: "/logos/teams/gm5.svg",
    brandColor: "#047857",
    homeCity: "",
    isActive: false,
  },
  {
    id: "lge",
    canonicalCode: "LGE",
    canonicalNameZh: "LGE",
    canonicalNameEn: "LinGan e-Sports",
    liquipediaPage: "LGE",
    liquipediaAliases: ["lingan e-sports", "lingan esports", "lge mobile", "lge"],
    ambiguousAliases: ["lge"],
    logoUrl: "/logos/teams/lge.svg",
    brandColor: "#4338CA",
    homeCity: "",
    isActive: false,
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
