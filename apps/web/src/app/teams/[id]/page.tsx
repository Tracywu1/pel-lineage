import { getTeamProfileById } from "@pel/db";
import { formatSeasonLabel, PEL_TOKENS } from "@pel/shared";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { TeamCrest } from "@/components/team-crest";
import { formatFeeCny, formatRoleLabel, formatStatusLabel, formatTransferType } from "@/lib/format";

export const revalidate = 3600;

interface TeamProfilePageProps {
  params: Promise<{ id: string }>;
}

export async function generateMetadata({ params }: TeamProfilePageProps): Promise<Metadata> {
  const { id } = await params;
  const profile = await getTeamProfileById(id);
  if (!profile) {
    return { title: "未找到俱乐部档案 · PEL Lineage" };
  }
  return {
    title: `${profile.franchise.canonicalNameZh} (${profile.franchise.canonicalCode}) — PEL 俱乐部档案`,
    description: `${profile.franchise.canonicalNameZh} 历届赛季身份、主场城市标签、夺冠荣誉、当前大名单与转会记录。`,
  };
}

export default async function TeamProfilePage({ params }: TeamProfilePageProps) {
  const { id } = await params;
  const profile = await getTeamProfileById(id);
  if (!profile) {
    notFound();
  }

  const { franchise, identities, championships, currentRoster, transfers } = profile;
  const topBidTransfers = transfers.filter((tr) => tr.isTopBid);
  const distinctCities = [
    ...new Set(identities.map((i) => i.homeCity).filter((city): city is string => Boolean(city))),
  ];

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

          <Link
            href={`/?focusTeam=${encodeURIComponent(franchise.id)}`}
            className="bg-ink px-3.5 py-1.5 text-xs font-semibold text-surface transition-opacity hover:opacity-90"
          >
            在谱系画布中聚焦 →
          </Link>
        </div>
      </header>

      <main className="mx-auto flex max-w-5xl flex-col gap-8 px-5 py-8">
        {/* Franchise hero header */}
        <section className="border border-border-default bg-surface-elevated p-6">
          <div className="flex flex-wrap items-start justify-between gap-6">
            <div className="flex items-start gap-4">
              <TeamCrest src={franchise.logoUrl} alt={franchise.canonicalNameZh} size={56} />
              <div className="flex flex-col gap-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-2xl font-black italic tracking-tight text-ink sm:text-3xl">
                    {franchise.canonicalCode}
                  </span>
                  <h1 className="text-xl font-bold tracking-tight text-ink sm:text-2xl">
                    {franchise.canonicalNameZh}
                  </h1>
                </div>
                <p className="text-sm text-ink-secondary">{franchise.canonicalNameEn}</p>
                <div className="mt-1 flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
                  {distinctCities.map((city) => (
                    <span
                      key={city}
                      className="border border-border-subtle bg-surface px-2 py-0.5 text-ink-secondary"
                    >
                      主场城市：{city}
                    </span>
                  ))}
                  {franchise.foundedDate && (
                    <span className="border border-border-subtle bg-surface px-2 py-0.5 text-ink-muted tabular-nums">
                      建队：{franchise.foundedDate}
                    </span>
                  )}
                </div>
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
                <div className="text-[10px] text-ink-muted uppercase">当前大名单</div>
                <div className="mt-1 text-xl font-bold text-ink tabular-nums">
                  {currentRoster.length}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-ink-muted uppercase">转会记录</div>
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

        {/* Current Active Roster */}
        <section className="flex flex-col gap-3">
          <div className="flex items-baseline justify-between">
            <h2 className="text-lg font-extrabold tracking-tight text-ink">当前在役大名单</h2>
            <span className="font-mono text-xs text-ink-muted tabular-nums">
              {currentRoster.length} MEMBERS
            </span>
          </div>

          {currentRoster.length === 0 ? (
            <div className="border border-border-subtle bg-surface-elevated p-5 text-sm text-ink-muted">
              暂无记录的当前在役阵容。
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {currentRoster.map((member) => (
                <Link
                  key={member.id}
                  href={`/players/${member.id}`}
                  className="flex items-center justify-between border border-border-default bg-surface-elevated p-3.5 transition-colors hover:border-border-strong"
                >
                  <div className="min-w-0">
                    <div className="truncate text-sm font-bold text-ink">
                      {member.currentHandle}
                    </div>
                    <div className="truncate text-xs text-ink-muted">
                      {[member.realNameZh, member.realNamePinyin].filter(Boolean).join(" · ") ||
                        formatStatusLabel(member.status)}
                    </div>
                  </div>
                  <span className="shrink-0 bg-surface-muted px-2 py-0.5 font-mono text-[10px] font-semibold text-ink-secondary">
                    {formatRoleLabel(member.primaryRole)}
                  </span>
                </Link>
              ))}
            </div>
          )}
        </section>

        {/* Marquee / Top Bid Highlights (if any) */}
        {topBidTransfers.length > 0 && (
          <section className="flex flex-col gap-3">
            <div className="flex items-baseline justify-between">
              <h2 className="text-lg font-extrabold tracking-tight text-ink">队史标王记录</h2>
              <span
                className="font-mono text-xs font-bold tabular-nums"
                style={{ color: PEL_TOKENS.color.accentMarquee }}
              >
                {topBidTransfers.length} MARQUEE DEALS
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
                    </div>
                    <Link
                      href={`/players/${tr.player.id}`}
                      className="text-base font-extrabold text-ink hover:underline"
                    >
                      {tr.player.currentHandle}
                      {tr.player.realNameZh ? ` (${tr.player.realNameZh})` : ""}
                    </Link>
                  </div>
                  <div
                    className="shrink-0 font-mono text-sm font-bold tabular-nums"
                    style={{ color: PEL_TOKENS.color.accentMarquee }}
                  >
                    {formatFeeCny(tr.feeCny)}
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Seasonal Identity & Home City Tags */}
        <section className="flex flex-col gap-3">
          <div className="flex items-baseline justify-between">
            <h2 className="text-lg font-extrabold tracking-tight text-ink">
              历届赛季身份与主场城市
            </h2>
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
                {identity.homeCity && (
                  <span
                    className={`font-mono text-[10px] ${
                      identity.isChampion ? "text-surface/80" : "text-ink-muted"
                    }`}
                  >
                    {identity.homeCity}
                  </span>
                )}
                {identity.isChampion && (
                  <span className="font-mono text-[10px] font-bold">★ 冠军</span>
                )}
              </div>
            ))}
          </div>
        </section>

        {/* Full Transfer In / Out Log */}
        <section className="flex flex-col gap-3">
          <div className="flex items-baseline justify-between">
            <h2 className="text-lg font-extrabold tracking-tight text-ink">历届核心转入转出记录</h2>
            <span className="font-mono text-xs text-ink-muted tabular-nums">
              {transfers.length} TRANSFERS
            </span>
          </div>

          <div className="flex flex-col divide-y divide-border-subtle border border-border-default bg-surface-elevated">
            {transfers.map((tr) => (
              <article
                key={tr.id}
                className="flex flex-col justify-between gap-2 p-3.5 sm:flex-row sm:items-center"
              >
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="w-24 shrink-0 font-mono text-xs text-ink-muted tabular-nums">
                    {tr.transferDate}
                  </span>
                  <span
                    className={`w-12 shrink-0 py-0.5 text-center font-mono text-[10px] font-bold uppercase ${
                      tr.direction === "in"
                        ? "bg-ink text-surface"
                        : tr.direction === "out"
                          ? "border border-border-default bg-surface text-ink-secondary"
                          : "bg-surface-muted text-ink-muted"
                    }`}
                  >
                    {tr.direction === "in" ? "转入" : tr.direction === "out" ? "转出" : "队内"}
                  </span>
                  <Link
                    href={`/players/${tr.player.id}`}
                    className="font-bold text-ink hover:underline"
                  >
                    {tr.player.currentHandle}
                  </Link>
                  <span className="text-xs text-ink-muted">
                    {formatTransferType(tr.transferType)}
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
                  {tr.isTopBid && (
                    <span
                      className="px-1.5 py-0.5 font-mono text-[10px] font-bold text-white"
                      style={{ backgroundColor: PEL_TOKENS.color.accentMarquee }}
                    >
                      标王
                    </span>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-3">
                  <span
                    className="font-mono text-xs font-semibold tabular-nums"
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
                  {tr.sourceUrl && (
                    <a
                      href={tr.sourceUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="font-mono text-[11px] text-accent-primary hover:underline"
                    >
                      信源 ↗
                    </a>
                  )}
                </div>
              </article>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}
