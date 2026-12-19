import { z } from "zod";
import { isOfficialPelSeasonCode } from "./seasons.js";

export const PersonRoleSchema = z.enum(["player", "coach", "manager", "analyst"]);
export type PersonRole = z.infer<typeof PersonRoleSchema>;

export const PlayerStatusSchema = z.enum(["active", "inactive", "retired", "free_agent"]);
export type PlayerStatus = z.infer<typeof PlayerStatusSchema>;

export const TransferTypeSchema = z.enum([
  "permanent",
  "loan",
  "loan_return",
  "internal_dispatch",
  "internal_return",
  "academy_promotion",
  "debut_join",
  "external_in",
  "external_out",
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

export const FeeSourceSchema = z.enum(["official", "community_reported", "undisclosed"]);
export type FeeSource = z.infer<typeof FeeSourceSchema>;

export const CommunityFeeEntrySchema = z.object({
  playerSlugOrHandle: z.string().trim().min(1),
  toFranchise: z.string().trim().min(1),
  seasonCode: z
    .string()
    .trim()
    .refine(isOfficialPelSeasonCode, "seasonCode must be one of the 14 official PEL seasons"),
  fromFranchise: z.string().trim().min(1).optional(),
  transferDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "transferDate must be YYYY-MM-DD")
    .optional(),
  feeCny: z.number().int().positive(),
  feeSource: z.literal("community_reported").default("community_reported"),
  feeSourceNote: z.string().trim().min(1),
  sourceUrl: z.string().url().optional(),
});
export type CommunityFeeEntry = z.infer<typeof CommunityFeeEntrySchema>;

export const CommunityFeesFileSchema = z.object({
  $comment: z.string().optional(),
  schemaVersion: z.number().int().positive().default(1),
  exampleTemplate: z.record(z.unknown()).optional(),
  entries: z.array(CommunityFeeEntrySchema),
});
export type CommunityFeesFile = z.infer<typeof CommunityFeesFileSchema>;
