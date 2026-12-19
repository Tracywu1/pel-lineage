"use client";

import {
  type EntitySearchFranchiseHit,
  type EntitySearchItem,
  type EntitySearchPlayerHit,
  EntitySearchResultSchema,
  PEL_TOKENS,
} from "@pel/shared";
import { Command } from "cmdk";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ClubName } from "@/components/club-name";
import { PlayerAvatar } from "@/components/player-avatar";
import { TeamCrest } from "@/components/team-crest";
import { formatRoleLabel } from "@/lib/format";

/**
 * Compact header search trigger + Cmd+K popover for `/players/[id]` and `/teams/[id]` archive pages,
 * allowing seamless jumping between player/club archives without returning to the main canvas.
 */
export function ArchiveSearchButton() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<EntitySearchItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((prev) => !prev);
      } else if (event.key === "Escape") {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (open) {
      window.requestAnimationFrame(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      });
    }
  }, [open]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onPointerDown = (event: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [open]);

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

  return (
    <div ref={panelRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="dialog"
        className="flex cursor-pointer items-center gap-2 border border-border-default bg-surface-elevated px-2.5 py-1.5 text-xs text-ink-secondary transition-colors hover:border-border-strong hover:text-ink"
      >
        <span>切换选手 / 俱乐部</span>
        <kbd className="border border-border-subtle bg-surface-muted px-1 py-0.25 font-mono text-[10px] font-semibold text-ink-secondary">
          ⌘K
        </kbd>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="档案快速检索"
          className="absolute top-full right-0 z-40 mt-2 w-[420px] max-w-[calc(100vw-2rem)] border border-border-strong bg-surface-elevated shadow-md"
        >
          <Command shouldFilter={false} className="flex flex-col">
            <div className="flex items-center gap-2 border-b border-border-subtle px-3 py-2">
              <span className="font-mono text-xs font-bold text-ink-muted">⌘K</span>
              <Command.Input
                ref={inputRef}
                value={query}
                onValueChange={setQuery}
                placeholder="搜选手 / 别名 / 俱乐部直达档案（如 青稚 / Qzz / Tianba）..."
                className="w-full bg-transparent text-xs text-ink outline-none placeholder:text-ink-subtle"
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
                <div className="px-2.5 py-3 font-mono text-xs text-ink-muted">正在检索档案...</div>
              )}

              {errorMsg && <div className="px-2.5 py-3 text-xs text-accent-danger">{errorMsg}</div>}

              {!loading && !errorMsg && items.length === 0 && (
                <Command.Empty className="px-3 py-5 text-center text-xs text-ink-muted">
                  未找到与 “{query}” 匹配的选手或俱乐部
                </Command.Empty>
              )}

              {playerHits.length > 0 && (
                <Command.Group
                  heading={query.trim().length === 0 ? "热门选手档案" : "选手 / 别名匹配"}
                  className="[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:font-mono [&_[cmdk-group-heading]]:text-[10px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-ink-muted [&_[cmdk-group-heading]]:uppercase"
                >
                  {playerHits.map((hit) => (
                    <Command.Item
                      key={`player-${hit.id}`}
                      value={`player-${hit.id}-${hit.label}`}
                      onSelect={() => {
                        setOpen(false);
                        router.push(`/players/${hit.id}`);
                      }}
                      className="flex cursor-pointer items-center justify-between gap-2 px-2.5 py-1.5 text-xs text-ink data-[selected=true]:bg-surface-muted"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <PlayerAvatar
                          src={hit.avatarUrl}
                          handle={hit.label}
                          ringColor={
                            hit.currentFranchise?.brandColor ?? PEL_TOKENS.color.inkSecondary
                          }
                          size={20}
                        />
                        <span className="truncate font-semibold text-ink">{hit.label}</span>
                        {hit.subtitle && (
                          <span className="truncate text-[11px] text-ink-muted">
                            {hit.subtitle}
                          </span>
                        )}
                        {hit.matchedAlias && (
                          <span className="shrink-0 bg-surface-muted px-1 py-0.5 font-mono text-[10px] text-ink-secondary">
                            {hit.matchedAlias}
                          </span>
                        )}
                      </div>
                      <span className="shrink-0 font-mono text-[10px] text-ink-muted">
                        {hit.currentFranchise?.canonicalCode ?? formatRoleLabel(hit.primaryRole)}
                      </span>
                    </Command.Item>
                  ))}
                </Command.Group>
              )}

              {franchiseHits.length > 0 && (
                <Command.Group
                  heading={query.trim().length === 0 ? "PEL 俱乐部档案" : "俱乐部匹配"}
                  className="[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:font-mono [&_[cmdk-group-heading]]:text-[10px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-ink-muted [&_[cmdk-group-heading]]:uppercase"
                >
                  {franchiseHits.map((hit) => (
                    <Command.Item
                      key={`franchise-${hit.id}`}
                      value={`franchise-${hit.id}-${hit.canonicalCode}`}
                      onSelect={() => {
                        setOpen(false);
                        router.push(`/teams/${hit.id}`);
                      }}
                      className="flex cursor-pointer items-center justify-between gap-2 px-2.5 py-1.5 text-xs text-ink data-[selected=true]:bg-surface-muted"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <TeamCrest src={hit.logoUrl} alt={hit.label} size={18} />
                        <ClubName
                          nameZh={hit.label}
                          code={hit.canonicalCode}
                          className="truncate pr-1 font-extrabold italic text-ink"
                        />
                      </div>
                      <span className="shrink-0 font-mono text-[10px] text-ink-muted">
                        俱乐部档案
                      </span>
                    </Command.Item>
                  ))}
                </Command.Group>
              )}
            </Command.List>

            <div className="flex items-center justify-between border-t border-border-subtle bg-surface px-3 py-1.5 font-mono text-[10px] text-ink-muted">
              <span>↑↓ 选择 · Enter 跳转档案 · ESC 关闭</span>
              <span>中文名 / ID / 别名</span>
            </div>
          </Command>
        </div>
      )}
    </div>
  );
}
