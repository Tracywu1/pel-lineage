import type { PersonRole, PlayerAliasType, PlayerStatus, TransferType } from "@pel/shared";

export function formatFeeCny(feeCny: number | null | undefined): string {
  if (feeCny === null || feeCny === undefined || feeCny <= 0) {
    return "未公开";
  }
  if (feeCny >= 10_000) {
    const wan = feeCny / 10_000;
    const formattedWan = Number.isInteger(wan) ? wan.toString() : wan.toFixed(1);
    return `¥${feeCny.toLocaleString("en-US")} (${formattedWan}万)`;
  }
  return `¥${feeCny.toLocaleString("en-US")}`;
}

export function formatFeeCompact(feeCny: number | null | undefined): string {
  if (feeCny === null || feeCny === undefined || feeCny <= 0) {
    return "未公开";
  }
  if (feeCny >= 10_000) {
    const wan = feeCny / 10_000;
    return `¥${Number.isInteger(wan) ? wan.toString() : wan.toFixed(1)}万`;
  }
  return `¥${feeCny.toLocaleString("en-US")}`;
}

const TRANSFER_TYPE_LABELS: Record<TransferType, string> = {
  permanent: "正式转会",
  loan: "租借",
  academy_promotion: "青训提拔",
  draft: "选秀",
  free_agent_in: "自由人加盟",
  release: "离队 / 自由人",
  retire: "退役",
  status_change: "状态变更",
  staff: "赛训/教练变动",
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
  inactive: "休赛 / 非活跃",
  retired: "已退役",
  free_agent: "自由人",
};

export function formatStatusLabel(status: PlayerStatus): string {
  return PLAYER_STATUS_LABELS[status];
}

const ALIAS_TYPE_LABELS: Record<PlayerAliasType, string> = {
  handle: "赛场 ID",
  real_name_zh: "中文实名",
  real_name_pinyin: "拼音",
  liquipedia_link: "词条名",
  nickname: "外号 / 别名",
};

export function formatAliasTypeLabel(type: PlayerAliasType): string {
  return ALIAS_TYPE_LABELS[type];
}
