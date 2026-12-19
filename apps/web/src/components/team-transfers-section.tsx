"use client";

import {
  classifyNonCoreClub,
  formatSeasonLabel,
  PEL_TOKENS,
  type TeamProfileResponse,
} from "@pel/shared";
import Link from "next/link";
import { useMemo, useState } from "react";
import {
  formatFeeCny,
  formatTransferType,
  isCommunityReportedFee,
  shouldShowFeeSourceNote,
} from "@/lib/format";

type TransferFilterTab = "all" | "in" | "out" | "topBid";

interface TeamTransfersSectionProps {
  transfers: TeamProfileResponse["transfers"];
}

export function TeamTransfersSection({ transfers }: TeamTransfersSectionProps) {
  const [activeTab, setActiveTab] = useState<TransferFilterTab>("all");
  const [seasonFilter, setSeasonFilter] = useState<string>("all");

  const counts = useMemo(() => {
    let incoming = 0;
    let outgoing = 0;
    let topBid = 0;
    const seasonSet = new Set<string>();
    for (const tr of transfers) {
      if (tr.direction === "in") incoming += 1;
      else if (tr.direction === "out") outgoing += 1;
      if (tr.isTopBid) topBid += 1;
      seasonSet.add(tr.seasonCode);
    }
    const seasons = [...seasonSet].sort((a, b) => b.localeCompare(a));
    return {
      all: transfers.length,
      in: incoming,
      out: outgoing,
      topBid,
      seasons,
    };
  }, [transfers]);

  const filteredTransfers = useMemo(() => {
    return transfers.filter((tr) => {
      if (activeTab === "in" && tr.direction !== "in") return false;
      if (activeTab === "out" && tr.direction !== "out") return false;
      if (activeTab === "topBid" && !tr.isTopBid) return false;
      if (seasonFilter !== "all" && tr.seasonCode !== seasonFilter) return false;
      return true;
    });
  }, [transfers, activeTab, seasonFilter]);

  const hasFilter = activeTab !== "all" || seasonFilter !== "all";

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-baseline gap-2.5">
          <h2 className="text-lg font-extrabold tracking-tight text-ink">历届人员变动记录</h2>
          <span className="font-mono text-xs text-ink-muted tabular-nums">
            {hasFilter
              ? `显示 ${filteredTransfers.length} / ${transfers.length} 条`
              : `${transfers.length} TRANSFERS`}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center border border-border-default bg-surface-elevated p-0.5 font-mono text-[11px]">
            {(
              [
                { key: "all", label: "全部", count: counts.all },
                { key: "in", label: "转入", count: counts.in },
                { key: "out", label: "转出", count: counts.out },
                ...(counts.topBid > 0
                  ? ([{ key: "topBid", label: "标王", count: counts.topBid }] as const)
                  : []),
              ] as const
            ).map((tab) => {
              const active = activeTab === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setActiveTab(tab.key)}
                  aria-pressed={active}
                  style={
                    active && tab.key === "topBid"
                      ? { backgroundColor: PEL_TOKENS.color.accentMarquee, color: "#FFFFFF" }
                      : undefined
                  }
                  className={`cursor-pointer px-2 py-1 font-semibold transition-colors tabular-nums ${
                    active
                      ? tab.key === "topBid"
                        ? ""
                        : "bg-ink text-surface"
                      : "text-ink-secondary hover:text-ink"
                  }`}
                >
                  {tab.label} {tab.count}
                </button>
              );
            })}
          </div>

          {counts.seasons.length > 1 && (
            <select
              aria-label="按赛季筛选人员变动"
              value={seasonFilter}
              onChange={(e) => setSeasonFilter(e.target.value)}
              className="cursor-pointer border border-border-default bg-surface-elevated px-2.5 py-1.5 font-mono text-[11px] font-semibold text-ink focus:border-border-strong focus:outline-none"
            >
              <option value="all">全部赛季</option>
              {counts.seasons.map((code) => (
                <option key={code} value={code}>
                  {formatSeasonLabel(code)}
                </option>
              ))}
            </select>
          )}

          {hasFilter && (
            <button
              type="button"
              onClick={() => {
                setActiveTab("all");
                setSeasonFilter("all");
              }}
              className="cursor-pointer border border-border-default bg-surface px-2 py-1.5 font-mono text-[11px] font-semibold text-ink-secondary hover:border-border-strong hover:text-ink"
            >
              重置
            </button>
          )}
        </div>
      </div>

      {filteredTransfers.length === 0 ? (
        <div className="border border-border-subtle bg-surface-elevated p-6 text-center text-sm text-ink-muted">
          当前筛选条件下暂无人员变动记录。
        </div>
      ) : (
        <div className="flex flex-col divide-y divide-border-subtle border border-border-default bg-surface-elevated">
          {filteredTransfers.map((tr) => (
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
                {tr.direction === "in" && !tr.fromFranchise && tr.fromExternalTeam && (
                  <span className="inline-flex items-center gap-1 font-mono text-xs text-ink-secondary">
                    <span>
                      ←{" "}
                      {classifyNonCoreClub(tr.fromExternalTeam)?.canonicalName ??
                        tr.fromExternalTeam}
                    </span>
                    <span className="border border-border-subtle bg-surface px-1 py-0.5 text-[10px] text-ink-muted">
                      {classifyNonCoreClub(tr.fromExternalTeam)?.badgeLabel ?? "次级 / 非PEL"}
                    </span>
                  </span>
                )}
                {tr.direction === "out" && tr.toFranchise && (
                  <Link
                    href={`/teams/${tr.toFranchise.id}`}
                    className="font-mono text-xs text-ink-secondary hover:underline"
                  >
                    → {tr.toFranchise.canonicalCode}
                  </Link>
                )}
                {tr.direction === "out" && !tr.toFranchise && tr.toExternalTeam && (
                  <span className="inline-flex items-center gap-1 font-mono text-xs text-ink-secondary">
                    <span>
                      → {classifyNonCoreClub(tr.toExternalTeam)?.canonicalName ?? tr.toExternalTeam}
                    </span>
                    <span className="border border-border-subtle bg-surface px-1 py-0.5 text-[10px] text-ink-muted">
                      {classifyNonCoreClub(tr.toExternalTeam)?.badgeLabel ?? "次级 / 非PEL"}
                    </span>
                  </span>
                )}
                {tr.isTopBid ? (
                  <span
                    className="px-1.5 py-0.5 font-mono text-[10px] font-bold text-white"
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

              <div className="flex shrink-0 flex-col items-start gap-0.5 sm:items-end">
                <div className="flex items-center gap-2">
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
                  {isCommunityReportedFee(tr.feeSource, tr.feeCny) && (
                    <span
                      title={tr.feeSourceNote ?? "媒体/社区报道转会费"}
                      className="border border-border-default bg-surface-muted px-1 py-0.5 font-mono text-[9px] font-semibold text-ink-secondary"
                    >
                      媒报
                    </span>
                  )}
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
                {shouldShowFeeSourceNote({
                  feeSource: tr.feeSource,
                  feeCny: tr.feeCny,
                  isTopBid: tr.isTopBid,
                  feeSourceNote: tr.feeSourceNote,
                }) && (
                  <p className="max-w-xs text-[10px] leading-snug text-ink-muted sm:text-right">
                    {tr.feeSourceNote}
                  </p>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
