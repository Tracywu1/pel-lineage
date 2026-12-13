import {
  classifyNonCoreClub,
  type FeeSource,
  formatFeeCnyWan,
  type PersonRole,
  type PlayerAliasType,
  type PlayerStatus,
  type TransferType,
} from "@pel/shared";

export const HIGH_VALUE_TRANSFER_THRESHOLD_CNY = 3_000_000;

export function isHighValueNonTopBid(
  isTopBid: boolean,
  feeCny: number | null | undefined,
): boolean {
  return !isTopBid && (feeCny ?? 0) >= HIGH_VALUE_TRANSFER_THRESHOLD_CNY;
}

export function shouldShowFeeSourceNote(params: {
  feeSource: FeeSource | null | undefined;
  feeCny: number | null | undefined;
  isTopBid: boolean;
  feeSourceNote: string | null | undefined;
}): boolean {
  if (!params.feeSourceNote) {
    return false;
  }
  return (
    isCommunityReportedFee(params.feeSource, params.feeCny) ||
    (params.isTopBid && (params.feeCny === null || params.feeCny === undefined))
  );
}

export interface TransferEndpointDisplay {
  label: string;
  badgeLabel: string | null;
  isPelHistoricalSeat: boolean;
}

export function resolveTransferEndpointDisplay(params: {
  direction: "from" | "to";
  externalTeam: string | null | undefined;
  transferType: TransferType;
}): TransferEndpointDisplay {
  if (params.externalTeam) {
    const classified = classifyNonCoreClub(params.externalTeam);
    if (classified) {
      return {
        label: classified.canonicalName,
        badgeLabel: classified.badgeLabel,
        isPelHistoricalSeat: classified.tier === "pel_seat",
      };
    }
    return {
      label: params.externalTeam,
      badgeLabel: "次级 / 非PEL",
      isPelHistoricalSeat: false,
    };
  }

  if (params.direction === "from") {
    switch (params.transferType) {
      case "academy_promotion":
        return { label: "青训 / 二队", badgeLabel: null, isPelHistoricalSeat: false };
      case "debut_join":
        return { label: "初登赛场", badgeLabel: null, isPelHistoricalSeat: false };
      case "draft":
        return { label: "选秀大会", badgeLabel: null, isPelHistoricalSeat: false };
      case "loan_return":
        return { label: "外租期满", badgeLabel: null, isPelHistoricalSeat: false };
      case "internal_return":
        return { label: "海外分部归队", badgeLabel: null, isPelHistoricalSeat: false };
      case "staff":
        return { label: "外部引入", badgeLabel: null, isPelHistoricalSeat: false };
      default:
        return { label: "自由身", badgeLabel: null, isPelHistoricalSeat: false };
    }
  }

  switch (params.transferType) {
    case "retire":
      return { label: "退役", badgeLabel: null, isPelHistoricalSeat: false };
    case "loan":
      return { label: "外租离队", badgeLabel: null, isPelHistoricalSeat: false };
    case "internal_dispatch":
      return { label: "海外分部外派", badgeLabel: null, isPelHistoricalSeat: false };
    case "staff":
      return { label: "离任 / 离队", badgeLabel: null, isPelHistoricalSeat: false };
    default:
      return { label: "离队 / 自由身", badgeLabel: null, isPelHistoricalSeat: false };
  }
}

export function formatTransferFeeDisplay(params: {
  feeCny: number | null | undefined;
  transferType: TransferType;
  isTopBid: boolean;
}): string {
  const formatted = formatFeeCnyWan(params.feeCny);
  if (formatted) {
    return formatted;
  }
  if (params.isTopBid || params.transferType === "permanent" || params.transferType === "draft") {
    return "未公开";
  }
  return "—";
}

export function formatFeeCny(feeCny: number | null | undefined): string {
  return formatFeeCnyWan(feeCny) ?? "未公开";
}

export function formatFeeCompact(feeCny: number | null | undefined): string {
  return formatFeeCnyWan(feeCny) ?? "未公开";
}

export function isCommunityReportedFee(
  feeSource: FeeSource | null | undefined,
  feeCny: number | null | undefined,
): boolean {
  return (
    feeSource === "community_reported" && feeCny !== null && feeCny !== undefined && feeCny > 0
  );
}

const TRANSFER_TYPE_LABELS: Record<TransferType, string> = {
  permanent: "正式转会",
  loan: "租借 / 外派",
  loan_return: "租借归队",
  internal_dispatch: "海外分部外派",
  internal_return: "海外分部归队",
  academy_promotion: "青训 / 二队上调",
  debut_join: "签约入队",
  external_in: "外部俱乐部转入",
  external_out: "转会至外部俱乐部",
  draft: "选秀加盟",
  free_agent_in: "自由人加盟",
  release: "离队 / 解约",
  retire: "退役",
  status_change: "阵容状态调整",
  staff: "赛训 / 教练变动",
};

export function formatTransferType(type: TransferType): string {
  return TRANSFER_TYPE_LABELS[type];
}

const PERSON_ROLE_LABELS: Record<PersonRole, string> = {
  player: "选手",
  coach: "教练",
  manager: "经理",
  analyst: "分析师",
};

export function formatRoleLabel(role: PersonRole): string {
  return PERSON_ROLE_LABELS[role];
}

const PLAYER_STATUS_LABELS: Record<PlayerStatus, string> = {
  active: "在役",
  inactive: "休赛 / 暂离",
  retired: "已退役",
  free_agent: "自由人",
};

const STAFF_STATUS_LABELS: Record<PlayerStatus, string> = {
  active: "在职",
  inactive: "暂离 / 休整",
  retired: "已离任 / 退隐",
  free_agent: "待业 / 离队",
};

export function formatStatusLabel(status: PlayerStatus, role: PersonRole = "player"): string {
  return role === "player" ? PLAYER_STATUS_LABELS[status] : STAFF_STATUS_LABELS[status];
}

const ALIAS_TYPE_LABELS: Record<PlayerAliasType, string> = {
  handle: "赛场 ID",
  real_name_zh: "中文实名",
  real_name_pinyin: "拼音",
  liquipedia_link: "词条名",
  nickname: "外号 / 别名",
};

export function formatAliasTypeLabel(type: PlayerAliasType, hasPlayerHistory = true): string {
  if (type === "handle") {
    return hasPlayerHistory ? "赛场 ID" : "常用 ID";
  }
  return ALIAS_TYPE_LABELS[type];
}
