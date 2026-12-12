import { z } from "zod";

export const PersonRoleSchema = z.enum(["player", "coach", "manager", "analyst"]);
export type PersonRole = z.infer<typeof PersonRoleSchema>;

export const PlayerStatusSchema = z.enum(["active", "inactive", "retired", "free_agent"]);
export type PlayerStatus = z.infer<typeof PlayerStatusSchema>;

export const TransferTypeSchema = z.enum([
  "permanent",
  "loan",
  "academy_promotion",
  "draft",
  "free_agent_in",
  "release",
  "retire",
  "status_change",
  "staff",
]);
export type TransferType = z.infer<typeof TransferTypeSchema>;

export const WindowTypeSchema = z.enum([
  "spring",
  "summer",
  "fall",
  "winter",
  "mid_season",
  "draft",
]);
export type WindowType = z.infer<typeof WindowTypeSchema>;

export const DatePrecisionSchema = z.enum(["day", "month", "year", "unknown"]);
export type DatePrecision = z.infer<typeof DatePrecisionSchema>;

export const DocTypeSchema = z.enum([
  "timeline_event",
  "transfer_story",
  "club_history",
  "official_announcement",
]);
export type DocType = z.infer<typeof DocTypeSchema>;

export const PlayerAliasTypeSchema = z.enum([
  "handle",
  "real_name_zh",
  "real_name_pinyin",
  "liquipedia_link",
  "nickname",
]);
export type PlayerAliasType = z.infer<typeof PlayerAliasTypeSchema>;
