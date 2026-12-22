import { formatSeasonLabel, PEL_TOKENS } from "@pel/shared";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { ArchiveSearchButton } from "@/components/archive-search-button";
import { ClubName } from "@/components/club-name";
import { PlayerAvatar } from "@/components/player-avatar";
import { TeamCrest } from "@/components/team-crest";
import { TeamTransfersSection } from "@/components/team-transfers-section";
import {
  formatFeeCny,
  formatRoleLabel,
  formatStatusLabel,
  isCommunityReportedFee,
  shouldShowFeeSourceNote,
} from "@/lib/format";
import { getAllStaticTeamIds, getTeamProfile } from "@/lib/static-profiles";

export const dynamicParams = false;

export function generateStaticParams(): Array<{ id: string }> {
  return getAllStaticTeamIds().map((id) => ({ id }));
}

interface TeamProfilePageProps {
  params: Promise<{ id: string }>;
}

const getCachedTeamProfile = cache(async (id: string) => getTeamProfile(id));

export async function generateMetadata({ params }: TeamProfilePageProps): Promise<Metadata> {
  const { id } = await params;
  const profile = await getCachedTeamProfile(id);
  if (!profile) {
    return { title: "未找到俱乐部档案 · PEL Lineage" };
  }
  return {
    title: `${profile.franchise.canonicalNameZh} (${profile.franchise.canonicalCode}) — PEL 俱乐部档案`,
    description: `${profile.franchise.canonicalNameZh} 历届赛季荣誉、在役选手与赛训团队及人员变动档案。`,
  };
}

export default async function TeamProfilePage({ params }: TeamProfilePageProps) {
  const { id } = await params;
  const profile = await getCachedTeamProfile(id);
  if (!profile) {
    notFound();
  }

  const { franchise, identities, championships, currentRoster, transfers } = profile;
  const topBidTransfers = transfers.filter((tr) => tr.isTopBid);
  const topBidInCount = topBidTransfers.filter((tr) => tr.direction === "in").length;
  const topBidOutCount = topBidTransfers.filter((tr) => tr.direction === "out").length;
  const activePlayers = currentRoster.filter((m) => m.primaryRole === "player");
  const activeStaff = currentRoster.filter((m) => m.primaryRole !== "player");

  return (
    <div className="min-h-screen bg-canvas text-ink">
      {/* Top editorial navigation bar */}
      <header className="sticky top-0 z-20 border-b border-border-subtle bg-canvas/95 backdrop-blur-xs">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-5 py-3">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="font-mono text-xs font-bold tracking-[0.16em] text-ink uppercase hover:underline"
            >
              PEL LINEAGE
            </Link>
            <span className="font-mono text-xs text-ink-subtle">/</span>
            <span className="font-mono text-xs text-ink-muted">FRANCHISE ARCHIVE</span>
          </div>

          <div className="flex items-center gap-2">
            <ArchiveSearchButton />
            <Link
              href={`/?focusTeam=${encodeURIComponent(franchise.id)}`}
              className="bg-ink px-3.5 py-1.5 text-xs font-semibold text-surface transition-opacity hover:opacity-90"
            >
              转会图谱聚焦 →
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto flex max-w-5xl flex-col gap-8 px-5 py-8">
        {/* Franchise hero header */}
        <section className="border border-border-default bg-surface-elevated p-6">
          <div className="flex flex-wrap items-start justify-between gap-6">
            <div className="flex items-start gap-4">
              <TeamCrest src={franchise.logoUrl} alt={franchise.canonicalNameZh} size={56} />
              <div className="flex flex-col gap-1.5">
                <h1 className="tracking-tight text-ink">
                  <ClubName
                    nameZh={franchise.canonicalNameZh}
                    code={franchise.canonicalCode}
                    className="pr-1.5 text-2xl font-black italic text-ink sm:text-3xl"
                  />
                </h1>
                <p className="text-sm text-ink-secondary">{franchise.canonicalNameEn}</p>
                {franchise.foundedDate && (
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
                    <span className="border border-border-subtle bg-surface px-2 py-0.5 text-ink-muted tabular-nums">
                      建队：{franchise.foundedDate}
                    </span>
                  </div>
                )}
              </div>
            </div>

            <div className="grid grid-cols-3 gap-4 border-t border-border-subtle pt-4 font-mono sm:border-t-0 sm:border-l sm:pt-0 sm:pl-6">
              <div>
                <div className="text-[10px] text-ink-muted uppercase">PEL 冠军</div>
                <div className="mt-1 text-xl font-bold text-ink tabular-nums">
                  {championships.length}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-ink-muted uppercase">在役选手</div>
                <div className="mt-1 flex items-baseline gap-1.5 text-xl font-bold text-ink tabular-nums">
                  <span>{activePlayers.length}</span>
                  {activeStaff.length > 0 && (
                    <span className="text-xs font-normal text-ink-muted">
                      +{activeStaff.length} 赛训
                    </span>
                  )}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-ink-muted uppercase">人员变动</div>
                <div className="mt-1 text-xl font-bold text-ink tabular-nums">
                  {transfers.length}
                </div>
              </div>
            </div>
          </div>

          {/* Championships badges */}
          {championships.length > 0 && (
            <div className="mt-5 border-t border-border-subtle pt-4">
              <div className="mb-2 font-mono text-[10px] font-semibold tracking-wider text-ink-muted uppercase">
                联赛夺冠荣誉
              </div>
              <div className="flex flex-wrap gap-2">
                {championships.map((champ) => (
                  <span
                    key={`${champ.seasonCode}-${champ.title}`}
                    className="inline-flex items-center gap-1.5 border border-border-strong bg-ink px-2.5 py-1 text-xs font-semibold text-surface"
                  >
                    <span className="font-mono text-[11px]">{champ.seasonLabel}</span>
                    <span>{champ.title}</span>
                  </span>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Current Active Players Roster */}
        <section className="flex flex-col gap-3">
          <div className="flex items-baseline justify-between">
            <h2 className="text-lg font-extrabold tracking-tight text-ink">当前在役选手大名单</h2>
            <span className="font-mono text-xs text-ink-muted tabular-nums">
              {activePlayers.length} ACTIVE PLAYERS
            </span>
          </div>

          {activePlayers.length === 0 ? (
            <div className="border border-border-subtle bg-surface-elevated p-5 text-sm text-ink-muted">
              暂无记录的当前在役选手阵容。
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {activePlayers.map((member) => (
                <Link
                  key={member.id}
                  href={`/players/${member.id}`}
                  className="flex items-center justify-between gap-2.5 border border-border-default bg-surface-elevated p-3.5 transition-colors hover:border-border-strong"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <PlayerAvatar
                      src={member.avatarUrl}
                      handle={member.currentHandle}
                      ringColor={franchise.brandColor}
                      size={32}
                    />
                    <div className="min-w-0">
                      <div className="truncate text-sm font-bold text-ink">
                        {member.currentHandle}
                      </div>
                      <div className="truncate text-xs text-ink-muted">
                        {[member.realNameZh, member.realNamePinyin].filter(Boolean).join(" · ") ||
                          formatStatusLabel(member.status, member.primaryRole)}
                      </div>
                    </div>
                  </div>
                  <span className="shrink-0 bg-ink px-2 py-0.5 font-mono text-[10px] font-semibold text-surface">
                    在役选手
                  </span>
                </Link>
              ))}
            </div>
          )}
        </section>

        {/* Current Coaching & Management Staff */}
        {activeStaff.length > 0 && (
          <section className="flex flex-col gap-3">
            <div className="flex items-baseline justify-between">
              <h2 className="text-lg font-extrabold tracking-tight text-ink">当前赛训与管理团队</h2>
              <span className="font-mono text-xs text-ink-muted tabular-nums">
                {activeStaff.length} STAFF
              </span>
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {activeStaff.map((member) => (
                <Link
                  key={member.id}
                  href={`/players/${member.id}`}
                  className="flex items-center justify-between gap-2.5 border border-border-subtle bg-surface-elevated p-3.5 transition-colors hover:border-border-strong"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <PlayerAvatar
                      src={member.avatarUrl}
                      handle={member.currentHandle}
                      ringColor={franchise.brandColor}
                      size={32}
                    />
                    <div className="min-w-0">
                      <div className="truncate text-sm font-bold text-ink">
                        {member.currentHandle}
                      </div>
                      <div className="truncate text-xs text-ink-muted">
                        {[member.realNameZh, member.realNamePinyin].filter(Boolean).join(" · ") ||
                          formatStatusLabel(member.status, member.primaryRole)}
                      </div>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <span className="border border-border-subtle bg-surface px-1.5 py-0.5 font-mono text-[10px] text-ink-muted">
                      {formatStatusLabel(member.status, member.primaryRole)}
                    </span>
                    <span className="bg-surface-muted px-2 py-0.5 font-mono text-[10px] font-semibold text-ink-secondary">
                      {formatRoleLabel(member.primaryRole)}
                    </span>
                  </div>
                </Link>
              ))}
            </div>
          </section>
        )}

        {/* Marquee / Top Bid Highlights (if any) */}
        {topBidTransfers.length > 0 && (
          <section className="flex flex-col gap-3">
            <div className="flex items-baseline justify-between">
              <h2 className="text-lg font-extrabold tracking-tight text-ink">队史标王记录</h2>
              <span
                className="font-mono text-xs font-bold tabular-nums"
                style={{ color: PEL_TOKENS.color.accentMarquee }}
              >
                {topBidTransfers.length} MARQUEE DEALS · {topBidInCount}入 / {topBidOutCount}出
              </span>
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {topBidTransfers.map((tr) => (
                <div
                  key={`top-${tr.id}`}
                  className="flex items-center justify-between gap-3 border border-border-strong bg-surface-elevated p-4"
                >
                  <div className="flex flex-col gap-1">
                    <div className="flex items-center gap-2">
                      <span
                        className="px-1.5 py-0.5 font-mono text-[10px] font-bold text-white"
                        style={{ backgroundColor: PEL_TOKENS.color.accentMarquee }}
                      >
                        {tr.direction === "in" ? "标王转入" : "标王转出"}
                      </span>
                      <span className="font-mono text-xs text-ink-muted tabular-nums">
                        {tr.transferDate} · {formatSeasonLabel(tr.seasonCode)}
                      </span>
                      {tr.direction === "in" && tr.fromFranchise && (
                        <Link
                          href={`/teams/${tr.fromFranchise.id}`}
                          className="font-mono text-xs text-ink-secondary hover:underline"
                        >
                          ← {tr.fromFranchise.canonicalCode}
                        </Link>
                      )}
                      {tr.direction === "out" && tr.toFranchise && (
                        <Link
                          href={`/teams/${tr.toFranchise.id}`}
                          className="font-mono text-xs text-ink-secondary hover:underline"
                        >
                          → {tr.toFranchise.canonicalCode}
                        </Link>
                      )}
                    </div>
                    <Link
                      href={`/players/${tr.player.id}`}
                      className="text-base font-extrabold text-ink hover:underline"
                    >
                      {tr.player.currentHandle}
                      {tr.player.realNameZh ? ` (${tr.player.realNameZh})` : ""}
                    </Link>
                    {shouldShowFeeSourceNote({
                      feeSource: tr.feeSource,
                      feeCny: tr.feeCny,
                      isTopBid: tr.isTopBid,
                      feeSourceNote: tr.feeSourceNote,
                    }) && <p className="text-[11px] text-ink-muted">{tr.feeSourceNote}</p>}
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <span
                      className="font-mono text-sm font-bold tabular-nums"
                      style={{ color: PEL_TOKENS.color.accentMarquee }}
                    >
                      {formatFeeCny(tr.feeCny)}
                    </span>
                    {isCommunityReportedFee(tr.feeSource, tr.feeCny) && (
                      <span
                        title={tr.feeSourceNote ?? "媒体/社区报道转会费"}
                        className="border border-border-default bg-surface-muted px-1 py-0.5 font-mono text-[9px] font-semibold text-ink-secondary"
                      >
                        媒报
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Seasonal Participation & Honors */}
        <section className="flex flex-col gap-3">
          <div className="flex items-baseline justify-between">
            <h2 className="text-lg font-extrabold tracking-tight text-ink">历届赛季参赛与荣誉</h2>
            <span className="font-mono text-xs text-ink-muted tabular-nums">
              {identities.length} SEASONS
            </span>
          </div>

          <div className="flex flex-wrap gap-2 border border-border-default bg-surface-elevated p-4">
            {identities.map((identity) => (
              <div
                key={identity.id}
                className={`flex items-center gap-2 border px-2.5 py-1.5 text-xs ${
                  identity.isChampion
                    ? "border-border-strong bg-ink text-surface"
                    : "border-border-subtle bg-surface text-ink"
                }`}
              >
                <span className="font-mono font-semibold">
                  {formatSeasonLabel(identity.seasonCode)}
                </span>
                <span>{identity.displayNameZh}</span>
                {identity.isChampion && (
                  <span className="font-mono text-[10px] font-bold">★ 冠军</span>
                )}
              </div>
            ))}
          </div>
        </section>

        {/* Full Roster Movement Log (filterable by direction, marquee & season) */}
        <TeamTransfersSection transfers={transfers} />
      </main>
    </div>
  );
}
