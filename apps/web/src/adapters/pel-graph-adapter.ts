import {
  buildTimelineLayout,
  buildUndirectedAdjacency,
  computeDegreeNodeRadius,
  extractEgoSubgraph,
  type ForceEdgeInput,
  type ForceGraphData,
  type ForceNodeInput,
  type ForceStyleResolver,
  findShortestWeightedPath,
  type LayoutViewportSize,
  type TimelineColumnLayout,
  type TimelineContinuitySegment,
  type TimelineEdgeInput,
  type TimelineEdgeLayout,
  type TimelineGeometryConfig,
  type TimelineGraphData,
  type TimelineLaneLayout,
  type TimelineLayoutResult,
  type TimelineStyleResolver,
} from "@pel/graph-engine";
import {
  compareSeasonCodes,
  type FranchiseSummary,
  formatFeeCnyWan,
  formatSeasonLabel,
  type GraphFranchise,
  type GraphPlayer,
  type GraphSeason,
  type GraphTransfer,
  PEL_TOKENS,
  type TeammateGraphEdge,
  type TeammateGraphNode,
  type TeammateGraphResponse,
  type TransferGraphResponse,
} from "@pel/shared";

// ---------------------------------------------------------------------------
// PEL Domain Constants & Shared Types
// ---------------------------------------------------------------------------

export type ClubFilterMode = "involving" | "between";
export type ClubFocusDirection = "all" | "in" | "out";

/** Featured PEL player anchored at the enlarged C-position in the Teammate Relationship Graph */
export const FEATURED_CENTER_PLAYER_ID = "p_qzz_754a3056";

export const PEL_MONOGRAM_OVERRIDES: Readonly<Record<string, string>> = {
  paraboy: "PB",
};

export const AVATAR_LOD_SCREEN_RADIUS = 12;
export const CORE_STAR_AVATAR_COUNT = 16;

export const PEL_TIMELINE_GEOMETRY: TimelineGeometryConfig = {
  laneHeight: PEL_TOKENS.geometry.laneHeight,
  laneGap: PEL_TOKENS.geometry.laneGap,
  rulerHeight: PEL_TOKENS.geometry.rulerHeight,
  laneHeaderWidth: PEL_TOKENS.geometry.laneHeaderWidth,
  baseColumnWidth: 176,
  startPaddingX: 64,
  endPaddingX: 96,
};

export const PEL_MINIMAP_INSETS = {
  left: PEL_TOKENS.geometry.laneHeaderWidth,
  top: PEL_TOKENS.geometry.rulerHeight,
  right: 0,
  bottom: 0,
} as const;

export const PEL_SPRITE_CACHE_OPTIONS = {
  spriteSize: 160,
  portraitVerticalBias: 0.2,
  monogramOverrides: PEL_MONOGRAM_OVERRIDES,
  palette: {
    surfaceColor: PEL_TOKENS.color.surfaceElevated,
    mutedBgColor: PEL_TOKENS.color.surfaceMuted,
    inkColor: PEL_TOKENS.color.inkPrimary,
    defaultRingColor: PEL_TOKENS.color.inkSecondary,
  },
} as const;

// ---------------------------------------------------------------------------
// 1. Timeline (Transfer Flow) Adapter
// ---------------------------------------------------------------------------

export interface PelLaneMeta {
  readonly franchise: GraphFranchise;
}

export interface PelColumnMeta {
  readonly season: GraphSeason;
}

export interface PelEdgeMeta {
  readonly transfer: GraphTransfer;
  readonly player: GraphPlayer | null;
}

export type PelTimelineLaneLayout = TimelineLaneLayout<PelLaneMeta>;
export type PelTimelineColumnLayout = TimelineColumnLayout<PelColumnMeta>;
export type PelTimelineEdgeLayout = TimelineEdgeLayout<PelEdgeMeta>;
export type PelTimelineLayout = TimelineLayoutResult<PelLaneMeta, PelColumnMeta, PelEdgeMeta>;

export interface PelTimelineFilterOptions {
  readonly filterOnlyTopBid?: boolean;
  readonly showStaffTransfers?: boolean;
  readonly minYear?: number;
  readonly optimizeLaneOrder?: boolean;
  readonly seasonCodes?: readonly string[];
  readonly franchiseIds?: readonly string[];
  readonly clubFilterMode?: ClubFilterMode;
  readonly visibleFranchiseIds?: readonly string[];
  readonly viewport?: LayoutViewportSize;
}

export interface PelTimelineInteraction {
  readonly focusedPlayerId: string | null;
  readonly focusedFranchiseId: string | null;
  readonly clubFocusDirection: ClubFocusDirection;
  readonly selectedTransferId: number | null;
  readonly selectedSeasonCodes: readonly string[];
}

function computeIntraSeasonFraction(transferDate: string): number {
  const month = Number.parseInt(transferDate.slice(5, 7), 10);
  const day = Number.parseInt(transferDate.slice(8, 10), 10);
  if (Number.isNaN(month) || Number.isNaN(day)) {
    return 0.5;
  }
  const dayInCycle = ((month - 1) % 4) * 30 + (day - 1);
  return Math.max(0.08, Math.min(0.92, dayInCycle / 120));
}

function buildPelEdgeLabelText(
  edge: PelTimelineEdgeLayout,
  options?: { playerFocusMode?: boolean },
): string {
  const { transfer, player } = edge.meta;
  const fee = formatFeeCnyWan(transfer.feeCny);
  const sourceSuffix = transfer.feeSource === "community_reported" ? " 媒报" : "";

  if (options?.playerFocusMode) {
    const seasonLabel = formatSeasonLabel(transfer.seasonCode);
    if (fee) {
      return `${seasonLabel} · ${fee}${sourceSuffix}`;
    }
    return transfer.isTopBid ? `${seasonLabel} · 标王` : seasonLabel;
  }

  const handle = player?.currentHandle ?? transfer.playerId;
  if (!fee) {
    return transfer.isTopBid ? `${handle} · 标王` : handle;
  }
  return `${handle} ${fee}${sourceSuffix}`;
}

function isEdgeInClubFocus(
  edge: PelTimelineEdgeLayout,
  franchiseId: string,
  direction: ClubFocusDirection,
): boolean {
  if (direction === "in") return edge.toLaneId === franchiseId;
  if (direction === "out") return edge.fromLaneId === franchiseId;
  return edge.fromLaneId === franchiseId || edge.toLaneId === franchiseId;
}

/**
 * Maps raw PEL TransferGraphResponse + business filters into a domain-agnostic
 * TimelineGraphData and runs the pure `@pel/graph-engine` layout builder.
 */
export function buildPelTimelineLayout(
  graph: TransferGraphResponse,
  options?: PelTimelineFilterOptions,
): PelTimelineLayout {
  const filterOnlyTopBid = options?.filterOnlyTopBid ?? false;
  const showStaffTransfers = options?.showStaffTransfers ?? false;
  const minYear = options?.minYear ?? 2021;
  const optimizeLaneOrder = options?.optimizeLaneOrder ?? false;
  const seasonFilterSet =
    options?.seasonCodes && options.seasonCodes.length > 0 ? new Set(options.seasonCodes) : null;
  const selectedFranchiseSet =
    options?.franchiseIds && options.franchiseIds.length > 0 ? new Set(options.franchiseIds) : null;
  const clubFilterMode: ClubFilterMode = options?.clubFilterMode ?? "involving";
  const visibleLaneOverrideSet =
    options?.visibleFranchiseIds && options.visibleFranchiseIds.length > 0
      ? new Set(options.visibleFranchiseIds)
      : null;

  const filteredSeasons = [...graph.seasons]
    .filter((s) => s.year >= minYear && (seasonFilterSet === null || seasonFilterSet.has(s.code)))
    .sort((a, b) => compareSeasonCodes(a.code, b.code));
  const allowedSeasonCodes = new Set(filteredSeasons.map((s) => s.code));

  const franchiseById = new Map<string, GraphFranchise>(graph.franchises.map((f) => [f.id, f]));
  const playerById = new Map<string, GraphPlayer>(graph.players.map((p) => [p.id, p]));

  const edges: TimelineEdgeInput<PelEdgeMeta>[] = [];

  for (let i = 0; i < graph.transfers.length; i += 1) {
    const transfer = graph.transfers[i];
    if (!transfer || !allowedSeasonCodes.has(transfer.seasonCode)) continue;
    if (filterOnlyTopBid && !transfer.isTopBid) continue;

    const player = playerById.get(transfer.playerId) ?? null;
    if (!showStaffTransfers) {
      if (player && player.primaryRole !== "player") continue;
      if (transfer.transferType === "staff" || transfer.transferType === "status_change") continue;
    }

    const fromId =
      transfer.fromFranchiseId && franchiseById.has(transfer.fromFranchiseId)
        ? transfer.fromFranchiseId
        : null;
    const toId =
      transfer.toFranchiseId && franchiseById.has(transfer.toFranchiseId)
        ? transfer.toFranchiseId
        : null;

    if (!fromId || !toId || fromId === toId) continue;

    if (selectedFranchiseSet !== null) {
      const fromSelected = selectedFranchiseSet.has(fromId);
      const toSelected = selectedFranchiseSet.has(toId);
      if (clubFilterMode === "between" && selectedFranchiseSet.size >= 2) {
        if (!fromSelected || !toSelected) continue;
      } else if (!fromSelected && !toSelected) {
        continue;
      }
    }

    if (visibleLaneOverrideSet !== null) {
      if (!visibleLaneOverrideSet.has(fromId) || !visibleLaneOverrideSet.has(toId)) continue;
    }

    edges.push({
      id: String(transfer.id),
      fromLaneId: fromId,
      toLaneId: toId,
      columnId: transfer.seasonCode,
      intraColumnFraction: computeIntraSeasonFraction(transfer.transferDate),
      crossingWeight: transfer.isTopBid ? 3 : 1,
      sortKey: `${transfer.transferDate}#${String(transfer.id).padStart(8, "0")}`,
      meta: { transfer, player },
    });
  }

  // Determine lane list & pinned lanes (preserving exact zero-regression empty-lane filtering)
  const lanes = graph.franchises
    .filter((f) => {
      if (visibleLaneOverrideSet !== null) {
        return visibleLaneOverrideSet.has(f.id);
      }
      if (
        selectedFranchiseSet !== null &&
        clubFilterMode === "between" &&
        selectedFranchiseSet.size >= 2
      ) {
        return selectedFranchiseSet.has(f.id);
      }
      return true;
    })
    .map((franchise) => ({ id: franchise.id, meta: { franchise } }));

  let pinnedLaneIds: ReadonlySet<string> | undefined;
  if (visibleLaneOverrideSet !== null) {
    pinnedLaneIds = visibleLaneOverrideSet;
  } else if (selectedFranchiseSet !== null) {
    pinnedLaneIds = selectedFranchiseSet;
  }

  const columns = filteredSeasons.map((season) => ({
    id: season.code,
    label: season.label,
    meta: { season },
  }));

  const data: TimelineGraphData<PelLaneMeta, PelColumnMeta, PelEdgeMeta> = {
    lanes,
    columns,
    edges,
  };

  return buildTimelineLayout(data, {
    geometry: PEL_TIMELINE_GEOMETRY,
    optimizeLaneOrder,
    omitEmptyLanes: true,
    pinnedLaneIds,
    viewport: options?.viewport,
  });
}

/**
 * Creates the V2 Light Cool-Gray PEN Arena StyleResolver for the PEL Transfer Flow Timeline.
 * Zero domain branching inside `@pel/graph-engine`; all `#0D0F12` / `#94A3B8` / `#FF451A`
 * 3-tier highlights, focus lock, continuity rails, and labels live here.
 */
export function createPelTimelineStyleResolver(
  getLayout: () => PelTimelineLayout | null,
): TimelineStyleResolver<PelLaneMeta, PelColumnMeta, PelEdgeMeta, PelTimelineInteraction> {
  const resolveHoveredPlayerId = (
    interaction: PelTimelineInteraction,
    hoveredEdgeId: string | null,
  ): string | null => {
    const hasFocus =
      interaction.focusedPlayerId !== null ||
      interaction.focusedFranchiseId !== null ||
      interaction.selectedTransferId !== null;
    if (hasFocus || !hoveredEdgeId) {
      return null;
    }
    const edge = getLayout()?.edgeById.get(hoveredEdgeId);
    return edge?.meta.transfer.playerId ?? null;
  };

  return {
    theme: {
      canvasBg: PEL_TOKENS.color.canvasBg,
      gridColor: PEL_TOKENS.color.canvasGrid,
      rulerBg: PEL_TOKENS.color.canvasBg,
      rulerBorder: PEL_TOKENS.color.borderSubtle,
      rulerHoverBg: PEL_TOKENS.color.surfaceMuted,
      rulerTickDefault: PEL_TOKENS.color.borderDefault,
      rulerTickActive: PEL_TOKENS.color.inkPrimary,
      rulerTextDefault: PEL_TOKENS.color.inkSecondary,
      rulerTextActive: PEL_TOKENS.color.inkPrimary,
      rulerSelectedBar: PEL_TOKENS.color.inkPrimary,
      columnHoverBand: "rgba(214, 218, 224, 0.34)",
      headerTitle: "CLUB FRANCHISE",
      headerTitleColor: PEL_TOKENS.color.inkMuted,
    },

    getBackgroundCacheSignature: (interaction, hoveredEdgeId) => {
      const hoveredPlayerId = resolveHoveredPlayerId(interaction, hoveredEdgeId);
      const hasFocus =
        interaction.focusedPlayerId !== null ||
        interaction.focusedFranchiseId !== null ||
        interaction.selectedTransferId !== null;
      return `${hasFocus ? "focus" : "idle"}:${interaction.focusedPlayerId ?? ""}:${interaction.focusedFranchiseId ?? ""}:${interaction.clubFocusDirection}:${hoveredPlayerId ?? ""}`;
    },

    resolveLaneBaselineColor: (lane, interaction) => {
      if (interaction.focusedFranchiseId === lane.id) {
        return PEL_TOKENS.color.borderDefault;
      }
      const hasFocus =
        interaction.focusedPlayerId !== null ||
        interaction.focusedFranchiseId !== null ||
        interaction.selectedTransferId !== null;
      return hasFocus ? PEL_TOKENS.color.edgeMuted : PEL_TOKENS.color.canvasGrid;
    },

    isColumnSelected: (col, interaction) => interaction.selectedSeasonCodes.includes(col.id),

    isEdgePickable: (edge, interaction) => {
      if (interaction.focusedPlayerId) {
        return edge.meta.transfer.playerId === interaction.focusedPlayerId;
      }
      if (interaction.focusedFranchiseId) {
        return isEdgeInClubFocus(
          edge,
          interaction.focusedFranchiseId,
          interaction.clubFocusDirection,
        );
      }
      return true;
    },

    getEdgePickPriority: (edge, interaction, hoveredEdgeId) => {
      const tr = edge.meta.transfer;
      if (interaction.selectedTransferId === tr.id) return 0.25;
      if (hoveredEdgeId === edge.id) return 0.35;
      if (interaction.focusedPlayerId && tr.playerId === interaction.focusedPlayerId) return 0.4;
      if (
        interaction.focusedFranchiseId &&
        (edge.fromLaneId === interaction.focusedFranchiseId ||
          edge.toLaneId === interaction.focusedFranchiseId)
      ) {
        return 0.55;
      }
      if (tr.isTopBid) return 0.7;
      return 1;
    },

    resolveContinuityLinks: (layout, interaction, hoveredEdgeId, invZoom) => {
      const hoveredPlayerId = resolveHoveredPlayerId(interaction, hoveredEdgeId);
      const activePlayerId = interaction.focusedPlayerId ?? hoveredPlayerId;
      if (!activePlayerId) return [];

      const playerEdges = layout.edges
        .filter((e) => e.meta.transfer.playerId === activePlayerId)
        .sort((a, b) => {
          const cmp = a.meta.transfer.transferDate.localeCompare(b.meta.transfer.transferDate);
          return cmp !== 0 ? cmp : a.meta.transfer.id - b.meta.transfer.id;
        });

      if (playerEdges.length < 2) return [];

      const muted = interaction.focusedPlayerId !== null && interaction.selectedTransferId !== null;
      const strokeColor = muted ? PEL_TOKENS.color.borderDefault : PEL_TOKENS.color.inkSecondary;
      const lineWidth = (muted ? 1.2 : 1.5) * invZoom;
      const lineDash = [5 * invZoom, 4 * invZoom];

      const segments: TimelineContinuitySegment[] = [];
      for (let i = 0; i < playerEdges.length - 1; i += 1) {
        const curr = playerEdges[i];
        const next = playerEdges[i + 1];
        if (!curr || !next) continue;
        if (curr.toLaneId === next.fromLaneId) {
          segments.push({
            x0: curr.curve.x1,
            y0: curr.curve.y1,
            x1: next.curve.x0,
            y1: next.curve.y0,
            strokeColor,
            lineWidth,
            lineDash,
          });
        }
      }
      return segments;
    },

    resolveEdgeStyle: (edge, { interaction, lodLevel, isHovered, hoveredEdgeId }) => {
      const tr = edge.meta.transfer;
      const hasFocus =
        interaction.focusedPlayerId !== null ||
        interaction.focusedFranchiseId !== null ||
        interaction.selectedTransferId !== null;
      const hoveredPlayerId = resolveHoveredPlayerId(interaction, hoveredEdgeId);
      const hasVisualHighlight = hasFocus || hoveredPlayerId !== null;

      const isSelected = interaction.selectedTransferId === tr.id;
      const isFocusedPlayer =
        interaction.focusedPlayerId !== null && tr.playerId === interaction.focusedPlayerId;
      const hasSelectedPlayerTransfer =
        interaction.focusedPlayerId !== null && interaction.selectedTransferId !== null;
      const isSecondaryCareer = hasSelectedPlayerTransfer && isFocusedPlayer && !isSelected;
      const isInFocusedClub =
        interaction.focusedFranchiseId !== null &&
        isEdgeInClubFocus(edge, interaction.focusedFranchiseId, interaction.clubFocusDirection);
      const isHoveredEffective = isHovered && (!hasFocus || isFocusedPlayer || isInFocusedClub);
      const isHoveredPlayer =
        !hasFocus && hoveredPlayerId !== null && tr.playerId === hoveredPlayerId;
      const isClubFocusMode =
        interaction.focusedFranchiseId !== null && interaction.focusedPlayerId === null;
      const isClubOutgoingOnly =
        isClubFocusMode &&
        edge.fromLaneId === interaction.focusedFranchiseId &&
        edge.toLaneId !== interaction.focusedFranchiseId;

      const isActiveEdge =
        isSelected || isFocusedPlayer || isInFocusedClub || isHoveredEffective || isHoveredPlayer;

      // Label builder
      const buildLabel = () => {
        const labelActive = isSelected || isHoveredEffective || isFocusedPlayer || isHoveredPlayer;
        if (hasFocus) {
          if (!labelActive) return null;
        } else if (lodLevel === 0 || lodLevel === 1) {
          if (!labelActive && !tr.isTopBid) return null;
        }

        const baseText = buildPelEdgeLabelText(edge, { playerFocusMode: isFocusedPlayer });
        const text = isSelected ? `▸ ${baseText}` : baseText;

        let priority = 100 + edge.columnIndex * 4;
        if (isSelected) priority = 1100;
        else if (isHoveredEffective) priority = 1000;
        else if (isSecondaryCareer) priority = 780 + edge.columnIndex * 3;
        else if (isFocusedPlayer || isHoveredPlayer) priority = 820 + edge.columnIndex * 3;
        else if (tr.isTopBid) {
          const feeBonus = tr.feeCny ? Math.min(80, tr.feeCny / 200_000) : 0;
          priority = 620 + feeBonus + edge.columnIndex * 2;
        } else if (tr.feeCny && tr.feeCny > 0) {
          priority = 380 + edge.columnIndex * 4;
        }

        if (isSelected) {
          return {
            text,
            priority,
            fillColor: tr.isTopBid ? PEL_TOKENS.color.accentMarquee : PEL_TOKENS.color.inkPrimary,
            textColor: PEL_TOKENS.color.surfaceElevated,
            outerBorderColor: PEL_TOKENS.color.surfaceElevated,
          };
        }
        if (isSecondaryCareer) {
          return {
            text,
            priority,
            fillColor: PEL_TOKENS.color.surfaceElevated,
            borderColor: tr.isTopBid ? "rgba(255, 69, 26, 0.45)" : PEL_TOKENS.color.borderDefault,
            textColor: PEL_TOKENS.color.inkMuted,
          };
        }
        if (labelActive && tr.isTopBid) {
          return {
            text,
            priority,
            fillColor: PEL_TOKENS.color.accentMarquee,
            textColor: PEL_TOKENS.color.surfaceElevated,
          };
        }
        if (labelActive) {
          return {
            text,
            priority,
            fillColor: PEL_TOKENS.color.inkPrimary,
            textColor: PEL_TOKENS.color.surfaceElevated,
          };
        }
        if (tr.isTopBid) {
          return {
            text,
            priority,
            fillColor: PEL_TOKENS.color.surfaceElevated,
            borderColor: PEL_TOKENS.color.accentMarquee,
            textColor: PEL_TOKENS.color.accentMarquee,
          };
        }
        return {
          text,
          priority,
          fillColor: PEL_TOKENS.color.surfaceElevated,
          borderColor: PEL_TOKENS.color.borderDefault,
          textColor: PEL_TOKENS.color.inkPrimary,
        };
      };

      // Tier 1: Single selected transfer (#0D0F12 or #FF451A + white cutout collar)
      if (isSelected) {
        return {
          tier: "selected",
          strokeColor: tr.isTopBid ? PEL_TOKENS.color.accentMarquee : PEL_TOKENS.color.inkPrimary,
          lineWidth: PEL_TOKENS.geometry.edgeWidthActive + 1.45,
          cutoutColor: PEL_TOKENS.color.surfaceElevated,
          cutoutExtraWidth: 3.2,
          drawStartNode: true,
          drawEndNode: true,
          drawArrow: true,
          nodeRadius: PEL_TOKENS.geometry.nodeRadiusActive * 0.96,
          nodeFillColor: PEL_TOKENS.color.surfaceElevated,
          emphasized: true,
          label: buildLabel(),
        };
      }

      // Tier 2: Active / Focused / Secondary career (#94A3B8) / Club focus
      if (isActiveEdge) {
        const strokeColor = isSecondaryCareer
          ? tr.isTopBid
            ? "rgba(255, 69, 26, 0.30)"
            : isHoveredEffective
              ? PEL_TOKENS.color.inkMuted
              : PEL_TOKENS.color.inkSubtle
          : tr.isTopBid
            ? PEL_TOKENS.color.accentMarquee
            : isClubOutgoingOnly
              ? PEL_TOKENS.color.inkMuted
              : PEL_TOKENS.color.edgeActive;

        const lineWidth = isSecondaryCareer
          ? isHoveredEffective
            ? 2.1
            : 1.45
          : isHoveredEffective
            ? PEL_TOKENS.geometry.edgeWidthActive + 0.55
            : tr.isTopBid
              ? PEL_TOKENS.geometry.edgeWidthActive + 0.25
              : isClubOutgoingOnly
                ? PEL_TOKENS.geometry.edgeWidthActive - 0.15
                : PEL_TOKENS.geometry.edgeWidthActive;

        return {
          tier: "active",
          strokeColor,
          lineWidth,
          lineDash: isClubOutgoingOnly ? [6, 4] : undefined,
          drawStartNode: true,
          drawEndNode: true,
          drawArrow: lodLevel >= 1,
          nodeRadius: isSecondaryCareer
            ? PEL_TOKENS.geometry.nodeRadius * 0.58
            : PEL_TOKENS.geometry.nodeRadiusActive * 0.72,
          nodeFillColor: PEL_TOKENS.color.surfaceElevated,
          emphasized: !isSecondaryCareer,
          label: buildLabel(),
        };
      }

      // Tier 3a: Unfocused top-bid marquee edge
      if (tr.isTopBid && !hasFocus) {
        return {
          tier: "accent",
          strokeColor: PEL_TOKENS.color.accentMarquee,
          lineWidth:
            lodLevel === 0
              ? PEL_TOKENS.geometry.edgeWidthTopBid * 0.9
              : PEL_TOKENS.geometry.edgeWidthTopBid,
          drawStartNode: lodLevel >= 1,
          drawEndNode: lodLevel >= 1,
          drawArrow: lodLevel === 2,
          nodeRadius: PEL_TOKENS.geometry.nodeRadiusActive * 0.72,
          nodeFillColor: PEL_TOKENS.color.surfaceElevated,
          emphasized: true,
          label: buildLabel(),
        };
      }

      // Tier 3b: Quiet background edge
      return {
        tier: "background",
        strokeColor: hasVisualHighlight ? PEL_TOKENS.color.edgeMuted : PEL_TOKENS.color.edgeDefault,
        lineWidth: PEL_TOKENS.geometry.edgeWidthDefault * (lodLevel === 0 ? 0.78 : 1),
        drawStartNode: lodLevel >= 1 && !hasVisualHighlight,
        drawEndNode: lodLevel >= 1 && !hasVisualHighlight,
        drawArrow: lodLevel === 2 && !hasVisualHighlight,
        nodeRadius: PEL_TOKENS.geometry.nodeRadius * 0.58,
        nodeFillColor: PEL_TOKENS.color.surfaceElevated,
        emphasized: false,
        label: buildLabel(),
      };
    },
  };
}

// ---------------------------------------------------------------------------
// 2. Teammate Relationship (Force Graph) Adapter
// ---------------------------------------------------------------------------

export interface PelAdjacencyNeighbor {
  readonly neighborId: string;
  readonly edge: TeammateGraphEdge;
}

export interface PelAdjacencyGraph {
  readonly nodes: readonly TeammateGraphNode[];
  readonly edges: readonly TeammateGraphEdge[];
  readonly nodeById: ReadonlyMap<string, TeammateGraphNode>;
  readonly edgeById: ReadonlyMap<string, TeammateGraphEdge>;
  readonly adjacency: ReadonlyMap<string, readonly PelAdjacencyNeighbor[]>;
}

export interface PelShortestPathResult {
  readonly found: boolean;
  readonly degrees: number;
  readonly totalSharedSeasons: number;
  readonly nodeIds: string[];
  readonly edges: TeammateGraphEdge[];
}

export interface PelTeammateFilterOptions {
  readonly minSharedSeasons?: number;
  readonly seasonCodes?: readonly string[];
  readonly franchiseIds?: readonly string[];
  readonly egoPlayerId?: string | null;
  readonly preservePathNodeIds?: readonly string[];
  readonly preservePathEdgeIds?: readonly string[];
}

interface WeightedTeammateEdge extends TeammateGraphEdge {
  readonly weight: number;
}

export function buildPelTeammateAdjacency(
  nodes: readonly TeammateGraphNode[],
  edges: readonly TeammateGraphEdge[],
): PelAdjacencyGraph {
  const weighted: WeightedTeammateEdge[] = edges.map((e) => ({
    ...e,
    weight: e.sharedSeasonsCount,
  }));
  const raw = buildUndirectedAdjacency(nodes, weighted);
  const edgeById = new Map<string, TeammateGraphEdge>();
  for (let i = 0; i < edges.length; i += 1) {
    const e = edges[i];
    if (e) edgeById.set(e.id, e);
  }
  const adjacency = new Map<string, PelAdjacencyNeighbor[]>();
  for (const [nodeId, list] of raw.adjacency.entries()) {
    adjacency.set(
      nodeId,
      list.map((entry) => ({
        neighborId: entry.neighborId,
        edge: edgeById.get(entry.edge.id) ?? entry.edge,
      })),
    );
  }
  return {
    nodes,
    edges,
    nodeById: raw.nodeById,
    edgeById,
    adjacency,
  };
}

export function findPelShortestTeammatePath(
  adjacency: PelAdjacencyGraph,
  sourcePlayerId: string,
  targetPlayerId: string,
): PelShortestPathResult {
  const weightedEdges: WeightedTeammateEdge[] = adjacency.edges.map((e) => ({
    ...e,
    weight: e.sharedSeasonsCount,
  }));
  const result = findShortestWeightedPath(
    { nodes: adjacency.nodes, edges: weightedEdges },
    sourcePlayerId,
    targetPlayerId,
  );
  return {
    found: result.found,
    degrees: result.hops,
    totalSharedSeasons: result.totalWeight,
    nodeIds: result.nodeIds,
    edges: result.edges.map((e) => adjacency.edgeById.get(e.id) ?? e),
  };
}

export function filterPelTeammateGraph(
  graph: TeammateGraphResponse,
  options?: PelTeammateFilterOptions,
): TeammateGraphResponse {
  const minShared = Math.max(1, options?.minSharedSeasons ?? 1);
  const seasonSet =
    options?.seasonCodes && options.seasonCodes.length > 0 ? new Set(options.seasonCodes) : null;
  const clubSet =
    options?.franchiseIds && options.franchiseIds.length > 0 ? new Set(options.franchiseIds) : null;
  const egoPlayerId = options?.egoPlayerId ?? null;
  const preserveNodeSet = new Set(options?.preservePathNodeIds ?? []);
  const preserveEdgeSet = new Set(options?.preservePathEdgeIds ?? []);

  const hasActiveFilter =
    minShared > 1 || seasonSet !== null || clubSet !== null || egoPlayerId !== null;
  if (!hasActiveFilter) {
    return graph;
  }

  // Ego-network mode: delegate 1-hop + induced clique extraction to pure graph-engine
  if (egoPlayerId !== null) {
    const seasonScopedEdges: WeightedTeammateEdge[] = [];
    for (let i = 0; i < graph.edges.length; i += 1) {
      const edge = graph.edges[i];
      if (!edge) continue;
      const isPreserved = preserveEdgeSet.has(edge.id);
      if (seasonSet !== null && !isPreserved) {
        const matchingStints = edge.sharedStints.filter((s) => seasonSet.has(s.seasonCode));
        if (matchingStints.length === 0) continue;
        seasonScopedEdges.push({
          ...edge,
          sharedStints: matchingStints,
          sharedSeasonsCount: matchingStints.length,
          weight: matchingStints.length,
        });
      } else {
        seasonScopedEdges.push({ ...edge, weight: edge.sharedSeasonsCount });
      }
    }
    const sub = extractEgoSubgraph({ nodes: graph.nodes, edges: seasonScopedEdges }, egoPlayerId, {
      preserveNodeIds: preserveNodeSet,
      preserveEdgeIds: preserveEdgeSet,
    });
    return {
      franchises: graph.franchises,
      nodes: [...sub.nodes],
      edges: sub.edges.map(({ weight: _w, ...e }) => e),
    };
  }

  const nodeById = new Map<string, TeammateGraphNode>(graph.nodes.map((n) => [n.id, n]));
  const filteredEdges: TeammateGraphEdge[] = [];

  for (let i = 0; i < graph.edges.length; i += 1) {
    const edge = graph.edges[i];
    if (!edge) continue;
    if (preserveEdgeSet.has(edge.id)) {
      filteredEdges.push(edge);
      continue;
    }

    let stints = edge.sharedStints;
    if (seasonSet !== null) {
      stints = stints.filter((s) => seasonSet.has(s.seasonCode));
      if (stints.length === 0) continue;
    }

    if (clubSet !== null) {
      const sNode = nodeById.get(edge.source);
      const tNode = nodeById.get(edge.target);
      const stintMatchesClub = stints.some((s) => clubSet.has(s.franchiseId));
      const endpointMatchesClub =
        (sNode?.primaryFranchiseId != null && clubSet.has(sNode.primaryFranchiseId)) ||
        (sNode?.currentFranchiseId != null && clubSet.has(sNode.currentFranchiseId)) ||
        (tNode?.primaryFranchiseId != null && clubSet.has(tNode.primaryFranchiseId)) ||
        (tNode?.currentFranchiseId != null && clubSet.has(tNode.currentFranchiseId));
      if (!stintMatchesClub && !endpointMatchesClub) continue;
    }

    if (stints.length < minShared) continue;
    filteredEdges.push(
      stints === edge.sharedStints
        ? edge
        : { ...edge, sharedStints: stints, sharedSeasonsCount: stints.length },
    );
  }

  const keptNodeIds = new Set<string>(preserveNodeSet);
  for (let i = 0; i < filteredEdges.length; i += 1) {
    const edge = filteredEdges[i];
    if (edge) {
      keptNodeIds.add(edge.source);
      keptNodeIds.add(edge.target);
    }
  }

  return {
    franchises: graph.franchises,
    nodes: graph.nodes.filter((n) => keptNodeIds.has(n.id)),
    edges: filteredEdges,
  };
}

export function formatCoStintEdgeBadge(edge: TeammateGraphEdge): string {
  const first = edge.sharedStints[0];
  if (!first) {
    return `${edge.sharedSeasonsCount} 赛季`;
  }
  const latest = edge.sharedStints[edge.sharedStints.length - 1] ?? first;
  const seasonText = formatSeasonLabel(latest.seasonCode);
  if (edge.sharedSeasonsCount <= 1) {
    return `${latest.franchiseCode} · ${seasonText}`;
  }
  return `${latest.franchiseCode} · ${seasonText} (+${edge.sharedSeasonsCount - 1})`;
}

export function computePelCoreStarPlayerIds(
  nodes: readonly TeammateGraphNode[],
  limit = CORE_STAR_AVATAR_COUNT,
): Set<string> {
  const ranked = [...nodes]
    .map((node) => ({
      id: node.id,
      score:
        node.topBidCount * 160 +
        (node.avatarUrl ? 115 : 0) +
        node.teammateCount * 6 +
        node.seasonCount * 4,
    }))
    .sort((a, b) => b.score - a.score);

  const stars = new Set<string>();
  for (let i = 0; i < Math.min(limit, ranked.length); i += 1) {
    const item = ranked[i];
    if (item) stars.add(item.id);
  }
  if (nodes.some((n) => n.id === FEATURED_CENTER_PLAYER_ID)) {
    stars.add(FEATURED_CENTER_PLAYER_ID);
  }
  return stars;
}

export interface PelForceNodeMeta {
  readonly player: TeammateGraphNode;
  readonly club: FranchiseSummary | null;
  readonly isCoreStar: boolean;
  readonly isFeaturedCenter: boolean;
}

export interface PelForceEdgeMeta {
  readonly edge: TeammateGraphEdge;
}

export interface PelForceInteraction {
  readonly focusedPlayerId: string | null;
  readonly focusedFranchiseId: string | null;
  readonly selectedEdgeId: string | null;
  readonly cardHoveredEdgeId: string | null;
  readonly activePath: PelShortestPathResult | null;
}

export function buildPelForceGraphData(graph: TeammateGraphResponse): {
  readonly data: ForceGraphData<PelForceNodeMeta, PelForceEdgeMeta>;
  readonly prewarmAvatarUrls: string[];
} {
  const franchiseById = new Map<string, FranchiseSummary>(graph.franchises.map((f) => [f.id, f]));
  const starIds = computePelCoreStarPlayerIds(graph.nodes);
  const prewarmAvatarUrls: string[] = [];

  const nodes: ForceNodeInput<PelForceNodeMeta>[] = graph.nodes.map((player) => {
    const isCoreStar = starIds.has(player.id);
    const isFeaturedCenter = player.id === FEATURED_CENTER_PLAYER_ID;
    if (isCoreStar && player.avatarUrl) {
      prewarmAvatarUrls.push(player.avatarUrl);
    }
    const baseRadius = computeDegreeNodeRadius(
      player.teammateCount,
      player.topBidCount > 0 ? 1.2 : 0,
    );
    return {
      id: player.id,
      clusterId: player.primaryFranchiseId,
      radius: baseRadius,
      isCenterAnchor: isFeaturedCenter,
      meta: {
        player,
        club: player.primaryFranchiseId
          ? (franchiseById.get(player.primaryFranchiseId) ?? null)
          : null,
        isCoreStar,
        isFeaturedCenter,
      },
    };
  });

  const edges: ForceEdgeInput<PelForceEdgeMeta>[] = graph.edges.map((edge) => ({
    id: edge.id,
    source: edge.source,
    target: edge.target,
    weight: edge.sharedSeasonsCount,
    meta: { edge },
  }));

  return { data: { nodes, edges }, prewarmAvatarUrls };
}

export function createPelForceStyleResolver(
  graph: TeammateGraphResponse,
  adjacency: PelAdjacencyGraph,
): ForceStyleResolver<PelForceNodeMeta, PelForceEdgeMeta, PelForceInteraction> {
  const franchiseById = new Map<string, FranchiseSummary>(graph.franchises.map((f) => [f.id, f]));

  // Cache derived focus sets per interaction+hover reference for O(1) per-node/edge lookups
  let cachedSig = "";
  let cachedSets = {
    pathNodeSet: new Set<string>(),
    pathEdgeSet: new Set<string>(),
    pathStartId: null as string | null,
    pathEndId: null as string | null,
    activePlayerId: null as string | null,
    activeEdgeId: null as string | null,
    oneHopNodeSet: new Set<string>(),
    oneHopEdgeSet: new Set<string>(),
    franchiseNodeSet: new Set<string>(),
    hasAnyDimming: false,
    hasFranchiseFocus: false,
  };

  const getDerivedSets = (
    interaction: PelForceInteraction,
    hoveredNodeId: string | null,
    hoveredEdgeId: string | null,
  ) => {
    const pathKey = interaction.activePath?.found ? interaction.activePath.nodeIds.join(">") : "";
    const effectiveEdgeHover = hoveredEdgeId ?? interaction.cardHoveredEdgeId;
    const sig = `${interaction.focusedPlayerId ?? ""}|${interaction.focusedFranchiseId ?? ""}|${interaction.selectedEdgeId ?? ""}|${effectiveEdgeHover ?? ""}|${hoveredNodeId ?? ""}|${pathKey}`;
    if (sig === cachedSig) {
      return cachedSets;
    }

    const activePath =
      interaction.activePath?.found && interaction.activePath.nodeIds.length > 0
        ? interaction.activePath
        : null;
    const pathNodeSet = new Set<string>(activePath ? activePath.nodeIds : []);
    const pathEdgeSet = new Set<string>(activePath ? activePath.edges.map((e) => e.id) : []);
    const pathStartId = activePath?.nodeIds[0] ?? null;
    const pathEndId = activePath?.nodeIds[activePath.nodeIds.length - 1] ?? null;

    const activePlayerId = interaction.focusedPlayerId ?? hoveredNodeId;
    const oneHopNodeSet = new Set<string>();
    const oneHopEdgeSet = new Set<string>();
    if (activePlayerId) {
      oneHopNodeSet.add(activePlayerId);
      const neighbors = adjacency.adjacency.get(activePlayerId);
      if (neighbors) {
        for (let i = 0; i < neighbors.length; i += 1) {
          const entry = neighbors[i];
          if (entry) {
            oneHopNodeSet.add(entry.neighborId);
            oneHopEdgeSet.add(entry.edge.id);
          }
        }
      }
    }

    const activeEdgeId = effectiveEdgeHover ?? interaction.selectedEdgeId;
    const activeEdge = activeEdgeId ? (adjacency.edgeById.get(activeEdgeId) ?? null) : null;
    if (activeEdge) {
      oneHopNodeSet.add(activeEdge.source);
      oneHopNodeSet.add(activeEdge.target);
      oneHopEdgeSet.add(activeEdge.id);
    }

    const franchiseNodeSet = new Set<string>();
    if (interaction.focusedFranchiseId) {
      for (let i = 0; i < graph.nodes.length; i += 1) {
        const node = graph.nodes[i];
        if (
          node &&
          (node.primaryFranchiseId === interaction.focusedFranchiseId ||
            node.currentFranchiseId === interaction.focusedFranchiseId)
        ) {
          franchiseNodeSet.add(node.id);
        }
      }
    }

    const hasFranchiseFocus = interaction.focusedFranchiseId !== null && franchiseNodeSet.size > 0;
    const hasAnyDimming =
      activePath !== null || activePlayerId !== null || activeEdge !== null || hasFranchiseFocus;

    cachedSig = sig;
    cachedSets = {
      pathNodeSet,
      pathEdgeSet,
      pathStartId,
      pathEndId,
      activePlayerId,
      activeEdgeId,
      oneHopNodeSet,
      oneHopEdgeSet,
      franchiseNodeSet,
      hasAnyDimming,
      hasFranchiseFocus,
    };
    return cachedSets;
  };

  // Focus-lock sets (ignoring hover so moving mouse never steals spotlight)
  const getLockedSets = (interaction: PelForceInteraction) => {
    const activePath =
      interaction.activePath?.found && interaction.activePath.nodeIds.length > 0
        ? interaction.activePath
        : null;
    if (activePath) {
      return {
        locked: true,
        nodes: new Set(activePath.nodeIds),
        edges: new Set(activePath.edges.map((e) => e.id)),
      };
    }
    if (interaction.focusedPlayerId) {
      const nodes = new Set<string>([interaction.focusedPlayerId]);
      const edges = new Set<string>();
      for (const entry of adjacency.adjacency.get(interaction.focusedPlayerId) ?? []) {
        nodes.add(entry.neighborId);
        edges.add(entry.edge.id);
      }
      return { locked: true, nodes, edges };
    }
    if (interaction.selectedEdgeId) {
      const edge = adjacency.edgeById.get(interaction.selectedEdgeId);
      if (edge) {
        return {
          locked: true,
          nodes: new Set([edge.source, edge.target]),
          edges: new Set([edge.id]),
        };
      }
    }
    if (interaction.focusedFranchiseId) {
      const nodes = new Set<string>();
      const edges = new Set<string>();
      for (const n of graph.nodes) {
        if (
          n.primaryFranchiseId === interaction.focusedFranchiseId ||
          n.currentFranchiseId === interaction.focusedFranchiseId
        ) {
          nodes.add(n.id);
        }
      }
      for (const e of graph.edges) {
        if (nodes.has(e.source) && nodes.has(e.target)) {
          edges.add(e.id);
        }
      }
      return { locked: true, nodes, edges };
    }
    return { locked: false, nodes: new Set<string>(), edges: new Set<string>() };
  };

  return {
    theme: {
      canvasBg: PEL_TOKENS.color.canvasBg,
      gridColor: PEL_TOKENS.color.canvasGrid,
      surfaceElevated: PEL_TOKENS.color.surfaceElevated,
      surfaceMuted: PEL_TOKENS.color.surfaceMuted,
      dimmedVeilColor: "rgba(242, 243, 245, 0.52)",
    },

    getBackgroundCacheSignature: (interaction, hoveredNodeId, hoveredEdgeId) => {
      const sets = getDerivedSets(interaction, hoveredNodeId, hoveredEdgeId);
      return `${sets.hasAnyDimming ? "dim" : "idle"}:${sets.activePlayerId ?? ""}:${interaction.focusedFranchiseId ?? ""}:${sets.activeEdgeId ?? ""}:${sets.pathNodeSet.size}`;
    },

    resolveClusterWatermark: (clusterId, count, ctx) => {
      const sets = getDerivedSets(ctx.interaction, ctx.hoveredNodeId, ctx.hoveredEdgeId);
      if (sets.hasAnyDimming || ctx.zoom > 1.45 || count < 4) return null;
      const club = franchiseById.get(clusterId);
      if (!club) return null;
      return { text: club.canonicalCode, color: "rgba(15, 23, 42, 0.13)" };
    },

    isNodePickable: (node, interaction) => {
      const lock = getLockedSets(interaction);
      return !lock.locked || lock.nodes.has(node.id);
    },

    isEdgePickable: (edge, interaction) => {
      const lock = getLockedSets(interaction);
      return !lock.locked || lock.edges.has(edge.id);
    },

    getNodePickRadius: (node, invZoom) => {
      if (node.meta.isFeaturedCenter) {
        return Math.max(node.radius * 2.15, 30 * invZoom);
      }
      if (node.meta.isCoreStar) {
        return Math.max(node.radius, 14 * invZoom);
      }
      return node.radius;
    },

    getPriorityEdgeIds: (interaction) => {
      if (interaction.activePath?.found && interaction.activePath.edges.length > 0) {
        return new Set(interaction.activePath.edges.map((e) => e.id));
      }
      return null;
    },

    resolveEdgeStyle: (edge, ctx) => {
      const sets = getDerivedSets(ctx.interaction, ctx.hoveredNodeId, ctx.hoveredEdgeId);
      const shared = edge.meta.edge.sharedSeasonsCount;

      if (sets.pathEdgeSet.has(edge.id)) {
        return {
          tier: "path",
          strokeColor: PEL_TOKENS.color.accentMarquee,
          lineWidth: 3.2,
          underStrokeColor: PEL_TOKENS.color.surfaceElevated,
          underStrokeWidth: 5.6,
          badge: {
            text: formatCoStintEdgeBadge(edge.meta.edge),
            fillColor: PEL_TOKENS.color.surfaceElevated,
            borderColor: PEL_TOKENS.color.accentMarquee,
            textColor: PEL_TOKENS.color.inkPrimary,
            leaderColor: PEL_TOKENS.color.accentMarquee,
          },
        };
      }

      if (
        sets.oneHopEdgeSet.has(edge.id) ||
        (sets.hasFranchiseFocus &&
          sets.franchiseNodeSet.has(edge.source) &&
          sets.franchiseNodeSet.has(edge.target))
      ) {
        const isSelectedEdge = sets.activeEdgeId === edge.id;
        return {
          tier: "focus",
          strokeColor: isSelectedEdge
            ? PEL_TOKENS.color.accentMarquee
            : shared >= 4
              ? PEL_TOKENS.color.inkPrimary
              : shared >= 2
                ? PEL_TOKENS.color.inkSecondary
                : PEL_TOKENS.color.inkSubtle,
          lineWidth: isSelectedEdge ? 3.0 : shared >= 4 ? 2.4 : shared >= 2 ? 1.75 : 1.15,
        };
      }

      return {
        tier: "background",
        strokeColor: sets.hasAnyDimming
          ? PEL_TOKENS.color.edgeMuted
          : shared >= 4
            ? "rgba(71, 85, 105, 0.68)"
            : shared >= 2
              ? "rgba(148, 163, 184, 0.58)"
              : "rgba(188, 195, 206, 0.36)",
        lineWidth: sets.hasAnyDimming ? 0.58 : shared >= 4 ? 1.75 : shared >= 2 ? 1.15 : 0.65,
      };
    },

    resolveNodeStyle: (node, ctx) => {
      const sets = getDerivedSets(ctx.interaction, ctx.hoveredNodeId, ctx.hoveredEdgeId);
      const { player, club, isCoreStar, isFeaturedCenter } = node.meta;
      const baseR = node.radius;
      const screenR = baseR * ctx.zoom;
      const clubRingColor = club?.brandColor ?? PEL_TOKENS.color.inkPrimary;

      const inPath = sets.pathNodeSet.has(node.id);
      const isPrimaryFocus =
        node.id === ctx.interaction.focusedPlayerId || node.id === ctx.hoveredNodeId;
      const isNeighbor = sets.oneHopNodeSet.has(node.id);
      const isClubHit = sets.hasFranchiseFocus && sets.franchiseNodeSet.has(node.id);

      // Highlighted: Path / Primary Focus / 1-hop Neighbor / Club focus
      if (inPath) {
        const isEndpoint = node.id === sets.pathStartId || node.id === sets.pathEndId;
        return {
          tier: "highlighted",
          radius: isFeaturedCenter ? baseR * 2.15 : baseR + (isEndpoint ? 2.2 : 1.2),
          minScreenRadius: isFeaturedCenter ? 30 : isEndpoint ? 18 : 15,
          zPriority: isFeaturedCenter ? 3 : isEndpoint ? 2 : 1,
          showSprite: true,
          spriteImageUrl: player.avatarUrl,
          spriteFallbackLabel: player.handle,
          spriteFallbackRingColor: PEL_TOKENS.color.accentMarquee,
          fillColor: isEndpoint ? PEL_TOKENS.color.accentMarquee : PEL_TOKENS.color.surfaceElevated,
          ringColor: PEL_TOKENS.color.accentMarquee,
          ringWidth: isEndpoint ? 3.0 : 2.5,
          whiteHaloWidth: 2.8,
          label: {
            text: player.handle,
            priority: 1200 + (isEndpoint ? 50 : 0),
            fillColor: PEL_TOKENS.color.accentMarquee,
            textColor: PEL_TOKENS.color.surfaceElevated,
            padding: 3,
            bypassBadgeAvoidance: true,
          },
        };
      }

      if (isPrimaryFocus) {
        return {
          tier: "highlighted",
          radius: isFeaturedCenter ? baseR * 2.2 : baseR + 2,
          minScreenRadius: isFeaturedCenter ? 32 : 17.5,
          zPriority: isFeaturedCenter ? 3 : 2,
          showSprite: true,
          spriteImageUrl: player.avatarUrl,
          spriteFallbackLabel: player.handle,
          spriteFallbackRingColor: clubRingColor,
          fillColor: PEL_TOKENS.color.inkPrimary,
          ringColor: PEL_TOKENS.color.inkPrimary,
          ringWidth: isFeaturedCenter ? 3.2 : 2.6,
          whiteHaloWidth: isFeaturedCenter ? 3.4 : 2.4,
          outerHairlineColor: isFeaturedCenter
            ? PEL_TOKENS.color.accentMarquee
            : PEL_TOKENS.color.inkPrimary,
          outerHairlineWidth: isFeaturedCenter ? 1.6 : 1.0,
          label: {
            text: player.handle,
            priority: 1100,
            fillColor: PEL_TOKENS.color.inkPrimary,
            textColor: PEL_TOKENS.color.surfaceElevated,
            padding: 5,
          },
        };
      }

      if (isNeighbor || isClubHit) {
        const showAvatar = screenR >= AVATAR_LOD_SCREEN_RADIUS || isCoreStar;
        return {
          tier: "highlighted",
          radius: isFeaturedCenter ? baseR * 2.0 : showAvatar ? baseR + 0.8 : baseR + 0.6,
          minScreenRadius: isFeaturedCenter ? 26 : showAvatar ? (isCoreStar ? 13 : 12) : undefined,
          zPriority: isFeaturedCenter ? 2 : 0,
          showSprite: showAvatar,
          spriteImageUrl: player.avatarUrl,
          spriteFallbackLabel: player.handle,
          spriteFallbackRingColor: clubRingColor,
          fillColor: PEL_TOKENS.color.surfaceElevated,
          ringColor: PEL_TOKENS.color.inkPrimary,
          ringWidth: showAvatar ? 2.0 : 2.1,
          whiteHaloWidth: showAvatar ? 1.4 : 0,
          innerDotColor: !showAvatar && club ? club.brandColor : undefined,
          innerDotRadius: !showAvatar && club ? Math.max(2, baseR * 0.38) : undefined,
          label: {
            text: player.handle,
            priority: isNeighbor
              ? 760 + player.teammateCount * 4 + player.topBidCount * 20
              : 680 + player.teammateCount * 6 + player.topBidCount * 30,
            fillColor: PEL_TOKENS.color.surfaceElevated,
            borderColor: PEL_TOKENS.color.inkPrimary,
            textColor: PEL_TOKENS.color.inkPrimary,
            padding: 5,
          },
        };
      }

      if (sets.hasAnyDimming) {
        const showDimSprite = screenR >= AVATAR_LOD_SCREEN_RADIUS;
        return {
          tier: "dimmed",
          radius: showDimSprite ? baseR : baseR * 0.92,
          showSprite: showDimSprite,
          spriteImageUrl: player.avatarUrl,
          spriteFallbackLabel: player.handle,
          spriteFallbackRingColor: club?.brandColor ?? PEL_TOKENS.color.edgeDefault,
          fillColor: PEL_TOKENS.color.surfaceMuted,
          ringColor: PEL_TOKENS.color.edgeDefault,
          ringWidth: showDimSprite ? 1.3 : 1.1,
          dimmed: true,
          label: null,
        };
      }

      if (isCoreStar) {
        return {
          tier: "featured",
          radius: isFeaturedCenter ? baseR * 2.15 : baseR,
          minScreenRadius: isFeaturedCenter ? 30 : player.topBidCount > 0 ? 15 : 13.5,
          zPriority: isFeaturedCenter ? 10 : player.topBidCount > 0 ? 2 : 1,
          showSprite: true,
          spriteImageUrl: player.avatarUrl,
          spriteFallbackLabel: player.handle,
          spriteFallbackRingColor: clubRingColor,
          fillColor: PEL_TOKENS.color.surfaceElevated,
          ringColor: isFeaturedCenter
            ? PEL_TOKENS.color.inkPrimary
            : player.topBidCount > 0
              ? PEL_TOKENS.color.accentMarquee
              : clubRingColor,
          ringWidth: isFeaturedCenter ? 3.2 : player.topBidCount > 0 ? 2.3 : 2.0,
          whiteHaloWidth: isFeaturedCenter ? 3.4 : 1.8,
          outerHairlineColor: isFeaturedCenter
            ? PEL_TOKENS.color.accentMarquee
            : PEL_TOKENS.color.inkPrimary,
          outerHairlineWidth: isFeaturedCenter ? 1.6 : 0.75,
          label: {
            text: player.handle,
            priority: isFeaturedCenter
              ? 980
              : player.teammateCount * 10 + player.topBidCount * 70 + player.seasonCount * 4 + 180,
            fillColor: isFeaturedCenter ? PEL_TOKENS.color.inkPrimary : "rgba(255, 255, 255, 0.92)",
            borderColor: isFeaturedCenter ? undefined : PEL_TOKENS.color.borderDefault,
            textColor: isFeaturedCenter
              ? PEL_TOKENS.color.surfaceElevated
              : PEL_TOKENS.color.inkPrimary,
            padding: 5,
          },
        };
      }

      const showRegularSprite = screenR >= AVATAR_LOD_SCREEN_RADIUS;
      return {
        tier: "regular",
        radius: baseR,
        showSprite: showRegularSprite,
        spriteImageUrl: player.avatarUrl,
        spriteFallbackLabel: player.handle,
        spriteFallbackRingColor: club?.brandColor ?? PEL_TOKENS.color.inkSecondary,
        fillColor: PEL_TOKENS.color.surfaceElevated,
        ringColor: club?.brandColor ?? PEL_TOKENS.color.inkSecondary,
        ringWidth:
          player.topBidCount > 0 ? (showRegularSprite ? 2.2 : 2.4) : showRegularSprite ? 1.7 : 1.8,
        innerDotColor:
          !showRegularSprite && (player.topBidCount > 0 || player.teammateCount >= 18)
            ? PEL_TOKENS.color.inkPrimary
            : undefined,
        innerDotRadius:
          !showRegularSprite && (player.topBidCount > 0 || player.teammateCount >= 18)
            ? Math.max(2.1, baseR * 0.34)
            : undefined,
        label: {
          text: player.handle,
          priority: player.teammateCount * 10 + player.topBidCount * 70 + player.seasonCount * 4,
          fillColor: "rgba(255, 255, 255, 0.92)",
          borderColor: PEL_TOKENS.color.borderDefault,
          textColor: PEL_TOKENS.color.inkPrimary,
          padding: 5,
        },
      };
    },
  };
}
