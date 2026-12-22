import { classifyNonCoreClub, formatSeasonLabel, PEL_TOKENS } from "@pel/shared";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { ArchiveSearchButton } from "@/components/archive-search-button";
import { ClubName } from "@/components/club-name";
import { PlayerAvatar } from "@/components/player-avatar";
import { TeamCrest } from "@/components/team-crest";
import {
  formatAliasTypeLabel,
  formatFeeCny,
  formatRoleLabel,
  formatStatusLabel,
  formatTransferType,
  isCommunityReportedFee,
  shouldShowFeeSourceNote,
} from "@/lib/format";
import { getAllStaticPlayerIds, getPlayerProfile } from "@/lib/static-profiles";

export const dynamicParams = false;

export function generateStaticParams(): Array<{ id: string }> {
  return getAllStaticPlayerIds().map((id) => ({ id }));
}

interface PlayerProfilePageProps {
  params: Promise<{ id: string }>;
}

const getCachedPlayerProfile = cache(async (id: string) => getPlayerProfile(id));

export async function generateMetadata({ params }: PlayerProfilePageProps): Promise<Metadata> {
  const { id } = await params;
  const profile = await getCachedPlayerProfile(id);
  if (!profile) {
    return { title: "未找到选手档案 · PEL Lineage" };
  }
  const realName = profile.player.realNameZh ? ` (${profile.player.realNameZh})` : "";
  return {
    title: `${profile.player.currentHandle}${realName} — PEL 职业履历档案`,
    description: `${profile.player.currentHandle} 完整 PEL 职业生涯变动时间线、别名索引与历史共事档案。`,
  };
}

export default async function PlayerProfilePage({ params }: PlayerProfilePageProps) {
  const { id } = await params;
  const profile = await getCachedPlayerProfile(id);
  if (!profile) {
    notFound();
  }

  const { player, aliases, transfers, teammatesBySeason } = profile;
  const topBidCount = transfers.filter((tr) => tr.isTopBid).length;
  const maxFeeCny = transfers.reduce((max, tr) => Math.max(max, tr.feeCny ?? 0), 0);
  const hasPlayerHistory =
    player.primaryRole === "player" || transfers.some((tr) => tr.transferType !== "staff");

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
            <span className="font-mono text-xs text-ink-muted">PLAYER ARCHIVE</span>
          </div>

          <div className="flex items-center gap-2">
            <ArchiveSearchButton />
            {teammatesBySeason.length > 0 && (
              <Link
                href={`/?view=teammates&focusPlayer=${encodeURIComponent(player.id)}`}
                className="border border-border-strong bg-surface-elevated px-3 py-1.5 text-xs font-semibold text-ink transition-colors hover:bg-surface-muted"
              >
                队友图谱聚焦 →
              </Link>
            )}
            <Link
              href={`/?focusPlayer=${encodeURIComponent(player.id)}`}
              className="bg-ink px-3.5 py-1.5 text-xs font-semibold text-surface transition-opacity hover:opacity-90"
            >
              转会图谱聚焦 →
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto flex max-w-5xl flex-col gap-8 px-5 py-8">
        {/* Hero identity block */}
        <section className="border border-border-default bg-surface-elevated p-6">
          <div className="flex flex-wrap items-start justify-between gap-6">
            <div className="flex items-start gap-4">
              <PlayerAvatar
                src={player.avatarUrl}
                handle={player.currentHandle}
                subtitle={player.realNameZh}
                ringColor={player.currentFranchise?.brandColor ?? PEL_TOKENS.color.inkPrimary}
                size={68}
                zoomable
              />
              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] uppercase">
                  <span className="bg-ink px-2 py-0.5 font-semibold text-surface">
                    {formatRoleLabel(player.primaryRole)}
                  </span>
                  <span className="border border-border-subtle bg-surface px-2 py-0.5 text-ink-secondary">
                    {formatStatusLabel(player.status, player.primaryRole)}
                  </span>
                  {topBidCount > 0 && (
                    <span
                      className="px-2 py-0.5 font-bold text-white"
                      style={{ backgroundColor: PEL_TOKENS.color.accentMarquee }}
                    >
                      标王 × {topBidCount}
                    </span>
                  )}
                </div>

                <h1 className="text-3xl font-black tracking-tight text-ink sm:text-4xl">
                  {player.currentHandle}
                </h1>

                {(player.realNameZh || player.realNamePinyin) && (
                  <p className="text-sm font-medium text-ink-secondary">
                    {[player.realNameZh, player.realNamePinyin].filter(Boolean).join(" · ")}
                  </p>
                )}

                {player.currentFranchise && (
                  <div className="mt-1 flex items-center gap-2">
                    <span className="font-mono text-xs text-ink-muted">当前所属：</span>
                    <Link
                      href={`/teams/${player.currentFranchise.id}`}
                      className="inline-flex items-center gap-2 border border-border-default bg-surface px-2.5 py-1 text-xs font-semibold text-ink hover:border-border-strong"
                    >
                      <TeamCrest
                        src={player.currentFranchise.logoUrl}
                        alt={player.currentFranchise.canonicalNameZh}
                        size={20}
                      />
                      <ClubName
                        nameZh={player.currentFranchise.canonicalNameZh}
                        code={player.currentFranchise.canonicalCode}
                      />
                    </Link>
                  </div>
                )}
              </div>
            </div>

            {/* Key numeric telemetry (tabular-nums) */}
            <div className="grid grid-cols-3 gap-4 border-t border-border-subtle pt-4 font-mono sm:border-t-0 sm:border-l sm:pt-0 sm:pl-6">
              <div>
                <div className="text-[10px] text-ink-muted uppercase">变动记录</div>
                <div className="mt-1 text-xl font-bold text-ink tabular-nums">
                  {transfers.length}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-ink-muted uppercase">共事赛季</div>
                <div className="mt-1 text-xl font-bold text-ink tabular-nums">
                  {teammatesBySeason.length}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-ink-muted uppercase">最高转会费</div>
                <div
                  className="mt-1 text-sm font-bold tabular-nums"
                  style={{
                    color:
                      maxFeeCny > 0 ? PEL_TOKENS.color.accentMarquee : PEL_TOKENS.color.inkMuted,
                  }}
                >
                  {formatFeeCny(maxFeeCny > 0 ? maxFeeCny : null)}
                </div>
              </div>
            </div>
          </div>

          {/* All aliases */}
          {aliases.length > 0 && (
            <div className="mt-5 border-t border-border-subtle pt-4">
              <div className="mb-2 font-mono text-[10px] font-semibold tracking-wider text-ink-muted uppercase">
                历史 ID / 别名索引（{aliases.length}）
              </div>
              <div className="flex flex-wrap gap-1.5">
                {aliases.map((item) => (
                  <span
                    key={item.id}
                    className="inline-flex items-center gap-1.5 border border-border-subtle bg-surface px-2 py-0.5 text-xs text-ink"
                  >
                    <span className="font-medium">{item.alias}</span>
                    <span className="font-mono text-[10px] text-ink-muted">
                      {formatAliasTypeLabel(item.aliasType, hasPlayerHistory)}
                    </span>
                  </span>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Full Career Movement Timeline */}
        <section className="flex flex-col gap-3">
          <div className="flex items-baseline justify-between">
            <h2 className="text-lg font-extrabold tracking-tight text-ink">职业生涯变动时间线</h2>
            <span className="font-mono text-xs text-ink-muted tabular-nums">
              {transfers.length} RECORDS
            </span>
          </div>

          {transfers.length === 0 ? (
            <div className="border border-border-subtle bg-surface-elevated p-6 text-sm text-ink-muted">
              暂无公开职业变动记录。
            </div>
          ) : (
            <div className="flex flex-col divide-y divide-border-subtle border border-border-default bg-surface-elevated">
              {transfers.map((tr) => (
                <article
                  key={tr.id}
                  className="flex flex-col justify-between gap-3 p-4 sm:flex-row sm:items-center"
                >
                  <div className="flex flex-col gap-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-ink tabular-nums">
                        {tr.transferDate}
                      </span>
                      <span className="bg-surface-muted px-1.5 py-0.5 font-mono text-[11px] font-medium text-ink-secondary">
                        {formatSeasonLabel(tr.seasonCode)}
                      </span>
                      <span className="text-xs text-ink-muted">
                        {formatTransferType(tr.transferType)}
                      </span>
                      {tr.isTopBid ? (
                        <span
                          className="px-1.5 py-0.5 font-mono text-[10px] font-bold tracking-wider text-white uppercase"
                          style={{ backgroundColor: PEL_TOKENS.color.accentMarquee }}
                        >
                          当期标王
                        </span>
                      ) : (tr.feeCny ?? 0) >= 3_000_000 ? (
                        <span className="border border-border-strong bg-surface-muted px-1.5 py-0.5 font-mono text-[10px] font-bold text-ink">
                          重磅转会
                        </span>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-ink">
                      {tr.fromFranchise ? (
                        <Link
                          href={`/teams/${tr.fromFranchise.id}`}
                          className="inline-flex items-center gap-1.5 hover:underline"
                        >
                          <TeamCrest
                            src={tr.fromFranchise.logoUrl}
                            alt={tr.fromFranchise.canonicalNameZh}
                            size={20}
                          />
                          <ClubName
                            nameZh={tr.fromFranchise.canonicalNameZh}
                            code={tr.fromFranchise.canonicalCode}
                            className="truncate pr-1 font-extrabold italic text-ink"
                          />
                        </Link>
                      ) : tr.fromExternalTeam ? (
                        (() => {
                          const clubInfo = classifyNonCoreClub(tr.fromExternalTeam);
                          const isPelSeat = clubInfo?.tier === "pel_seat";
                          return (
                            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-secondary">
                              <span className={isPelSeat ? "font-bold text-ink" : undefined}>
                                {clubInfo?.canonicalName ?? tr.fromExternalTeam}
                              </span>
                              <span
                                className={`border px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                                  isPelSeat
                                    ? "border-border-strong bg-surface-muted text-ink"
                                    : "border-border-subtle bg-surface font-normal text-ink-muted"
                                }`}
                              >
                                {clubInfo?.badgeLabel ?? "次级 / 非PEL"}
                              </span>
                            </span>
                          );
                        })()
                      ) : (
                        <span className="text-xs font-normal text-ink-muted">
                          {tr.transferType === "debut_join"
                            ? "首次注册"
                            : tr.transferType === "academy_promotion"
                              ? "青训体系"
                              : tr.transferType === "staff"
                                ? "无原东家 / 自由受聘"
                                : "自由人"}
                        </span>
                      )}

                      <span className="font-mono text-ink-subtle">→</span>

                      {tr.toFranchise ? (
                        <Link
                          href={`/teams/${tr.toFranchise.id}`}
                          className="inline-flex items-center gap-1.5 hover:underline"
                        >
                          <TeamCrest
                            src={tr.toFranchise.logoUrl}
                            alt={tr.toFranchise.canonicalNameZh}
                            size={20}
                          />
                          <ClubName
                            nameZh={tr.toFranchise.canonicalNameZh}
                            code={tr.toFranchise.canonicalCode}
                            className="truncate pr-1 font-extrabold italic text-ink"
                          />
                        </Link>
                      ) : tr.toExternalTeam ? (
                        (() => {
                          const clubInfo = classifyNonCoreClub(tr.toExternalTeam);
                          const isPelSeat = clubInfo?.tier === "pel_seat";
                          return (
                            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-secondary">
                              <span className={isPelSeat ? "font-bold text-ink" : undefined}>
                                {clubInfo?.canonicalName ?? tr.toExternalTeam}
                              </span>
                              <span
                                className={`border px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                                  isPelSeat
                                    ? "border-border-strong bg-surface-muted text-ink"
                                    : "border-border-subtle bg-surface font-normal text-ink-muted"
                                }`}
                              >
                                {clubInfo?.badgeLabel ?? "次级 / 非PEL"}
                              </span>
                            </span>
                          );
                        })()
                      ) : (
                        <span className="text-xs font-normal text-ink-muted">
                          {tr.transferType === "retire"
                            ? "退役"
                            : tr.transferType === "loan"
                              ? "外部俱乐部（租借）"
                              : tr.transferType === "staff"
                                ? "离任 / 离队"
                                : "自由人（离队）"}
                        </span>
                      )}
                    </div>

                    {tr.notes && <p className="text-xs text-ink-muted">{tr.notes}</p>}
                  </div>

                  <div className="flex shrink-0 flex-col items-start gap-1 sm:items-end">
                    <div className="flex items-center gap-1.5">
                      <span
                        className="font-mono text-sm font-bold tabular-nums"
                        style={{
                          color: tr.isTopBid
                            ? PEL_TOKENS.color.accentMarquee
                            : tr.feeCny
                              ? PEL_TOKENS.color.inkPrimary
                              : PEL_TOKENS.color.inkMuted,
                        }}
                      >
                        {formatFeeCny(tr.feeCny)}
                      </span>
                      {isCommunityReportedFee(tr.feeSource, tr.feeCny) && (
                        <span
                          title={tr.feeSourceNote ?? "多方媒体报道转会费"}
                          className="border border-border-default bg-surface-muted px-1 py-0.5 font-mono text-[9px] font-semibold text-ink-secondary"
                        >
                          媒报
                        </span>
                      )}
                    </div>
                    {shouldShowFeeSourceNote({
                      feeSource: tr.feeSource,
                      feeCny: tr.feeCny,
                      isTopBid: tr.isTopBid,
                      feeSourceNote: tr.feeSourceNote,
                    }) && (
                      <p className="max-w-xs text-[11px] leading-snug text-ink-muted sm:text-right">
                        {tr.feeSourceNote}
                      </p>
                    )}
                    {tr.sourceUrl && (
                      <a
                        href={tr.sourceUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="font-mono text-[11px] text-accent-primary hover:underline"
                      >
                        来源公告 ↗
                      </a>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>

        {/* Historical Teammates Grouped by Season */}
        <section className="flex flex-col gap-3">
          <div className="flex items-baseline justify-between">
            <h2 className="text-lg font-extrabold tracking-tight text-ink">历史共事队友</h2>
            <span className="font-mono text-xs text-ink-muted tabular-nums">
              {teammatesBySeason.length} SEASON STINTS
            </span>
          </div>

          {teammatesBySeason.length === 0 ? (
            <div className="border border-border-subtle bg-surface-elevated p-6 text-sm text-ink-muted">
              暂无已记录的同赛季共事队友数据。
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {teammatesBySeason.map((group) => (
                <div
                  key={`${group.seasonCode}-${group.franchise.id}`}
                  className="flex flex-col gap-3 border border-border-default bg-surface-elevated p-4"
                >
                  <div className="flex items-center justify-between gap-2 border-b border-border-subtle pb-2">
                    <Link
                      href={`/teams/${group.franchise.id}`}
                      className="inline-flex items-center gap-2 hover:underline"
                    >
                      <TeamCrest
                        src={group.franchise.logoUrl}
                        alt={group.franchise.canonicalNameZh}
                        size={20}
                      />
                      <ClubName
                        nameZh={group.franchise.canonicalNameZh}
                        code={group.franchise.canonicalCode}
                        className="truncate pr-1 text-sm font-extrabold italic text-ink"
                      />
                    </Link>
                    <span className="bg-surface-muted px-2 py-0.5 font-mono text-[11px] font-semibold text-ink-secondary">
                      {group.seasonLabel}
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {group.teammates.map((tm) => (
                      <Link
                        key={tm.id}
                        href={`/players/${tm.id}`}
                        className="inline-flex items-center gap-1.5 border border-border-subtle bg-surface px-2 py-1 text-xs font-medium text-ink transition-colors hover:border-border-strong hover:bg-surface-muted"
                      >
                        <PlayerAvatar
                          src={tm.avatarUrl}
                          handle={tm.currentHandle}
                          ringColor={group.franchise.brandColor}
                          size={18}
                        />
                        <span>{tm.currentHandle}</span>
                        {tm.realNameZh && (
                          <span className="text-[10px] text-ink-muted">({tm.realNameZh})</span>
                        )}
                        {tm.role !== "player" && (
                          <span className="bg-surface-muted px-1 py-0.5 font-mono text-[9px] font-semibold text-ink-secondary">
                            {formatRoleLabel(tm.role)}
                          </span>
                        )}
                      </Link>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
