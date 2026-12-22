import { readFileSync } from "node:fs";
import path from "node:path";
import type { PlayerProfileResponse, TeamProfileResponse } from "@pel/shared";

let cachedPlayers: Record<string, PlayerProfileResponse> | null = null;
let cachedTeams: Record<string, TeamProfileResponse> | null = null;

function resolveSnapshotPath(filename: string): string {
  return path.join(process.cwd(), "src", "data", "snapshot", filename);
}

function loadPlayerProfilesSnapshot(): Record<string, PlayerProfileResponse> {
  if (!cachedPlayers) {
    const raw = readFileSync(resolveSnapshotPath("player-profiles.json"), "utf8");
    cachedPlayers = JSON.parse(raw) as Record<string, PlayerProfileResponse>;
  }
  return cachedPlayers;
}

function loadTeamProfilesSnapshot(): Record<string, TeamProfileResponse> {
  if (!cachedTeams) {
    const raw = readFileSync(resolveSnapshotPath("team-profiles.json"), "utf8");
    cachedTeams = JSON.parse(raw) as Record<string, TeamProfileResponse>;
  }
  return cachedTeams;
}

function shouldUseLiveDb(): boolean {
  return process.env.PEL_USE_LIVE_DB === "1" || process.env.NEXT_PUBLIC_DATA_SOURCE === "api";
}

export function getAllStaticPlayerIds(): string[] {
  return Object.keys(loadPlayerProfilesSnapshot());
}

export function getAllStaticTeamIds(): string[] {
  return Object.keys(loadTeamProfilesSnapshot());
}

export async function getPlayerProfile(id: string): Promise<PlayerProfileResponse | null> {
  if (shouldUseLiveDb()) {
    const { getPlayerProfileById } = await import("@pel/db");
    return getPlayerProfileById(id);
  }
  const map = loadPlayerProfilesSnapshot();
  return map[id] ?? null;
}

export async function getTeamProfile(id: string): Promise<TeamProfileResponse | null> {
  if (shouldUseLiveDb()) {
    const { getTeamProfileById } = await import("@pel/db");
    return getTeamProfileById(id);
  }
  const map = loadTeamProfilesSnapshot();
  return map[id] ?? null;
}
