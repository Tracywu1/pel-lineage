"use client";

import {
  type EntitySearchFranchiseHit,
  type EntitySearchItem,
  type EntitySearchPlayerHit,
  EntitySearchResultSchema,
  PEL_TOKENS,
} from "@pel/shared";
import { Command } from "cmdk";
import { useEffect, useRef, useState } from "react";
import { ClubName } from "@/components/club-name";
import { PlayerAvatar } from "@/components/player-avatar";
import { TeamCrest } from "@/components/team-crest";
import { formatRoleLabel } from "@/lib/format";

interface EntityCommandBarProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelectPlayer: (playerId: string) => void;
  onSelectFranchise: (franchiseId: string) => void;
}

/**
 * Bottom centered light-mode Cmd+K entity search bar & on-demand floating popover.
 * Queries /api/backend/api/entities/search in real time to jump and highlight on Canvas2D.
 */
export function EntityCommandBar({
  open,
  onOpenChange,
  onSelectPlayer,
  onSelectFranchise,
}: EntityCommandBarProps) {
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<EntitySearchItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Global Cmd+K / Ctrl+K shortcut and Escape close
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        onOpenChange(!open);
      } else if (event.key === "Escape" && open) {
        onOpenChange(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onOpenChange]);

  // Focus & select existing text when opened so typing immediately starts a fresh search
  useEffect(() => {
    if (open) {
      window.requestAnimationFrame(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      });
    }
  }, [open]);

  // Click outside to close popover
  useEffect(() => {
    if (!open) {
      return;
    }
    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        onOpenChange(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [open, onOpenChange]);

  // Debounced live search against Hono API via Next.js rewrite
  useEffect(() => {
    if (!open) {
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setErrorMsg(null);
      try {
        const params = new URLSearchParams({ q: query.trim(), limit: "12" });
        const response = await fetch(`/api/backend/api/entities/search?${params.toString()}`, {
          signal: controller.signal,
        });
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        const raw: unknown = await response.json();
        const parsed = EntitySearchResultSchema.parse(raw);
        setItems(parsed.items);
      } catch (err) {
        if ((err as { name?: string }).name === "AbortError") {
          return;
        }
        setErrorMsg("实体检索服务暂不可用");
      } finally {
        setLoading(false);
      }
    }, 150);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [open, query]);

  const playerHits: EntitySearchPlayerHit[] = [];
  const franchiseHits: EntitySearchFranchiseHit[] = [];
  for (const item of items) {
    if (item.kind === "player") {
      playerHits.push(item);
    } else {
      franchiseHits.push(item);
    }
  }

  const handleChoosePlayer = (hit: EntitySearchPlayerHit) => {
    onSelectPlayer(hit.id);
    onOpenChange(false);
  };

  const handleChooseFranchise = (hit: EntitySearchFranchiseHit) => {
    onSelectFranchise(hit.id);
    onOpenChange(false);
  };

  return (
    <div
      ref={containerRef}
      className="pointer-events-auto absolute bottom-4 left-1/2 z-30 w-[520px] max-w-[calc(100vw-2rem)] -translate-x-1/2"
    >
      {open && (
        <div className="mb-2 overflow-hidden border border-border-strong bg-surface-elevated shadow-md">
          <Command shouldFilter={false} className="flex flex-col">
            <div className="flex items-center gap-2 border-b border-border-subtle px-3 py-2.5">
              <span className="font-mono text-xs font-bold text-ink-muted">⌘K</span>
              <Command.Input
                ref={inputRef}
                value={query}
                onValueChange={setQuery}
                placeholder="搜索 PEL 选手 / 中文别名 / 俱乐部（如 青稚、Qzz、Tianba、天霸）..."
                className="w-full bg-transparent text-sm text-ink outline-none placeholder:text-ink-subtle"
              />
              {query.length > 0 && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  className="cursor-pointer font-mono text-[11px] text-ink-muted hover:text-ink"
                >
                  清空
                </button>
              )}
            </div>

            <Command.List className="max-h-72 overflow-y-auto p-1.5">
              {loading && (
                <div className="px-3 py-3 font-mono text-xs text-ink-muted">
                  正在检索图谱实体...
                </div>
              )}

              {errorMsg && <div className="px-3 py-3 text-xs text-accent-danger">{errorMsg}</div>}

              {!loading && !errorMsg && items.length === 0 && (
                <Command.Empty className="px-3 py-5 text-center text-xs text-ink-muted">
                  未找到与 “{query}” 匹配的选手、别名或俱乐部
                </Command.Empty>
              )}

              {playerHits.length > 0 && (
                <Command.Group
                  heading={query.trim().length === 0 ? "热门选手推荐" : "选手 / 别名匹配"}
                  className="[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:font-mono [&_[cmdk-group-heading]]:text-[10px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-ink-muted [&_[cmdk-group-heading]]:uppercase"
                >
                  {playerHits.map((hit) => (
                    <Command.Item
                      key={`player-${hit.id}`}
                      value={`player-${hit.id}-${hit.label}`}
                      onSelect={() => handleChoosePlayer(hit)}
                      className="flex cursor-pointer items-center justify-between gap-2 px-2.5 py-2 text-xs text-ink data-[selected=true]:bg-surface-muted"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <PlayerAvatar
                          src={hit.avatarUrl}
                          handle={hit.label}
                          ringColor={
                            hit.currentFranchise?.brandColor ?? PEL_TOKENS.color.inkSecondary
                          }
                          size={22}
                        />
                        <span className="truncate font-semibold text-ink">{hit.label}</span>
                        {hit.subtitle && (
                          <span className="truncate text-[11px] text-ink-muted">
                            {hit.subtitle}
                          </span>
                        )}
                        {hit.matchedAlias && (
                          <span className="shrink-0 bg-surface-muted px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary">
                            别名: {hit.matchedAlias}
                          </span>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {hit.hasTopBid && (
                          <span
                            className="px-1 py-0.5 font-mono text-[9px] font-bold text-white"
                            style={{ backgroundColor: PEL_TOKENS.color.accentMarquee }}
                          >
                            标王
                          </span>
                        )}
                        <span className="font-mono text-[10px] text-ink-muted">
                          {hit.currentFranchise?.canonicalCode ?? formatRoleLabel(hit.primaryRole)}
                        </span>
                      </div>
                    </Command.Item>
                  ))}
                </Command.Group>
              )}

              {franchiseHits.length > 0 && (
                <Command.Group
                  heading={query.trim().length === 0 ? "PEL 俱乐部" : "俱乐部匹配"}
                  className="[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:font-mono [&_[cmdk-group-heading]]:text-[10px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-ink-muted [&_[cmdk-group-heading]]:uppercase"
                >
                  {franchiseHits.map((hit) => (
                    <Command.Item
                      key={`franchise-${hit.id}`}
                      value={`franchise-${hit.id}-${hit.canonicalCode}`}
                      onSelect={() => handleChooseFranchise(hit)}
                      className="flex cursor-pointer items-center justify-between gap-2 px-2.5 py-2 text-xs text-ink data-[selected=true]:bg-surface-muted"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <TeamCrest src={hit.logoUrl} alt={hit.label} size={20} />
                        <ClubName
                          nameZh={hit.label}
                          code={hit.canonicalCode}
                          className="truncate pr-1 font-extrabold italic text-ink"
                        />
                      </div>
                      <span className="shrink-0 font-mono text-[10px] text-ink-muted">
                        PEL 俱乐部
                      </span>
                    </Command.Item>
                  ))}
                </Command.Group>
              )}
            </Command.List>

            <div className="flex items-center justify-between border-t border-border-subtle bg-surface px-3 py-1.5 font-mono text-[10px] text-ink-muted">
              <span>↑↓ 选择 · Enter 定位聚焦 · ESC 关闭</span>
              <span>支持中文名 · 英文 ID · 历史别名</span>
            </div>
          </Command>
        </div>
      )}

      {/* Minimal persistent bottom Cmd+K bar */}
      <button
        type="button"
        onClick={() => onOpenChange(!open)}
        aria-expanded={open}
        className="flex w-full cursor-pointer items-center justify-between border border-border-default bg-surface-elevated/95 px-4 py-2.5 text-left shadow-xs backdrop-blur-xs transition-colors hover:border-border-strong"
      >
        <span className="flex items-center gap-2.5 text-xs text-ink-muted">
          <span className="inline-block h-2 w-2 bg-ink" />
          <span>快速检索选手、别名或俱乐部定位聚焦（如 青稚 / Qzz / Tianba）...</span>
        </span>
        <kbd className="border border-border-subtle bg-surface-muted px-1.5 py-0.5 font-mono text-[11px] font-semibold text-ink-secondary">
          ⌘K
        </kbd>
      </button>
    </div>
  );
}
