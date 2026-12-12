import { PEL_TOKENS } from "@pel/shared";
import { Camera2D, type CameraState, type WorldBounds } from "./camera.js";
import {
  hitTestLayoutEdge,
  LANE_HEADER_WIDTH,
  RULER_HEIGHT,
  type TimelineLayoutResult,
  type TimelineTransferEdgeLayout,
} from "./layout.js";

export interface FrameMetrics {
  frameMs: number;
  edgeCount: number;
  timestamp: number;
}

export interface TimelineHighlightState {
  focusedPlayerId: string | null;
  focusedFranchiseId: string | null;
  selectedTransferId: number | null;
  hoveredTransferId: number | null;
}

export interface TimelineRendererOptions {
  canvas: HTMLCanvasElement;
  onCameraChange?: (state: CameraState) => void;
  onSelectTransfer?: (edge: TimelineTransferEdgeLayout) => void;
  onHoverTransfer?: (edge: TimelineTransferEdgeLayout | null) => void;
  onSelectBackground?: () => void;
  onFrameMetrics?: (metrics: FrameMetrics) => void;
}

const DRAG_CLICK_THRESHOLD_PX = 5;
const BASE_HIT_RADIUS_PX = 9;

/**
 * Baseline Canvas2D renderer for the PEL Transfer Lineage Timeline.
 * Strictly consumes PEL_TOKENS, scales cleanly on Retina (devicePixelRatio),
 * and exposes renderFrame() timing metrics for Ticket #04 benchmarking.
 */
export class TimelineCanvasRenderer {
  public readonly camera: Camera2D;

  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly onCameraChange?: (state: CameraState) => void;
  private readonly onSelectTransfer?: (edge: TimelineTransferEdgeLayout) => void;
  private readonly onHoverTransfer?: (edge: TimelineTransferEdgeLayout | null) => void;
  private readonly onSelectBackground?: () => void;
  private readonly onFrameMetrics?: (metrics: FrameMetrics) => void;

  private layout: TimelineLayoutResult | null = null;
  private highlight: TimelineHighlightState = {
    focusedPlayerId: null,
    focusedFranchiseId: null,
    selectedTransferId: null,
    hoveredTransferId: null,
  };

  private viewportWidth = 1;
  private viewportHeight = 1;
  private dpr = 1;
  private rafId: number | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private lastMetrics: FrameMetrics = { frameMs: 0, edgeCount: 0, timestamp: 0 };

  // Pointer drag state
  private isPointerDown = false;
  private activePointerId: number | null = null;
  private pointerStartX = 0;
  private pointerStartY = 0;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private didDrag = false;

  constructor(options: TimelineRendererOptions) {
    const ctx = options.canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Failed to acquire 2D rendering context for TimelineCanvasRenderer");
    }

    this.canvas = options.canvas;
    this.ctx = ctx;
    this.onCameraChange = options.onCameraChange;
    this.onSelectTransfer = options.onSelectTransfer;
    this.onHoverTransfer = options.onHoverTransfer;
    this.onSelectBackground = options.onSelectBackground;
    this.onFrameMetrics = options.onFrameMetrics;
    this.camera = new Camera2D({ minZoom: 0.35, maxZoom: 3.5 });

    this.syncCanvasSize();
    this.bindEvents();
  }

  public getLastFrameMetrics(): FrameMetrics {
    return this.lastMetrics;
  }

  public setLayout(layout: TimelineLayoutResult, autoFit = false): void {
    this.layout = layout;
    if (autoFit) {
      this.fitAll();
    } else {
      this.requestRender();
    }
  }

  public setHighlight(next: Partial<TimelineHighlightState>): void {
    const prev = this.highlight;
    this.highlight = {
      focusedPlayerId:
        next.focusedPlayerId !== undefined ? next.focusedPlayerId : prev.focusedPlayerId,
      focusedFranchiseId:
        next.focusedFranchiseId !== undefined ? next.focusedFranchiseId : prev.focusedFranchiseId,
      selectedTransferId:
        next.selectedTransferId !== undefined ? next.selectedTransferId : prev.selectedTransferId,
      hoveredTransferId:
        next.hoveredTransferId !== undefined ? next.hoveredTransferId : prev.hoveredTransferId,
    };
    this.requestRender();
  }

  public fitAll(): CameraState {
    if (this.layout) {
      this.camera.fitBounds(this.layout.bounds, this.viewportWidth, this.viewportHeight, {
        left: LANE_HEADER_WIDTH + 20,
        right: 40,
        top: RULER_HEIGHT + 28,
        bottom: 76,
      });
      this.emitCameraChange();
      this.requestRender();
    }
    return this.camera.getState();
  }

  public focusBounds(bounds: WorldBounds): CameraState {
    this.camera.fitBounds(bounds, this.viewportWidth, this.viewportHeight, {
      left: LANE_HEADER_WIDTH + 48,
      right: 96,
      top: RULER_HEIGHT + 64,
      bottom: 96,
    });
    this.emitCameraChange();
    this.requestRender();
    return this.camera.getState();
  }

  public focusPlayer(playerId: string): boolean {
    if (!this.layout) {
      return false;
    }
    const playerEdges = this.layout.edges.filter((edge) => edge.transfer.playerId === playerId);
    if (playerEdges.length === 0) {
      return false;
    }
    const bounds = this.computeEdgesBounds(playerEdges);
    this.focusBounds(bounds);
    return true;
  }

  public focusFranchise(franchiseId: string): boolean {
    if (!this.layout) {
      return false;
    }
    const lane = this.layout.laneById.get(franchiseId);
    if (!lane) {
      return false;
    }
    const bounds: WorldBounds = {
      minX: this.layout.bounds.minX,
      maxX: this.layout.bounds.maxX,
      minY: Math.max(0, lane.centerY - 140),
      maxY: lane.centerY + 140,
    };
    this.focusBounds(bounds);
    return true;
  }

  public zoomBy(factor: number): CameraState {
    const centerX = LANE_HEADER_WIDTH + Math.max(1, this.viewportWidth - LANE_HEADER_WIDTH) / 2;
    const centerY = RULER_HEIGHT + Math.max(1, this.viewportHeight - RULER_HEIGHT) / 2;
    this.camera.zoomAt(centerX, centerY, factor);
    this.emitCameraChange();
    this.requestRender();
    return this.camera.getState();
  }

  public requestRender(): void {
    if (this.rafId !== null) {
      return;
    }
    this.rafId = window.requestAnimationFrame(() => {
      this.rafId = null;
      this.renderFrame();
    });
  }

  /**
   * Synchronous single-frame render with high-resolution performance timing hook
   * for baseline vs optimized benchmark comparisons in Ticket #04.
   */
  public renderFrame(): FrameMetrics {
    const start = performance.now();
    const ctx = this.ctx;
    const width = this.viewportWidth;
    const height = this.viewportHeight;
    const cam = this.camera.getState();

    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    // 1. Light cool-gray arena canvas background (#F2F3F5)
    ctx.fillStyle = PEL_TOKENS.color.canvasBg;
    ctx.fillRect(0, 0, width, height);

    const layout = this.layout;
    if (layout) {
      // Clip main graph viewport below top ruler
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, RULER_HEIGHT, width, Math.max(0, height - RULER_HEIGHT));
      ctx.clip();

      this.drawHorizontalSwimlaneBaselines(ctx, layout, width, cam);
      this.drawVerticalSeasonGridLines(ctx, layout, height, cam);
      this.drawTransferEdges(ctx, layout, cam);

      ctx.restore();

      // Draw sticky top season ruler in screen coordinates synced with camera.x & zoom
      this.drawTopSeasonRuler(ctx, layout, width, cam);
    }

    ctx.restore();

    const elapsed = performance.now() - start;
    this.lastMetrics = {
      frameMs: elapsed,
      edgeCount: layout?.edges.length ?? 0,
      timestamp: performance.now(),
    };
    this.onFrameMetrics?.(this.lastMetrics);
    return this.lastMetrics;
  }

  public destroy(): void {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
    this.unbindEvents();
  }

  private computeEdgesBounds(edges: readonly TimelineTransferEdgeLayout[]): WorldBounds {
    let minX = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;

    for (const edge of edges) {
      const c = edge.curve;
      minX = Math.min(minX, c.x0, c.x1);
      maxX = Math.max(maxX, c.x0, c.x1);
      minY = Math.min(minY, c.y0, c.y1);
      maxY = Math.max(maxY, c.y0, c.y1);
    }

    const padX = Math.max(120, (maxX - minX) * 0.15);
    const padY = Math.max(96, (maxY - minY) * 0.15);
    return {
      minX: minX - padX,
      maxX: maxX + padX,
      minY: Math.max(0, minY - padY),
      maxY: maxY + padY,
    };
  }

  private drawHorizontalSwimlaneBaselines(
    ctx: CanvasRenderingContext2D,
    layout: TimelineLayoutResult,
    width: number,
    cam: CameraState,
  ): void {
    const hasFocus =
      this.highlight.focusedPlayerId !== null ||
      this.highlight.focusedFranchiseId !== null ||
      this.highlight.selectedTransferId !== null;

    ctx.lineWidth = 1;
    for (const lane of layout.lanes) {
      const screenY = lane.centerY * cam.zoom + cam.y;
      const isFocusedFranchise = this.highlight.focusedFranchiseId === lane.franchiseId;

      ctx.beginPath();
      ctx.strokeStyle = isFocusedFranchise
        ? PEL_TOKENS.color.borderDefault
        : hasFocus
          ? PEL_TOKENS.color.edgeMuted
          : PEL_TOKENS.color.canvasGrid;
      const alignedY = Math.round(screenY) + 0.5;
      ctx.moveTo(LANE_HEADER_WIDTH, alignedY);
      ctx.lineTo(width, alignedY);
      ctx.stroke();
    }
  }

  private drawVerticalSeasonGridLines(
    ctx: CanvasRenderingContext2D,
    layout: TimelineLayoutResult,
    height: number,
    cam: CameraState,
  ): void {
    ctx.save();
    ctx.strokeStyle = PEL_TOKENS.color.canvasGrid;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);

    for (const season of layout.seasons) {
      const screenX = Math.round(season.x * cam.zoom + cam.x) + 0.5;
      if (screenX < LANE_HEADER_WIDTH - 4 || screenX > this.viewportWidth + 4) {
        continue;
      }
      ctx.beginPath();
      ctx.moveTo(screenX, RULER_HEIGHT);
      ctx.lineTo(screenX, height);
      ctx.stroke();
    }

    ctx.restore();
  }

  private isEdgeFocused(edge: TimelineTransferEdgeLayout): boolean {
    const { focusedPlayerId, focusedFranchiseId, selectedTransferId } = this.highlight;
    if (selectedTransferId !== null && edge.transfer.id === selectedTransferId) {
      return true;
    }
    if (focusedPlayerId !== null && edge.transfer.playerId === focusedPlayerId) {
      return true;
    }
    if (
      focusedFranchiseId !== null &&
      (edge.fromFranchiseId === focusedFranchiseId || edge.toFranchiseId === focusedFranchiseId)
    ) {
      return true;
    }
    return false;
  }

  private drawTransferEdges(
    ctx: CanvasRenderingContext2D,
    layout: TimelineLayoutResult,
    cam: CameraState,
  ): void {
    const hasFocus =
      this.highlight.focusedPlayerId !== null ||
      this.highlight.focusedFranchiseId !== null ||
      this.highlight.selectedTransferId !== null;

    const backgroundEdges: TimelineTransferEdgeLayout[] = [];
    const marqueeEdges: TimelineTransferEdgeLayout[] = [];
    const activeEdges: TimelineTransferEdgeLayout[] = [];

    for (const edge of layout.edges) {
      const focused = this.isEdgeFocused(edge);
      const hovered = this.highlight.hoveredTransferId === edge.transfer.id;
      if (focused || hovered) {
        activeEdges.push(edge);
      } else if (edge.transfer.isTopBid && !hasFocus) {
        marqueeEdges.push(edge);
      } else {
        backgroundEdges.push(edge);
      }
    }

    ctx.save();
    ctx.translate(cam.x, cam.y);
    ctx.scale(cam.zoom, cam.zoom);
    ctx.lineCap = "round";

    const invZoom = 1 / Math.max(0.5, cam.zoom);

    // Pass 1: Background / muted edges
    for (const edge of backgroundEdges) {
      const strokeColor = hasFocus ? PEL_TOKENS.color.edgeMuted : PEL_TOKENS.color.edgeDefault;
      const lineWidth =
        (edge.isSingleEnded
          ? PEL_TOKENS.geometry.edgeWidthDefault * 0.85
          : PEL_TOKENS.geometry.edgeWidthDefault) * invZoom;
      this.strokeBezierEdge(ctx, edge, strokeColor, lineWidth, !hasFocus, invZoom, false);
    }

    // Pass 2: Unfocused top-bid marquee edges (when no entity is focused)
    for (const edge of marqueeEdges) {
      const lineWidth = PEL_TOKENS.geometry.edgeWidthTopBid * invZoom;
      this.strokeBezierEdge(
        ctx,
        edge,
        PEL_TOKENS.color.accentMarquee,
        lineWidth,
        true,
        invZoom,
        true,
      );
    }

    // Pass 3: Career continuity rails for focused player (connecting consecutive clubs)
    if (this.highlight.focusedPlayerId) {
      this.drawFocusedPlayerStintLinks(ctx, activeEdges, invZoom);
    }

    // Pass 4: Active / focused / hovered edges on top
    for (const edge of activeEdges) {
      const isSelected = this.highlight.selectedTransferId === edge.transfer.id;
      const isHovered = this.highlight.hoveredTransferId === edge.transfer.id;
      const color = edge.transfer.isTopBid
        ? PEL_TOKENS.color.accentMarquee
        : PEL_TOKENS.color.edgeActive;
      const baseWidth = isSelected
        ? PEL_TOKENS.geometry.edgeWidthActive + 0.75
        : isHovered
          ? PEL_TOKENS.geometry.edgeWidthActive
          : edge.transfer.isTopBid
            ? PEL_TOKENS.geometry.edgeWidthActive + 0.25
            : PEL_TOKENS.geometry.edgeWidthActive;
      this.strokeBezierEdge(ctx, edge, color, baseWidth * invZoom, true, invZoom, true);
    }

    ctx.restore();
  }

  private drawFocusedPlayerStintLinks(
    ctx: CanvasRenderingContext2D,
    activeEdges: readonly TimelineTransferEdgeLayout[],
    invZoom: number,
  ): void {
    const playerEdges = activeEdges
      .filter((e) => e.transfer.playerId === this.highlight.focusedPlayerId)
      .sort((a, b) => {
        const cmp = a.transfer.transferDate.localeCompare(b.transfer.transferDate);
        return cmp !== 0 ? cmp : a.transfer.id - b.transfer.id;
      });

    if (playerEdges.length < 2) {
      return;
    }

    ctx.save();
    ctx.strokeStyle = PEL_TOKENS.color.inkSecondary;
    ctx.lineWidth = 1.5 * invZoom;
    ctx.setLineDash([5 * invZoom, 4 * invZoom]);

    for (let i = 0; i < playerEdges.length - 1; i += 1) {
      const curr = playerEdges[i];
      const next = playerEdges[i + 1];
      if (!curr || !next) {
        continue;
      }
      if (curr.toFranchiseId && curr.toFranchiseId === next.fromFranchiseId) {
        ctx.beginPath();
        ctx.moveTo(curr.curve.x1, curr.curve.y1);
        ctx.lineTo(next.curve.x0, next.curve.y0);
        ctx.stroke();
      }
    }

    ctx.restore();
  }

  private strokeBezierEdge(
    ctx: CanvasRenderingContext2D,
    edge: TimelineTransferEdgeLayout,
    color: string,
    lineWidth: number,
    drawDots: boolean,
    invZoom: number,
    emphasized: boolean,
  ): void {
    const { x0, y0, cx1, cy1, cx2, cy2, x1, y1 } = edge.curve;

    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.bezierCurveTo(cx1, cy1, cx2, cy2, x1, y1);
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.stroke();

    if (!drawDots) {
      return;
    }

    const radius =
      (emphasized
        ? PEL_TOKENS.geometry.nodeRadiusActive * 0.72
        : PEL_TOKENS.geometry.nodeRadius * 0.6) * invZoom;

    // Start anchor (hollow ring on departure, solid on arrival)
    if (edge.fromFranchiseId !== null) {
      ctx.beginPath();
      ctx.arc(x0, y0, radius, 0, Math.PI * 2);
      ctx.fillStyle = PEL_TOKENS.color.surfaceElevated;
      ctx.fill();
      ctx.lineWidth = Math.max(1.2, lineWidth * 0.75);
      ctx.strokeStyle = color;
      ctx.stroke();
    }

    if (edge.toFranchiseId !== null) {
      ctx.beginPath();
      ctx.arc(x1, y1, radius, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
    }
  }

  private drawTopSeasonRuler(
    ctx: CanvasRenderingContext2D,
    layout: TimelineLayoutResult,
    width: number,
    cam: CameraState,
  ): void {
    ctx.fillStyle = PEL_TOKENS.color.canvasBg;
    ctx.fillRect(0, 0, width, RULER_HEIGHT);

    // Bottom ruler separator hairline
    ctx.beginPath();
    ctx.strokeStyle = PEL_TOKENS.color.borderSubtle;
    ctx.lineWidth = 1;
    ctx.moveTo(0, RULER_HEIGHT - 0.5);
    ctx.lineTo(width, RULER_HEIGHT - 0.5);
    ctx.stroke();

    // Season tick marks & labels
    ctx.font =
      '600 11px "JetBrains Mono", "Cascadia Mono", ui-monospace, SFMono-Regular, monospace';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    let lastLabelRight = LANE_HEADER_WIDTH - 8;
    for (const season of layout.seasons) {
      const screenX = season.x * cam.zoom + cam.x;
      if (screenX < LANE_HEADER_WIDTH + 12 || screenX > width - 16) {
        continue;
      }

      // Tick mark
      ctx.beginPath();
      ctx.strokeStyle = PEL_TOKENS.color.borderDefault;
      ctx.lineWidth = 1;
      const alignedX = Math.round(screenX) + 0.5;
      ctx.moveTo(alignedX, RULER_HEIGHT - 7);
      ctx.lineTo(alignedX, RULER_HEIGHT);
      ctx.stroke();

      const labelWidth = ctx.measureText(season.label).width;
      const labelLeft = screenX - labelWidth / 2;
      if (labelLeft > lastLabelRight + 10) {
        ctx.fillStyle = PEL_TOKENS.color.inkSecondary;
        ctx.fillText(season.label, screenX, RULER_HEIGHT - 18);
        lastLabelRight = screenX + labelWidth / 2;
      }
    }

    // Left corner header mask
    ctx.fillStyle = PEL_TOKENS.color.canvasBg;
    ctx.fillRect(0, 0, LANE_HEADER_WIDTH, RULER_HEIGHT - 1);
    ctx.fillStyle = PEL_TOKENS.color.inkMuted;
    ctx.textAlign = "left";
    ctx.fillText("CLUB FRANCHISE", 14, RULER_HEIGHT - 18);
  }

  private syncCanvasSize(): void {
    const rect = this.canvas.getBoundingClientRect();
    const nextWidth = Math.max(1, Math.floor(rect.width));
    const nextHeight = Math.max(1, Math.floor(rect.height));
    const nextDpr = Math.min(window.devicePixelRatio || 1, 2);

    if (
      nextWidth === this.viewportWidth &&
      nextHeight === this.viewportHeight &&
      nextDpr === this.dpr
    ) {
      return;
    }

    this.viewportWidth = nextWidth;
    this.viewportHeight = nextHeight;
    this.dpr = nextDpr;
    this.canvas.width = Math.round(nextWidth * nextDpr);
    this.canvas.height = Math.round(nextHeight * nextDpr);
    this.requestRender();
  }

  private emitCameraChange(): void {
    this.onCameraChange?.(this.camera.getState());
  }

  private readonly handlePointerDown = (event: PointerEvent): void => {
    if (event.button !== 0) {
      return;
    }
    this.isPointerDown = true;
    this.activePointerId = event.pointerId;
    this.didDrag = false;
    this.pointerStartX = event.clientX;
    this.pointerStartY = event.clientY;
    this.lastPointerX = event.clientX;
    this.lastPointerY = event.clientY;
    this.canvas.setPointerCapture(event.pointerId);
    this.canvas.style.cursor = "grabbing";
  };

  private readonly handlePointerMove = (event: PointerEvent): void => {
    if (this.isPointerDown && event.pointerId === this.activePointerId) {
      const dx = event.clientX - this.lastPointerX;
      const dy = event.clientY - this.lastPointerY;
      this.lastPointerX = event.clientX;
      this.lastPointerY = event.clientY;

      if (
        !this.didDrag &&
        Math.hypot(event.clientX - this.pointerStartX, event.clientY - this.pointerStartY) >=
          DRAG_CLICK_THRESHOLD_PX
      ) {
        this.didDrag = true;
      }

      if (this.didDrag) {
        this.camera.pan(dx, dy);
        this.emitCameraChange();
        this.requestRender();
      }
      return;
    }

    // Hover hit test
    if (!this.layout) {
      return;
    }
    const rect = this.canvas.getBoundingClientRect();
    const sx = event.clientX - rect.left;
    const sy = event.clientY - rect.top;
    if (sy < RULER_HEIGHT || sx < LANE_HEADER_WIDTH) {
      if (this.highlight.hoveredTransferId !== null) {
        this.setHighlight({ hoveredTransferId: null });
        this.onHoverTransfer?.(null);
      }
      this.canvas.style.cursor = "grab";
      return;
    }

    const world = this.camera.screenToWorld(sx, sy);
    const hitRadiusWorld = BASE_HIT_RADIUS_PX / this.camera.getState().zoom;
    const hit = hitTestLayoutEdge(this.layout, world.x, world.y, hitRadiusWorld, this.highlight);
    const hitId = hit?.transfer.id ?? null;

    if (hitId !== this.highlight.hoveredTransferId) {
      this.setHighlight({ hoveredTransferId: hitId });
      this.onHoverTransfer?.(hit);
    }
    this.canvas.style.cursor = hit ? "pointer" : "grab";
  };

  private readonly handlePointerUp = (event: PointerEvent): void => {
    if (!this.isPointerDown || event.pointerId !== this.activePointerId) {
      return;
    }
    this.isPointerDown = false;
    this.activePointerId = null;
    if (this.canvas.hasPointerCapture(event.pointerId)) {
      this.canvas.releasePointerCapture(event.pointerId);
    }
    this.canvas.style.cursor = "grab";

    if (this.didDrag || !this.layout) {
      return;
    }

    const rect = this.canvas.getBoundingClientRect();
    const sx = event.clientX - rect.left;
    const sy = event.clientY - rect.top;
    if (sy < RULER_HEIGHT || sx < LANE_HEADER_WIDTH) {
      return;
    }

    const world = this.camera.screenToWorld(sx, sy);
    const hitRadiusWorld = (BASE_HIT_RADIUS_PX + 2) / this.camera.getState().zoom;
    const hit = hitTestLayoutEdge(this.layout, world.x, world.y, hitRadiusWorld, this.highlight);

    if (hit) {
      this.onSelectTransfer?.(hit);
    } else {
      this.onSelectBackground?.();
    }
  };

  private readonly handleWheel = (event: WheelEvent): void => {
    event.preventDefault();
    const rect = this.canvas.getBoundingClientRect();
    const sx = event.clientX - rect.left;
    const sy = event.clientY - rect.top;
    const zoomFactor = Math.exp(-event.deltaY * 0.0014);
    this.camera.zoomAt(sx, sy, zoomFactor);
    this.emitCameraChange();
    this.requestRender();
  };

  private bindEvents(): void {
    this.canvas.style.cursor = "grab";
    this.canvas.addEventListener("pointerdown", this.handlePointerDown);
    this.canvas.addEventListener("pointermove", this.handlePointerMove);
    this.canvas.addEventListener("pointerup", this.handlePointerUp);
    this.canvas.addEventListener("pointercancel", this.handlePointerUp);
    this.canvas.addEventListener("wheel", this.handleWheel, { passive: false });

    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => {
        this.syncCanvasSize();
      });
      this.resizeObserver.observe(this.canvas);
    }
  }

  private unbindEvents(): void {
    this.canvas.removeEventListener("pointerdown", this.handlePointerDown);
    this.canvas.removeEventListener("pointermove", this.handlePointerMove);
    this.canvas.removeEventListener("pointerup", this.handlePointerUp);
    this.canvas.removeEventListener("pointercancel", this.handlePointerUp);
    this.canvas.removeEventListener("wheel", this.handleWheel);
  }
}
