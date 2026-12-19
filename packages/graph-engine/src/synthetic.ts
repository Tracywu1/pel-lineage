import { computeDegreeNodeRadius } from "./force-layout.js";
import type {
  ForceEdgeInput,
  ForceGraphData,
  ForceNodeInput,
  TimelineColumnInput,
  TimelineEdgeInput,
  TimelineGraphData,
  TimelineLaneInput,
} from "./types.js";

/**
 * Deterministic 32-bit PRNG (Mulberry32) for reproducible synthetic graph benchmarks.
 */
export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface SyntheticForceNodeMeta {
  readonly label: string;
  readonly clusterIndex: number;
  readonly degree: number;
  readonly isHub: boolean;
}

export interface SyntheticForceEdgeMeta {
  readonly isCrossCluster: boolean;
}

export interface SyntheticForceGraphOptions {
  readonly nodeCount: number;
  readonly edgeCount: number;
  readonly clusterCount?: number;
  readonly seed?: number;
}

/**
 * Generates a deterministic clustered small-world ForceGraph suitable for
 * 1,000 -> 10,000+ node & 30,000+ edge stress testing with zero domain dependencies.
 */
export function generateSyntheticForceGraph(
  options: SyntheticForceGraphOptions,
): ForceGraphData<SyntheticForceNodeMeta, SyntheticForceEdgeMeta> {
  const nodeCount = Math.max(2, Math.floor(options.nodeCount));
  const edgeCount = Math.max(1, Math.floor(options.edgeCount));
  const clusterCount = Math.max(
    1,
    Math.min(nodeCount, options.clusterCount ?? Math.max(6, Math.round(Math.sqrt(nodeCount) / 3))),
  );
  const rand = createSeededRng(options.seed ?? 20260401);

  const clusterMembers: number[][] = Array.from({ length: clusterCount }, () => []);
  const nodeCluster = new Int32Array(nodeCount);
  const degrees = new Int32Array(nodeCount);

  for (let i = 0; i < nodeCount; i += 1) {
    const c = i % clusterCount;
    nodeCluster[i] = c;
    clusterMembers[c]?.push(i);
  }

  const edges: ForceEdgeInput<SyntheticForceEdgeMeta>[] = [];
  const edgeKeys = new Set<number>();

  const tryAddEdge = (u: number, v: number, weight: number, isCrossCluster: boolean): boolean => {
    if (u === v) return false;
    const lo = Math.min(u, v);
    const hi = Math.max(u, v);
    const key = lo * nodeCount + hi;
    if (edgeKeys.has(key)) return false;
    edgeKeys.add(key);
    degrees[lo] = (degrees[lo] ?? 0) + 1;
    degrees[hi] = (degrees[hi] ?? 0) + 1;
    edges.push({
      id: `se-${edges.length}`,
      source: `sn-${lo}`,
      target: `sn-${hi}`,
      weight,
      meta: { isCrossCluster },
    });
    return true;
  };

  // 1. Spanning chain inside every cluster to guarantee high local connectivity
  for (let c = 0; c < clusterCount; c += 1) {
    const members = clusterMembers[c];
    if (!members || members.length < 2) continue;
    for (let i = 0; i < members.length - 1 && edges.length < edgeCount; i += 1) {
      const u = members[i];
      const v = members[i + 1];
      if (u !== undefined && v !== undefined) {
        tryAddEdge(u, v, 2 + Math.floor(rand() * 4), false);
      }
    }
  }

  // 2. Ring bridges connecting adjacent clusters so the network stays connected
  for (let c = 0; c < clusterCount && edges.length < edgeCount; c += 1) {
    const u = clusterMembers[c]?.[0];
    const v = clusterMembers[(c + 1) % clusterCount]?.[0];
    if (u !== undefined && v !== undefined) {
      tryAddEdge(u, v, 1 + Math.floor(rand() * 3), true);
    }
  }

  // 3. Fill remaining edges: 78% intra-cluster (preferential hub bias), 22% cross-cluster shortcuts
  let guard = 0;
  const maxAttempts = edgeCount * 6;
  while (edges.length < edgeCount && guard < maxAttempts) {
    guard += 1;
    const isCross = rand() < 0.22 && clusterCount > 1;
    if (!isCross) {
      const c = Math.floor(rand() * clusterCount);
      const members = clusterMembers[c];
      if (!members || members.length < 2) continue;
      // Bias one endpoint toward low-index cluster hubs
      const idxA =
        rand() < 0.35
          ? Math.floor(rand() * Math.min(8, members.length))
          : Math.floor(rand() * members.length);
      const idxB = Math.floor(rand() * members.length);
      const u = members[idxA];
      const v = members[idxB];
      if (u !== undefined && v !== undefined) {
        tryAddEdge(u, v, 1 + Math.floor(rand() * 5), false);
      }
    } else {
      const cA = Math.floor(rand() * clusterCount);
      const cB = (cA + 1 + Math.floor(rand() * (clusterCount - 1))) % clusterCount;
      const mA = clusterMembers[cA];
      const mB = clusterMembers[cB];
      if (!mA || !mB || mA.length === 0 || mB.length === 0) continue;
      const u = mA[Math.floor(rand() * mA.length)];
      const v = mB[Math.floor(rand() * mB.length)];
      if (u !== undefined && v !== undefined) {
        tryAddEdge(u, v, 1 + Math.floor(rand() * 2), true);
      }
    }
  }

  const nodes: ForceNodeInput<SyntheticForceNodeMeta>[] = new Array(nodeCount);
  for (let i = 0; i < nodeCount; i += 1) {
    const deg = degrees[i] ?? 0;
    const cIdx = nodeCluster[i] ?? 0;
    const isHub = i < clusterCount * 2;
    nodes[i] = {
      id: `sn-${i}`,
      clusterId: `sc-${cIdx}`,
      radius: computeDegreeNodeRadius(deg, isHub ? 1.4 : 0),
      isCenterAnchor: i === 0,
      meta: {
        label: `N-${String(i).padStart(4, "0")}`,
        clusterIndex: cIdx,
        degree: deg,
        isHub,
      },
    };
  }

  return { nodes, edges };
}

export interface SyntheticTimelineLaneMeta {
  readonly code: string;
  readonly group: number;
}

export interface SyntheticTimelineColumnMeta {
  readonly index: number;
}

export interface SyntheticTimelineEdgeMeta {
  readonly entityId: string;
  readonly label: string;
  readonly isHighlighted: boolean;
  readonly magnitude: number;
}

export interface SyntheticTimelineGraphOptions {
  readonly laneCount: number;
  readonly columnCount: number;
  readonly edgeCount: number;
  readonly seed?: number;
}

/**
 * Generates a deterministic multi-column swimlane TimelineGraph for
 * 1,000 -> 30,000+ Bezier curve stress testing with zero domain dependencies.
 */
export function generateSyntheticTimelineGraph(
  options: SyntheticTimelineGraphOptions,
): TimelineGraphData<
  SyntheticTimelineLaneMeta,
  SyntheticTimelineColumnMeta,
  SyntheticTimelineEdgeMeta
> {
  const laneCount = Math.max(2, Math.floor(options.laneCount));
  const columnCount = Math.max(1, Math.floor(options.columnCount));
  const edgeCount = Math.max(1, Math.floor(options.edgeCount));
  const rand = createSeededRng(options.seed ?? 20260402);

  const lanes: TimelineLaneInput<SyntheticTimelineLaneMeta>[] = [];
  for (let i = 0; i < laneCount; i += 1) {
    lanes.push({
      id: `lane-${i}`,
      meta: {
        code: `L${String(i + 1).padStart(2, "0")}`,
        group: i % 5,
      },
    });
  }

  const columns: TimelineColumnInput<SyntheticTimelineColumnMeta>[] = [];
  for (let i = 0; i < columnCount; i += 1) {
    columns.push({
      id: `col-${i}`,
      label: `W${String(i + 1).padStart(2, "0")}`,
      meta: { index: i },
    });
  }

  const entityPoolSize = Math.max(24, Math.floor(edgeCount / 3));
  const edges: TimelineEdgeInput<SyntheticTimelineEdgeMeta>[] = [];
  for (let i = 0; i < edgeCount; i += 1) {
    const colIdx = i % columnCount;
    const fromIdx = Math.floor(rand() * laneCount);
    // Bias 65% of arcs toward nearby lanes + 35% long cross-lane leaps
    let toIdx =
      rand() < 0.65
        ? (fromIdx + 1 + Math.floor(rand() * Math.min(4, laneCount - 1))) % laneCount
        : Math.floor(rand() * laneCount);
    if (toIdx === fromIdx) {
      toIdx = (fromIdx + 1) % laneCount;
    }
    const isHighlighted = rand() < 0.03;
    const entityNum = Math.floor(rand() * entityPoolSize);
    const magnitude = Math.round((10 + rand() * 990) * (isHighlighted ? 3 : 1));
    edges.push({
      id: `te-${i}`,
      fromLaneId: `lane-${fromIdx}`,
      toLaneId: `lane-${toIdx}`,
      columnId: `col-${colIdx}`,
      intraColumnFraction: 0.1 + rand() * 0.8,
      crossingWeight: isHighlighted ? 3 : 1,
      sortKey: `${String(colIdx).padStart(3, "0")}-${String(i).padStart(6, "0")}`,
      meta: {
        entityId: `ent-${entityNum}`,
        label: `E${entityNum}`,
        isHighlighted,
        magnitude,
      },
    });
  }

  return { lanes, columns, edges };
}
