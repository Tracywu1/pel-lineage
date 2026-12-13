import { readFile } from "node:fs/promises";
import type { NewTransfer } from "@pel/db";
import {
  type CommunityFeeEntry,
  CommunityFeeEntrySchema,
  type CommunityFeesFile,
  CommunityFeesFileSchema,
  type OfficialPelSeasonCode,
} from "@pel/shared";
import type { PlayerRegistry } from "./data-hygiene.js";
import type { FranchiseMatcher } from "./pel-franchises.js";

export {
  type CommunityFeeEntry,
  CommunityFeeEntrySchema,
  type CommunityFeesFile,
  CommunityFeesFileSchema,
};

export interface ApplyCommunityFeesResult {
  totalEntries: number;
  appliedCount: number;
  skippedOfficialCount: number;
  unmatchedEntries: CommunityFeeEntry[];
}

export async function loadAndValidateCommunityFees(filePath: string): Promise<CommunityFeeEntry[]> {
  let rawText: string;
  try {
    rawText = await readFile(filePath, "utf-8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return [];
    }
    throw err;
  }

  const parsedJson: unknown = JSON.parse(rawText);
  const validated = CommunityFeesFileSchema.parse(parsedJson);
  return validated.entries;
}

function dateDiffDays(isoA: string, isoB: string): number {
  const msA = Date.parse(`${isoA}T00:00:00Z`);
  const msB = Date.parse(`${isoB}T00:00:00Z`);
  if (Number.isNaN(msA) || Number.isNaN(msB)) {
    return Number.POSITIVE_INFINITY;
  }
  return Math.abs(Math.round((msA - msB) / 86_400_000));
}

function matchesClubTarget(
  targetText: string,
  matchedFranchiseId: string | null,
  transferFranchiseId: string | null | undefined,
  transferExternalTeam: string | null | undefined,
): boolean {
  if (matchedFranchiseId) {
    return transferFranchiseId === matchedFranchiseId;
  }
  const external = transferExternalTeam?.trim().toLowerCase() ?? "";
  const query = targetText.trim().toLowerCase();
  if (!external || !query) {
    return false;
  }
  return external === query || external.includes(query) || query.includes(external);
}

/**
 * Merges curated community-reported transfer fees onto existing transfer edges.
 * Supports both core 20 PEL franchises and historical/external PEL seat clubs (e.g. 重庆狼队).
 * Official Liquipedia fees (`feeSource === 'official'`) always take precedence and are never overwritten.
 */
export function applyCommunityFeesToTransfers(params: {
  transfers: NewTransfer[];
  entries: readonly CommunityFeeEntry[];
  playerRegistry: PlayerRegistry;
  matchFranchise: FranchiseMatcher;
}): ApplyCommunityFeesResult {
  const { transfers, entries, playerRegistry, matchFranchise } = params;

  let appliedCount = 0;
  let skippedOfficialCount = 0;
  const unmatchedEntries: CommunityFeeEntry[] = [];

  for (const entry of entries) {
    const player = playerRegistry.findBySlugOrAlias(entry.playerSlugOrHandle);
    const toClub = matchFranchise(entry.toFranchise);
    const fromClub = entry.fromFranchise ? matchFranchise(entry.fromFranchise) : null;
    const seasonCode: OfficialPelSeasonCode = entry.seasonCode;

    if (!player) {
      unmatchedEntries.push(entry);
      continue;
    }

    const candidates = transfers.filter((tr) => {
      if (tr.playerId !== player.id) {
        return false;
      }
      if (
        !matchesClubTarget(
          entry.toFranchise,
          toClub?.id ?? null,
          tr.toFranchiseId,
          tr.toExternalTeam,
        )
      ) {
        return false;
      }
      if (tr.seasonCode !== seasonCode) {
        return false;
      }
      if (
        entry.fromFranchise &&
        !matchesClubTarget(
          entry.fromFranchise,
          fromClub?.id ?? null,
          tr.fromFranchiseId,
          tr.fromExternalTeam,
        )
      ) {
        return false;
      }
      return true;
    });

    if (candidates.length === 0) {
      unmatchedEntries.push(entry);
      continue;
    }

    let best = candidates[0];
    if (entry.transferDate && candidates.length > 1) {
      let bestDiff = Number.POSITIVE_INFINITY;
      for (const cand of candidates) {
        const diff = dateDiffDays(cand.transferDate, entry.transferDate);
        if (diff < bestDiff) {
          bestDiff = diff;
          best = cand;
        }
      }
    }

    if (!best) {
      unmatchedEntries.push(entry);
      continue;
    }

    // Never overwrite verified official Liquipedia fees with community-reported values
    if (best.feeCny !== null && best.feeCny !== undefined && best.feeSource === "official") {
      skippedOfficialCount += 1;
      continue;
    }

    best.feeCny = entry.feeCny;
    best.feeSource = "community_reported";
    best.feeSourceNote = entry.feeSourceNote;
    if (!best.sourceUrl && entry.sourceUrl) {
      best.sourceUrl = entry.sourceUrl;
    }
    appliedCount += 1;
  }

  return {
    totalEntries: entries.length,
    appliedCount,
    skippedOfficialCount,
    unmatchedEntries,
  };
}
