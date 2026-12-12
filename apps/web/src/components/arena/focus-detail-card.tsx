"use client";

import {
  formatSeasonLabel,
  type GraphFranchise,
  type GraphPlayer,
  type GraphTransfer,
  PEL_TOKENS,
} from "@pel/shared";
import Link from "next/link";
import { TeamCrest } from "@/components/team-crest";
import { formatFeeCny, formatRoleLabel, formatTransferType } from "@/lib/format";

interface FocusDetailCardProps {
  focusedPlayer: GraphPlayer | null;
  focusedFranchise: GraphFranchise | null;
  selectedTransfer: GraphTransfer | null;
  playerTransfers: readonly GraphTransfer[];
  franchiseById: ReadonlyMap<string, GraphFranchise>;
  franchiseTransferCount: number;
  franchiseTopBidCount: number;
  franchiseChampionshipCount: number;
  onSelectTransfer: (transferId: number, playerId: string) => void;
  onClearFocus: () => void;
}

/**
 * Chamfer surface #3: On-demand 45° chamfer detail floating card (.chamfer-md + .chamfer-md-inner).
 * Appears top-right only when a player, transfer edge, or club is actively focused.
 */
export function FocusDetailCard({
  focusedPlayer,
  focusedFranchise,
  selectedTransfer,
  playerTransfers,
  franchiseById,
  franchiseTransferCount,
  franchiseTopBidCount,
  franchiseChampionshipCount,
  onSelectTransfer,
  onClearFocus,
}: FocusDetailCardProps) {
  if (!focusedPlayer && !focusedFranchise) {
    return null;
  }

  const activeTransfer = selectedTransfer ?? playerTransfers[0] ?? null;
  const fromClub = activeTransfer?.fromFranchiseId
    ? (franchiseById.get(activeTransfer.fromFranchiseId) ?? null)
    : null;
  const toClub = activeTransfer?.toFranchiseId
    ? (franchiseById.get(activeTransfer.toFranchiseId) ?? null)
    : null;

  return (
    <aside
      aria-label="聚焦详情浮卡"
      className="pointer-events-auto absolute top-14 right-4 z-20 w-[336px] max-w-[calc(100vw-2rem)] shadow-sm"
    >
      <div className="chamfer-md chamfer-focus-strong">
        <div className="chamfer-md-inner flex flex-col gap-3 p-4">
          {focusedPlayer ? (
            <>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[10px] font-semibold tracking-[0.14em] text-ink-muted uppercase">
                      {formatRoleLabel(focusedPlayer.primaryRole)} · LINEAGE FOCUS
                    </span>
                    {activeTransfer?.isTopBid && (
                      <span
                        className="px-1.5 py-0.5 font-mono text-[10px] font-bold tracking-wider text-white uppercase"
                        style={{ backgroundColor: PEL_TOKENS.color.accentMarquee }}
                      >
                        标王
                      </span>
                    )}
                  </div>
                  <h2 className="mt-1 truncate text-lg font-extrabold tracking-tight text-ink">
                    {focusedPlayer.currentHandle}
                  </h2>
                  {(focusedPlayer.realNameZh || focusedPlayer.realNamePinyin) && (
                    <p className="truncate text-xs text-ink-muted">
                      {[focusedPlayer.realNameZh, focusedPlayer.realNamePinyin]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  )}
                </div>

                <button
                  type="button"
                  onClick={onClearFocus}
                  aria-label="关闭聚焦卡片"
                  className="shrink-0 cursor-pointer px-1.5 py-0.5 font-mono text-xs text-ink-muted hover:bg-surface-muted hover:text-ink"
                >
                  ESC ×
                </button>
              </div>

              {activeTransfer ? (
                <div className="flex flex-col gap-2 border-y border-border-subtle py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                      {fromClub ? (
                        <Link
                          href={`/teams/${fromClub.id}`}
                          className="flex items-center gap-1 hover:underline"
                        >
                          <TeamCrest
                            src={fromClub.logoUrl}
                            alt={fromClub.canonicalCode}
                            size={18}
                          />
                          <span className="italic">{fromClub.canonicalCode}</span>
                        </Link>
                      ) : (
                        <span className="text-ink-muted">自由人</span>
                      )}
                      <span className="font-mono text-ink-subtle">→</span>
                      {toClub ? (
                        <Link
                          href={`/teams/${toClub.id}`}
                          className="flex items-center gap-1 hover:underline"
                        >
                          <TeamCrest src={toClub.logoUrl} alt={toClub.canonicalCode} size={18} />
                          <span className="italic">{toClub.canonicalCode}</span>
                        </Link>
                      ) : (
                        <span className="text-ink-muted">离队/退役</span>
                      )}
                    </div>
                    <span className="font-mono text-[11px] font-medium text-ink-secondary tabular-nums">
                      {activeTransfer.transferDate}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <div className="font-mono text-[10px] text-ink-muted">转会费</div>
                      <div
                        className="font-mono text-xs font-bold tabular-nums"
                        style={{
                          color: activeTransfer.isTopBid
                            ? PEL_TOKENS.color.accentMarquee
                            : PEL_TOKENS.color.inkPrimary,
                        }}
                      >
                        {formatFeeCny(activeTransfer.feeCny)}
                      </div>
                    </div>
                    <div>
                      <div className="font-mono text-[10px] text-ink-muted">赛季 / 类型</div>
                      <div className="text-xs font-medium text-ink">
                        {formatSeasonLabel(activeTransfer.seasonCode)} ·{" "}
                        {formatTransferType(activeTransfer.transferType)}
                      </div>
                    </div>
                  </div>

                  {activeTransfer.sourceUrl && (
                    <a
                      href={activeTransfer.sourceUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="truncate font-mono text-[11px] text-accent-primary hover:underline"
                    >
                      信源链接 ↗
                    </a>
                  )}
                </div>
              ) : (
                <p className="border-y border-border-subtle py-2 text-xs text-ink-muted">
                  当前筛选条件下暂无该选手的可见转会边。
                </p>
              )}

              {playerTransfers.length > 1 && (
                <div className="flex flex-col gap-1">
                  <div className="font-mono text-[10px] tracking-wider text-ink-muted uppercase">
                    生涯轨迹（共 {playerTransfers.length} 条）
                  </div>
                  <div className="flex max-h-28 flex-col gap-1 overflow-y-auto pr-0.5">
                    {playerTransfers.map((tr) => {
                      const fClub = tr.fromFranchiseId
                        ? franchiseById.get(tr.fromFranchiseId)
                        : null;
                      const tClub = tr.toFranchiseId ? franchiseById.get(tr.toFranchiseId) : null;
                      const isCurrent = activeTransfer?.id === tr.id;
                      return (
                        <button
                          key={tr.id}
                          type="button"
                          onClick={() => onSelectTransfer(tr.id, focusedPlayer.id)}
                          className={`flex cursor-pointer items-center justify-between px-2 py-1 text-left text-[11px] transition-colors ${
                            isCurrent
                              ? "bg-ink text-surface"
                              : "bg-surface text-ink-secondary hover:bg-surface-muted"
                          }`}
                        >
                          <span className="truncate font-medium">
                            {fClub?.canonicalCode ?? "FA"} → {tClub?.canonicalCode ?? "FA"}
                          </span>
                          <span className="flex shrink-0 items-center gap-1.5 font-mono tabular-nums">
                            {tr.isTopBid && (
                              <span
                                className="inline-block h-1.5 w-1.5 rounded-full"
                                style={{ backgroundColor: PEL_TOKENS.color.accentMarquee }}
                              />
                            )}
                            <span>{tr.transferDate.slice(0, 7)}</span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="flex items-center gap-2 pt-0.5">
                <Link
                  href={`/players/${focusedPlayer.id}`}
                  className="flex-1 bg-ink px-3 py-1.5 text-center text-xs font-semibold text-surface transition-opacity hover:opacity-90"
                >
                  查看选手完整档案 →
                </Link>
                {(toClub ?? fromClub) && (
                  <Link
                    href={`/teams/${(toClub ?? fromClub)?.id}`}
                    className="border border-border-default bg-surface px-2.5 py-1.5 text-xs font-medium text-ink hover:border-border-strong"
                  >
                    {(toClub ?? fromClub)?.canonicalCode}
                  </Link>
                )}
              </div>
            </>
          ) : focusedFranchise ? (
            <>
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2.5">
                  <TeamCrest
                    src={focusedFranchise.logoUrl}
                    alt={focusedFranchise.canonicalNameZh}
                    size={32}
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-base font-extrabold italic tracking-tight text-ink">
                        {focusedFranchise.canonicalCode}
                      </span>
                      {focusedFranchise.homeCity && (
                        <span className="bg-surface-muted px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary">
                          {focusedFranchise.homeCity}
                        </span>
                      )}
                    </div>
                    <p className="truncate text-xs text-ink-muted">
                      {focusedFranchise.canonicalNameZh} · {focusedFranchise.canonicalNameEn}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={onClearFocus}
                  aria-label="关闭俱乐部聚焦"
                  className="shrink-0 cursor-pointer px-1.5 py-0.5 font-mono text-xs text-ink-muted hover:bg-surface-muted hover:text-ink"
                >
                  ESC ×
                </button>
              </div>

              <div className="grid grid-cols-3 gap-2 border-y border-border-subtle py-2.5 font-mono">
                <div>
                  <div className="text-[10px] text-ink-muted">转会边数</div>
                  <div className="text-sm font-bold text-ink tabular-nums">
                    {franchiseTransferCount}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-ink-muted">标王记录</div>
                  <div
                    className="text-sm font-bold tabular-nums"
                    style={{
                      color:
                        franchiseTopBidCount > 0
                          ? PEL_TOKENS.color.accentMarquee
                          : PEL_TOKENS.color.inkPrimary,
                    }}
                  >
                    {franchiseTopBidCount}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-ink-muted">PEL 冠军</div>
                  <div className="text-sm font-bold text-ink tabular-nums">
                    {franchiseChampionshipCount}
                  </div>
                </div>
              </div>

              <Link
                href={`/teams/${focusedFranchise.id}`}
                className="w-full bg-ink px-3 py-1.5 text-center text-xs font-semibold text-surface transition-opacity hover:opacity-90"
              >
                查看俱乐部档案与大名单 →
              </Link>
            </>
          ) : null}
        </div>
      </div>
    </aside>
  );
}
