import type { WindowType } from "./schemas.js";

export type OfficialPelSeasonCode =
  | "2021-S1"
  | "2021-S2"
  | "2021-S3"
  | "2021-S4"
  | "2022-Spring"
  | "2022-Summer"
  | "2023-Spring"
  | "2023-Summer"
  | "2024-Spring"
  | "2024-Fall"
  | "2025-Spring"
  | "2025-Summer"
  | "2026-Spring"
  | "2026-Summer";

export interface OfficialPelSeason {
  readonly code: OfficialPelSeasonCode;
  readonly label: string;
  readonly year: number;
  readonly order: number;
  readonly startDate: string;
  readonly endDate: string;
  readonly transferWindowStart: string;
  readonly transferWindowEnd: string;
  readonly defaultWindowType: WindowType;
  readonly championCode: string;
  readonly championFranchiseId: string | null;
  readonly championshipTitle: string;
}

/**
 * Single authoritative registry of the exact 14 official PEL 2021–2026 regular seasons.
 * Ghost seasons such as `2024-Summer`, `2025-Fall`, and `2026-Fall` are strictly prohibited.
 */
export const OFFICIAL_PEL_SEASONS: readonly OfficialPelSeason[] = [
  {
    code: "2021-S1",
    label: "2021 S1",
    year: 2021,
    order: 0,
    startDate: "2021-03-11",
    endDate: "2021-04-18",
    transferWindowStart: "2020-12-01",
    transferWindowEnd: "2021-04-18",
    defaultWindowType: "spring",
    championCode: "WBG",
    championFranchiseId: "wbg",
    championshipTitle: "PEL 2021 S1",
  },
  {
    code: "2021-S2",
    label: "2021 S2",
    year: 2021,
    order: 1,
    startDate: "2021-04-30",
    endDate: "2021-06-13",
    transferWindowStart: "2021-04-19",
    transferWindowEnd: "2021-06-13",
    defaultWindowType: "mid_season",
    championCode: "TJB",
    championFranchiseId: "tjb",
    championshipTitle: "PEL 2021 S2",
  },
  {
    code: "2021-S3",
    label: "2021 S3",
    year: 2021,
    order: 2,
    startDate: "2021-08-19",
    endDate: "2021-10-03",
    transferWindowStart: "2021-06-14",
    transferWindowEnd: "2021-10-03",
    defaultWindowType: "summer",
    championCode: "NV",
    championFranchiseId: "nv",
    championshipTitle: "PEL 2021 S3",
  },
  {
    code: "2021-S4",
    label: "2021 S4",
    year: 2021,
    order: 3,
    startDate: "2021-10-21",
    endDate: "2021-11-28",
    transferWindowStart: "2021-10-04",
    transferWindowEnd: "2021-11-30",
    defaultWindowType: "fall",
    championCode: "STE",
    championFranchiseId: "ste",
    championshipTitle: "PEL 2021 S4",
  },
  {
    code: "2022-Spring",
    label: "2022 春",
    year: 2022,
    order: 4,
    startDate: "2022-03-04",
    endDate: "2022-05-22",
    transferWindowStart: "2021-12-01",
    transferWindowEnd: "2022-05-22",
    defaultWindowType: "spring",
    championCode: "RSG",
    championFranchiseId: "rsg",
    championshipTitle: "PEL Spring 2022",
  },
  {
    code: "2022-Summer",
    label: "2022 夏",
    year: 2022,
    order: 5,
    startDate: "2022-06-16",
    endDate: "2022-08-21",
    transferWindowStart: "2022-05-23",
    transferWindowEnd: "2022-11-30",
    defaultWindowType: "summer",
    championCode: "SMG",
    championFranchiseId: null,
    championshipTitle: "PEL Summer 2022",
  },
  {
    code: "2023-Spring",
    label: "2023 春",
    year: 2023,
    order: 6,
    startDate: "2023-02-09",
    endDate: "2023-04-22",
    transferWindowStart: "2022-12-01",
    transferWindowEnd: "2023-04-22",
    defaultWindowType: "spring",
    championCode: "Tianba",
    championFranchiseId: "tianba",
    championshipTitle: "PEL Spring 2023",
  },
  {
    code: "2023-Summer",
    label: "2023 夏",
    year: 2023,
    order: 7,
    startDate: "2023-06-01",
    endDate: "2023-08-20",
    transferWindowStart: "2023-04-23",
    transferWindowEnd: "2023-11-30",
    defaultWindowType: "summer",
    championCode: "TEC",
    championFranchiseId: "tec",
    championshipTitle: "PEL Summer 2023",
  },
  {
    code: "2024-Spring",
    label: "2024 春",
    year: 2024,
    order: 8,
    startDate: "2024-02-22",
    endDate: "2024-05-19",
    transferWindowStart: "2023-12-01",
    transferWindowEnd: "2024-05-19",
    defaultWindowType: "spring",
    championCode: "Tianba",
    championFranchiseId: "tianba",
    championshipTitle: "PEL Spring 2024",
  },
  {
    code: "2024-Fall",
    label: "2024 秋",
    year: 2024,
    order: 9,
    startDate: "2024-08-08",
    endDate: "2024-10-13",
    transferWindowStart: "2024-05-20",
    transferWindowEnd: "2024-11-30",
    defaultWindowType: "fall",
    championCode: "TJB",
    championFranchiseId: "tjb",
    championshipTitle: "PEL Fall 2024",
  },
  {
    code: "2025-Spring",
    label: "2025 春",
    year: 2025,
    order: 10,
    startDate: "2025-02-20",
    endDate: "2025-05-18",
    transferWindowStart: "2024-12-01",
    transferWindowEnd: "2025-05-18",
    defaultWindowType: "spring",
    championCode: "TT",
    championFranchiseId: "tt",
    championshipTitle: "PEL Spring 2025",
  },
  {
    code: "2025-Summer",
    label: "2025 夏",
    year: 2025,
    order: 11,
    startDate: "2025-07-03",
    endDate: "2025-09-21",
    transferWindowStart: "2025-05-19",
    transferWindowEnd: "2025-11-30",
    defaultWindowType: "summer",
    championCode: "TT",
    championFranchiseId: "tt",
    championshipTitle: "PEL Summer 2025",
  },
  {
    code: "2026-Spring",
    label: "2026 春",
    year: 2026,
    order: 12,
    startDate: "2026-02-05",
    endDate: "2026-04-26",
    transferWindowStart: "2025-12-01",
    transferWindowEnd: "2026-04-26",
    defaultWindowType: "spring",
    championCode: "AG",
    championFranchiseId: "ag",
    championshipTitle: "PEL Spring 2026",
  },
  {
    code: "2026-Summer",
    label: "2026 夏",
    year: 2026,
    order: 13,
    startDate: "2026-05-28",
    endDate: "2026-08-30",
    transferWindowStart: "2026-04-27",
    transferWindowEnd: "2026-12-31",
    defaultWindowType: "summer",
    championCode: "LGD",
    championFranchiseId: "lgd",
    championshipTitle: "PEL Summer 2026",
  },
] as const;

export const OFFICIAL_PEL_SEASON_COUNT = OFFICIAL_PEL_SEASONS.length;
export const LATEST_OFFICIAL_PEL_SEASON_END = "2026-08-30" as const;

export const OFFICIAL_PEL_SEASON_BY_CODE: ReadonlyMap<string, OfficialPelSeason> = new Map(
  OFFICIAL_PEL_SEASONS.map((season) => [season.code, season]),
);

export function isOfficialPelSeasonCode(code: string): code is OfficialPelSeasonCode {
  return OFFICIAL_PEL_SEASON_BY_CODE.has(code);
}

/**
 * Maps an ISO date (`YYYY-MM-DD`) to one of the 14 official PEL 2021–2026 seasons
 * using each season's real transfer window interval.
 * Returns `null` for dates prior to the 2021-S1 transfer window (`2020-12-01`) or malformed dates.
 */
export function mapDateToOfficialPelSeason(isoDate: string): OfficialPelSeason | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) {
    return null;
  }
  if (isoDate < "2020-12-01") {
    return null;
  }
  for (const season of OFFICIAL_PEL_SEASONS) {
    if (isoDate >= season.transferWindowStart && isoDate <= season.transferWindowEnd) {
      return season;
    }
  }
  // Cap any post-2026 dates strictly at the final tracked season (2026-Summer)
  if (isoDate > "2026-12-31") {
    return OFFICIAL_PEL_SEASONS[OFFICIAL_PEL_SEASONS.length - 1] ?? null;
  }
  return null;
}

/**
 * Expands a bounded stint `[joinedDate, leftDate]` into the subset of the 14 official PEL seasons
 * whose official tournament interval overlaps `[joinedDate, min(leftDate, 2026-08-30)]`.
 */
export function expandDateRangeToOfficialPelSeasons(
  joinedDate: string,
  leftDate: string,
): OfficialPelSeasonCode[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(joinedDate) || !/^\d{4}-\d{2}-\d{2}$/.test(leftDate)) {
    return [];
  }
  const cappedEnd =
    leftDate > LATEST_OFFICIAL_PEL_SEASON_END ? LATEST_OFFICIAL_PEL_SEASON_END : leftDate;
  if (cappedEnd < joinedDate) {
    return [];
  }
  const matched: OfficialPelSeasonCode[] = [];
  for (const season of OFFICIAL_PEL_SEASONS) {
    if (joinedDate <= season.endDate && cappedEnd >= season.startDate) {
      matched.push(season.code);
    }
  }
  return matched;
}

/**
 * Formats CNY transfer fees uniformly using Chinese "万" units (e.g. `¥1,178万`, `¥68万`, `¥25.5万`).
 * Returns `null` when fee is missing or non-positive.
 */
export function formatFeeCnyWan(feeCny: number | null | undefined): string | null {
  if (feeCny === null || feeCny === undefined || feeCny <= 0) {
    return null;
  }
  if (feeCny >= 10_000) {
    const wan = feeCny / 10_000;
    const formatted = wan.toLocaleString("en-US", {
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    });
    return `¥${formatted}万`;
  }
  return `¥${feeCny.toLocaleString("en-US")}`;
}
