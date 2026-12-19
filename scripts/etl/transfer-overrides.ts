import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { NewTransfer } from "@pel/db";
import {
  isOfficialPelSeasonCode,
  type OfficialPelSeasonCode,
  type TransferType,
  TransferTypeSchema,
  type WindowType,
  WindowTypeSchema,
} from "@pel/shared";
import type { PlayerRegistry } from "./data-hygiene.js";
import { deriveSeasonAndWindow } from "./wikitext-parser.js";

export interface TransferOverrideEntry {
  playerSlugOrHandle: string;
  transferDate: string;
  newTransferDate?: string;
  matchFromFranchiseId?: string;
  matchToFranchiseId?: string | null;
  matchSourceUrlContains?: string;
  fromFranchiseId?: string;
  toFranchiseId?: string;
  transferType?: TransferType;
  isTopBid?: boolean;
  feeSourceNote?: string;
  sourceUrl?: string | null;
  notes?: string;
  drop?: boolean;
}

export interface SupplementalTransferEntry {
  playerSlugOrHandle: string;
  transferDate: string;
  seasonCode: OfficialPelSeasonCode;
  windowType: WindowType;
  transferType: TransferType;
  fromFranchiseId: string | null;
  toFranchiseId: string | null;
  roleFrom?: string | null;
  roleTo?: string | null;
  sourceUrl?: string | null;
  notes?: string | null;
}

export interface LoadedTransferOverrides {
  entries: TransferOverrideEntry[];
  supplementalTransfers: SupplementalTransferEntry[];
}

export async function loadTransferOverrides(filePath: string): Promise<LoadedTransferOverrides> {
  try {
    const raw = await readFile(filePath, "utf-8");
    const parsed = JSON.parse(raw) as { entries?: unknown; supplementalTransfers?: unknown };
    const valid: TransferOverrideEntry[] = [];
    if (Array.isArray(parsed.entries)) {
      for (const item of parsed.entries) {
        if (!item || typeof item !== "object") {
          continue;
        }
        const rec = item as Record<string, unknown>;
        const playerSlugOrHandle =
          typeof rec.playerSlugOrHandle === "string" ? rec.playerSlugOrHandle.trim() : "";
        const transferDate = typeof rec.transferDate === "string" ? rec.transferDate.trim() : "";
        if (playerSlugOrHandle.length === 0 || !/^\d{4}-\d{2}-\d{2}$/.test(transferDate)) {
          continue;
        }
        const entry: TransferOverrideEntry = { playerSlugOrHandle, transferDate };
        if (
          typeof rec.newTransferDate === "string" &&
          /^\d{4}-\d{2}-\d{2}$/.test(rec.newTransferDate.trim())
        ) {
          entry.newTransferDate = rec.newTransferDate.trim();
        }
        if (
          typeof rec.matchFromFranchiseId === "string" &&
          rec.matchFromFranchiseId.trim().length > 0
        ) {
          entry.matchFromFranchiseId = rec.matchFromFranchiseId.trim().toLowerCase();
        }
        if (rec.matchToFranchiseId === null) {
          entry.matchToFranchiseId = null;
        } else if (
          typeof rec.matchToFranchiseId === "string" &&
          rec.matchToFranchiseId.trim().length > 0
        ) {
          entry.matchToFranchiseId = rec.matchToFranchiseId.trim().toLowerCase();
        }
        if (
          typeof rec.matchSourceUrlContains === "string" &&
          rec.matchSourceUrlContains.trim().length > 0
        ) {
          entry.matchSourceUrlContains = rec.matchSourceUrlContains.trim();
        }
        if (typeof rec.fromFranchiseId === "string" && rec.fromFranchiseId.trim().length > 0) {
          entry.fromFranchiseId = rec.fromFranchiseId.trim().toLowerCase();
        }
        if (typeof rec.toFranchiseId === "string" && rec.toFranchiseId.trim().length > 0) {
          entry.toFranchiseId = rec.toFranchiseId.trim().toLowerCase();
        }
        if (rec.transferType !== undefined) {
          entry.transferType = TransferTypeSchema.parse(rec.transferType);
        }
        if (typeof rec.isTopBid === "boolean") {
          entry.isTopBid = rec.isTopBid;
        }
        if (typeof rec.drop === "boolean") {
          entry.drop = rec.drop;
        }
        if (typeof rec.feeSourceNote === "string" && rec.feeSourceNote.trim().length > 0) {
          entry.feeSourceNote = rec.feeSourceNote.trim();
        }
        if (rec.sourceUrl === null) {
          entry.sourceUrl = null;
        } else if (typeof rec.sourceUrl === "string" && rec.sourceUrl.trim().length > 0) {
          entry.sourceUrl = rec.sourceUrl.trim();
        }
        if (typeof rec.notes === "string" && rec.notes.trim().length > 0) {
          entry.notes = rec.notes.trim();
        }
        valid.push(entry);
      }
    }

    const supplementalTransfers: SupplementalTransferEntry[] = [];
    if (Array.isArray(parsed.supplementalTransfers)) {
      for (const item of parsed.supplementalTransfers) {
        if (!item || typeof item !== "object") {
          continue;
        }
        const rec = item as Record<string, unknown>;
        const playerSlugOrHandle =
          typeof rec.playerSlugOrHandle === "string" ? rec.playerSlugOrHandle.trim() : "";
        const transferDate = typeof rec.transferDate === "string" ? rec.transferDate.trim() : "";
        const seasonCode = typeof rec.seasonCode === "string" ? rec.seasonCode.trim() : "";
        if (
          playerSlugOrHandle.length === 0 ||
          !/^\d{4}-\d{2}-\d{2}$/.test(transferDate) ||
          !isOfficialPelSeasonCode(seasonCode)
        ) {
          continue;
        }
        const transferType = TransferTypeSchema.parse(rec.transferType);
        const windowType = WindowTypeSchema.parse(rec.windowType);
        const fromFranchiseId =
          typeof rec.fromFranchiseId === "string" && rec.fromFranchiseId.trim().length > 0
            ? rec.fromFranchiseId.trim().toLowerCase()
            : null;
        const toFranchiseId =
          typeof rec.toFranchiseId === "string" && rec.toFranchiseId.trim().length > 0
            ? rec.toFranchiseId.trim().toLowerCase()
            : null;
        supplementalTransfers.push({
          playerSlugOrHandle,
          transferDate,
          seasonCode,
          windowType,
          transferType,
          fromFranchiseId,
          toFranchiseId,
          roleFrom: typeof rec.roleFrom === "string" ? rec.roleFrom.trim() || null : null,
          roleTo: typeof rec.roleTo === "string" ? rec.roleTo.trim() || null : null,
          sourceUrl: typeof rec.sourceUrl === "string" ? rec.sourceUrl.trim() || null : null,
          notes: typeof rec.notes === "string" ? rec.notes.trim() || null : null,
        });
      }
    }

    return { entries: valid, supplementalTransfers };
  } catch {
    return { entries: [], supplementalTransfers: [] };
  }
}

export function applyTransferOverrides(params: {
  transfers: NewTransfer[];
  overrides: LoadedTransferOverrides;
  playerRegistry: PlayerRegistry;
}): { appliedCount: number; droppedCount: number; addedCount: number } {
  let appliedCount = 0;
  let droppedCount = 0;
  let addedCount = 0;
  const droppedIndices = new Set<number>();

  for (const ov of params.overrides.entries) {
    const player = params.playerRegistry.findBySlugOrAlias(ov.playerSlugOrHandle);
    if (!player) {
      continue;
    }
    params.transfers.forEach((tr, idx) => {
      if (droppedIndices.has(idx)) {
        return;
      }
      if (tr.playerId !== player.id || tr.transferDate !== ov.transferDate) {
        return;
      }
      if (ov.matchFromFranchiseId && tr.fromFranchiseId !== ov.matchFromFranchiseId) {
        return;
      }
      if (
        ov.matchToFranchiseId !== undefined &&
        (tr.toFranchiseId ?? null) !== ov.matchToFranchiseId
      ) {
        return;
      }
      if (ov.matchSourceUrlContains && !(tr.sourceUrl ?? "").includes(ov.matchSourceUrlContains)) {
        return;
      }
      if (ov.drop) {
        droppedIndices.add(idx);
        droppedCount += 1;
        return;
      }
      if (ov.newTransferDate) {
        tr.transferDate = ov.newTransferDate;
        tr.rawDateText = ov.newTransferDate;
        const derived = deriveSeasonAndWindow(ov.newTransferDate);
        if (derived) {
          tr.seasonCode = derived.seasonCode;
          tr.windowType = derived.windowType;
        }
      }
      if (ov.fromFranchiseId !== undefined) {
        tr.fromFranchiseId = ov.fromFranchiseId;
        tr.fromExternalTeam = null;
      }
      if (ov.toFranchiseId !== undefined) {
        tr.toFranchiseId = ov.toFranchiseId;
        tr.toExternalTeam = null;
      }
      if (ov.transferType) {
        tr.transferType = ov.transferType;
      }
      if (ov.isTopBid !== undefined) {
        tr.isTopBid = ov.isTopBid;
      }
      if (ov.feeSourceNote && !tr.feeSourceNote) {
        tr.feeSourceNote = ov.feeSourceNote;
      }
      if (ov.sourceUrl !== undefined) {
        tr.sourceUrl = ov.sourceUrl;
      }
      if (ov.notes) {
        tr.notes = ov.notes;
      }
      appliedCount += 1;
    });
  }

  if (droppedIndices.size > 0) {
    const kept = params.transfers.filter((_, idx) => !droppedIndices.has(idx));
    params.transfers.length = 0;
    params.transfers.push(...kept);
  }

  const existingKeys = new Set(params.transfers.map((tr) => tr.sourceKey));
  for (const sup of params.overrides.supplementalTransfers) {
    const player = params.playerRegistry.findBySlugOrAlias(sup.playerSlugOrHandle);
    if (!player) {
      continue;
    }
    const hash = createHash("sha256")
      .update(
        `supplemental|${sup.transferDate}|${player.id}|${sup.fromFranchiseId ?? "none"}|${sup.toFranchiseId ?? "none"}|${sup.transferType}`.toLowerCase(),
      )
      .digest("hex")
      .slice(0, 20);
    const sourceKey = `tr_${hash}`;
    if (existingKeys.has(sourceKey)) {
      continue;
    }
    existingKeys.add(sourceKey);
    params.transfers.push({
      sourceKey,
      playerId: player.id,
      fromFranchiseId: sup.fromFranchiseId,
      toFranchiseId: sup.toFranchiseId,
      fromExternalTeam: null,
      toExternalTeam: null,
      transferDate: sup.transferDate,
      rawDateText: sup.transferDate,
      datePrecision: "day",
      seasonCode: sup.seasonCode,
      windowType: sup.windowType,
      transferType: sup.transferType,
      roleFrom: sup.roleFrom ?? null,
      roleTo: sup.roleTo ?? null,
      feeCny: null,
      feeSource: "undisclosed",
      feeSourceNote: null,
      isTopBid: false,
      sourceUrl: sup.sourceUrl ?? null,
      sourcePage: "transfer-overrides.json",
      notes: sup.notes ?? null,
    });
    addedCount += 1;
  }

  return { appliedCount, droppedCount, addedCount };
}
