"use client";

import {
  type CameraState,
  computeMinimapMetrics,
  computeMinimapViewportRect,
  minimapPointToCameraState,
  worldToMinimap,
} from "@pel/graph-engine";
import { PEL_TOKENS } from "@pel/shared";
import { useCallback, useEffect, useMemo, useRef } from "react";
import type { TimelineLayoutResult } from "@/adapters/_legacy-bridge";

interface ArenaMinimapProps {
  layout: TimelineLayoutResult;
  camera: CameraState;
  viewportWidth: number;
  viewportHeight: number;
  hasActiveFocus: boolean;
  focusedPlayerId: string | null;
  relatedFranchiseIds: ReadonlySet<string>;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onNavigateCamera: (nextCamera: CameraState, animated: boolean) => void;
}

const MINIMAP_WIDTH = 216;
const MINIMAP_HEIGHT = 104;
const MINIMAP_PADDING = 7;

/**
 * Collapsible V2 Light Cool-Gray Arena Minimap.
 * Uses pure `@pel/graph-engine` projection helpers and strictly avoids 45° chamfers / dark themes.
 */
export function ArenaMinimap({
  layout,
  camera,
  viewportWidth,
  viewportHeight,
  hasActiveFocus,
  focusedPlayerId,
  relatedFranchiseIds,
  collapsed,
  onToggleCollapse,
  onNavigateCamera,
}: ArenaMinimapProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const draggingRef = useRef(false);

  const metrics = useMemo(
    () =>
      computeMinimapMetrics(layout.bounds, {
        width: MINIMAP_WIDTH,
        height: MINIMAP_HEIGHT,
        padding: MINIMAP_PADDING,
      }),
    [layout.bounds],
  );

  // Paint minimap lanes, transfer arcs, and active viewport frame
  useEffect(() => {
    if (collapsed) {
      return;
    }
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(MINIMAP_WIDTH * dpr);
    const targetH = Math.round(MINIMAP_HEIGHT * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // 1. Light cool-gray surface
    ctx.fillStyle = PEL_TOKENS.color.canvasBg;
    ctx.fillRect(0, 0, MINIMAP_WIDTH, MINIMAP_HEIGHT);

    const leftX = worldToMinimap({ x: layout.bounds.minX, y: 0 }, metrics).x;
    const rightX = worldToMinimap({ x: layout.bounds.maxX, y: 0 }, metrics).x;

    // 2. 20 club swimlane preview lines
    ctx.lineWidth = 1;
    for (let i = 0; i < layout.lanes.length; i += 1) {
      const lane = layout.lanes[i];
      if (!lane) {
        continue;
      }
      const pt = worldToMinimap({ x: layout.bounds.minX, y: lane.centerY }, metrics);
      const y = Math.round(pt.y) + 0.5;
      const isRelated = hasActiveFocus && relatedFranchiseIds.has(lane.franchiseId);
      ctx.beginPath();
      ctx.strokeStyle = isRelated
        ? PEL_TOKENS.color.inkSecondary
        : hasActiveFocus
          ? PEL_TOKENS.color.edgeMuted
          : PEL_TOKENS.color.canvasGrid;
      ctx.moveTo(leftX, y);
      ctx.lineTo(rightX, y);
      ctx.stroke();
    }

    // 3. Lightweight transfer edges (normal -> marquee -> focused)
    ctx.lineWidth = 0.75;
    ctx.strokeStyle = hasActiveFocus ? PEL_TOKENS.color.edgeMuted : PEL_TOKENS.color.edgeDefault;
    ctx.beginPath();
    for (let i = 0; i < layout.edges.length; i += 1) {
      const edge = layout.edges[i];
      if (!edge || edge.transfer.isTopBid || edge.transfer.playerId === focusedPlayerId) {
        continue;
      }
      const p0 = worldToMinimap({ x: edge.curve.x0, y: edge.curve.y0 }, metrics);
      const p1 = worldToMinimap({ x: edge.curve.x1, y: edge.curve.y1 }, metrics);
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
    }
    ctx.stroke();

    // Marquee red lines
    ctx.lineWidth = 1.15;
    ctx.strokeStyle = PEL_TOKENS.color.accentMarquee;
    ctx.beginPath();
    for (let i = 0; i < layout.edges.length; i += 1) {
      const edge = layout.edges[i];
      if (!edge?.transfer.isTopBid) {
        continue;
      }
      const p0 = worldToMinimap({ x: edge.curve.x0, y: edge.curve.y0 }, metrics);
      const p1 = worldToMinimap({ x: edge.curve.x1, y: edge.curve.y1 }, metrics);
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
    }
    ctx.stroke();

    // Focused player trajectory
    if (focusedPlayerId) {
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = PEL_TOKENS.color.inkPrimary;
      ctx.beginPath();
      for (let i = 0; i < layout.edges.length; i += 1) {
        const edge = layout.edges[i];
        if (!edge || edge.transfer.playerId !== focusedPlayerId) {
          continue;
        }
        const p0 = worldToMinimap({ x: edge.curve.x0, y: edge.curve.y0 }, metrics);
        const p1 = worldToMinimap({ x: edge.curve.x1, y: edge.curve.y1 }, metrics);
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
      }
      ctx.stroke();
    }

    // 4. Viewport indicator box (ink-black border + subtle orange-red corner ticks)
    const vpRect = computeMinimapViewportRect(camera, viewportWidth, viewportHeight, metrics, {
      left: PEL_TOKENS.geometry.laneHeaderWidth,
      top: PEL_TOKENS.geometry.rulerHeight,
    });
    ctx.fillStyle = "rgba(13, 15, 18, 0.07)";
    ctx.fillRect(vpRect.x, vpRect.y, vpRect.width, vpRect.height);

    ctx.strokeStyle = PEL_TOKENS.color.inkPrimary;
    ctx.lineWidth = 1.25;
    ctx.strokeRect(
      Math.round(vpRect.x) + 0.5,
      Math.round(vpRect.y) + 0.5,
      Math.max(4, Math.round(vpRect.width)),
      Math.max(4, Math.round(vpRect.height)),
    );

    // Subtle marquee accent indicator on top-left corner of viewport frame
    ctx.fillStyle = PEL_TOKENS.color.accentMarquee;
    ctx.fillRect(Math.round(vpRect.x), Math.round(vpRect.y), 4, 2);

    ctx.restore();
  }, [
    collapsed,
    layout,
    camera,
    viewportWidth,
    viewportHeight,
    metrics,
    hasActiveFocus,
    focusedPlayerId,
    relatedFranchiseIds,
  ]);

  const navigateFromClientEvent = useCallback(
    (clientX: number, clientY: number, animated: boolean) => {
      const canvas = canvasRef.current;
      if (!canvas) {
        return;
      }
      const rect = canvas.getBoundingClientRect();
      const mx = clientX - rect.left;
      const my = clientY - rect.top;
      const nextCam = minimapPointToCameraState(
        { x: mx, y: my },
        camera,
        viewportWidth,
        viewportHeight,
        metrics,
        {
          left: PEL_TOKENS.geometry.laneHeaderWidth,
          top: PEL_TOKENS.geometry.rulerHeight,
        },
      );
      onNavigateCamera(nextCam, animated);
    },
    [camera, viewportWidth, viewportHeight, metrics, onNavigateCamera],
  );

  const handlePointerDown = useCallback(
    (event: React.PointerEvent<HTMLCanvasElement>) => {
      if (event.button !== 0) {
        return;
      }
      draggingRef.current = true;
      event.currentTarget.setPointerCapture(event.pointerId);
      navigateFromClientEvent(event.clientX, event.clientY, true);
    },
    [navigateFromClientEvent],
  );

  const handlePointerMove = useCallback(
    (event: React.PointerEvent<HTMLCanvasElement>) => {
      if (!draggingRef.current) {
        return;
      }
      navigateFromClientEvent(event.clientX, event.clientY, false);
    },
    [navigateFromClientEvent],
  );

  const handlePointerUp = useCallback((event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!draggingRef.current) {
      return;
    }
    draggingRef.current = false;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }, []);

  if (collapsed) {
    return (
      <button
        type="button"
        onClick={onToggleCollapse}
        aria-label="展开全景小地图"
        className="cursor-pointer border border-border-default bg-surface-elevated/95 px-2.5 py-1 font-mono text-[11px] font-medium text-ink-secondary shadow-xs transition-colors hover:border-border-strong hover:text-ink"
      >
        MAP +
      </button>
    );
  }

  return (
    <section
      aria-label="全图导航小地图"
      className="border border-border-default bg-surface-elevated/95 shadow-xs backdrop-blur-xs"
      style={{ width: MINIMAP_WIDTH + 2 }}
    >
      <div className="flex items-center justify-between border-b border-border-subtle px-2 py-1">
        <span className="font-mono text-[10px] font-semibold tracking-wider text-ink-muted uppercase">
          MINIMAP · {layout.lanes.length}L
        </span>
        <button
          type="button"
          onClick={onToggleCollapse}
          aria-label="收起全景小地图"
          className="cursor-pointer px-1 font-mono text-[10px] text-ink-muted hover:bg-surface-muted hover:text-ink"
        >
          −
        </button>
      </div>
      <canvas
        ref={canvasRef}
        width={MINIMAP_WIDTH}
        height={MINIMAP_HEIGHT}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className="block cursor-crosshair touch-none"
        style={{ width: MINIMAP_WIDTH, height: MINIMAP_HEIGHT }}
      />
    </section>
  );
}
