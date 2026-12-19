import type { WorldBounds } from "./camera.js";

export interface ForceSimulationNodeInput {
  readonly id: string;
  readonly clusterId?: string | null;
  readonly radius?: number;
  readonly mass?: number;
  readonly degree?: number;
  readonly isCenterAnchor?: boolean;
}

export interface ForceSimulationEdgeInput {
  readonly source: string;
  readonly target: string;
  readonly weight: number;
  readonly restLength?: number;
  readonly stiffness?: number;
}

export interface ForceSimulationOptions {
  /** Negative Coulomb charge strength (default: -420) */
  readonly chargeStrength?: number;
  /** Barnes-Hut opening angle threshold (default: 0.78) */
  readonly theta?: number;
  /** Base Hooke spring rest distance in world units (default: 108) */
  readonly linkDistance?: number;
  /** Base Hooke spring stiffness (default: 0.22) */
  readonly linkStrength?: number;
  /** Weak centering gravity pull toward (0, 0) (default: 0.024) */
  readonly centerStrength?: number;
  /** Gentle cluster-sector anchor pull keeping communities coherent (default: 0.055) */
  readonly clusterStrength?: number;
  /** Extra world-space padding around colliding node circles (default: 11) */
  readonly collisionPadding?: number;
  /** Initial annealing temperature alpha (default: 1.0) */
  readonly alpha?: number;
  /** Convergence threshold below which simulation sleeps (default: 0.004) */
  readonly alphaMin?: number;
  /** Exponential annealing decay per tick (default: 0.022) */
  readonly alphaDecay?: number;
  /** Velocity damping factor in [0, 1) (default: 0.42) */
  readonly velocityDecay?: number;
  /** Max displacement per tick to preserve numerical stability (default: 42) */
  readonly maxSpeed?: number;
  /** Optional node ID anchored at the constellation center (0, 0) */
  readonly centerNodeId?: string | null;
}

/**
 * Packed flat TypedArray representation of a force graph suitable for zero-copy
 * Transferable initialization across Web Worker boundaries (zero JS object cloning).
 */
export interface PackedForceGraphBuffers {
  readonly nodeCount: number;
  readonly edgeCount: number;
  readonly clusterCount: number;
  readonly centerNodeIndex: number;
  readonly nodeRadii: Float32Array;
  readonly nodeMasses: Float32Array;
  /** Cluster sector index [0..clusterCount-1], or -1 for unclustered */
  readonly nodeClusterIndices: Int32Array;
  /** Deterministic per-node hash seed for reproducible spiral jitter */
  readonly nodeHashSeeds: Uint32Array;
  readonly edgeSources: Uint32Array;
  readonly edgeTargets: Uint32Array;
  readonly edgeRestLengths: Float32Array;
  readonly edgeStiffnesses: Float32Array;
}

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const MIN_DIST_SQ = 16;
const MAX_BH_DEPTH = 14;
const UNCLUSTERED_SECTOR_KEY = "__unclustered__";

/**
 * Deterministic visual node radius helper (world px) from node degree and optional bonus.
 */
export function computeDegreeNodeRadius(degree: number, bonus = 0): number {
  const degreeRadius = 4.6 + Math.sqrt(Math.max(0, degree)) * 1.45;
  return Math.min(13.5, degreeRadius + bonus);
}

export function hashStringDeterministic(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Packs node/edge arrays into flat TypedArrays for instant zero-copy Worker handoff.
 */
export function packForceGraphBuffers(
  nodes: readonly ForceSimulationNodeInput[],
  edges: readonly ForceSimulationEdgeInput[],
  options?: Pick<ForceSimulationOptions, "linkDistance" | "linkStrength" | "centerNodeId">,
): PackedForceGraphBuffers {
  const nodeCount = nodes.length;
  const baseLinkDistance = options?.linkDistance ?? 108;
  const baseLinkStrength = options?.linkStrength ?? 0.22;
  const centerNodeId = options?.centerNodeId ?? null;

  const nodeIndexById = new Map<string, number>();
  const clusterOrder: string[] = [];
  const clusterSet = new Set<string>();

  const nodeRadii = new Float32Array(nodeCount);
  const nodeMasses = new Float32Array(nodeCount);
  const nodeClusterIndices = new Int32Array(nodeCount);
  const nodeHashSeeds = new Uint32Array(nodeCount);
  let centerNodeIndex = -1;

  for (let i = 0; i < nodeCount; i += 1) {
    const node = nodes[i];
    if (!node) {
      continue;
    }
    nodeIndexById.set(node.id, i);
    const isCenter =
      Boolean(node.isCenterAnchor) || (centerNodeId !== null && node.id === centerNodeId);
    if (isCenter && centerNodeIndex === -1) {
      centerNodeIndex = i;
    }
    const baseRadius = node.radius ?? computeDegreeNodeRadius(node.degree ?? 0);
    nodeRadii[i] = isCenter ? Math.max(baseRadius * 2.1, 28) : baseRadius;
    nodeMasses[i] =
      node.mass ??
      (isCenter ? 3.4 : 1 + Math.min(2.2, Math.sqrt(Math.max(1, node.degree ?? 1)) * 0.25));
    nodeHashSeeds[i] = hashStringDeterministic(node.id);

    const key = node.clusterId ?? UNCLUSTERED_SECTOR_KEY;
    if (!clusterSet.has(key)) {
      clusterSet.add(key);
      clusterOrder.push(key);
    }
  }

  clusterOrder.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const sectorIndexByCluster = new Map<string, number>();
  for (let i = 0; i < clusterOrder.length; i += 1) {
    const key = clusterOrder[i];
    if (key !== undefined) {
      sectorIndexByCluster.set(key, i);
    }
  }

  for (let i = 0; i < nodeCount; i += 1) {
    const node = nodes[i];
    if (!node?.clusterId) {
      nodeClusterIndices[i] = -(sectorIndexByCluster.get(UNCLUSTERED_SECTOR_KEY) ?? 0) - 1;
      continue;
    }
    nodeClusterIndices[i] = sectorIndexByCluster.get(node.clusterId) ?? 0;
  }

  // Filter & precompute edge spring parameters
  const validSources: number[] = [];
  const validTargets: number[] = [];
  const validRestLengths: number[] = [];
  const validStiffnesses: number[] = [];

  for (let i = 0; i < edges.length; i += 1) {
    const e = edges[i];
    if (!e) {
      continue;
    }
    const sIdx = nodeIndexById.get(e.source);
    const tIdx = nodeIndexById.get(e.target);
    if (sIdx === undefined || tIdx === undefined || sIdx === tIdx) {
      continue;
    }
    const weight = Math.max(1, e.weight);
    const weightBoost = weight === 1 ? 0.45 : 1 + 0.34 * Math.log2(1 + weight);
    const restLength =
      e.restLength ??
      (weight === 1
        ? Math.max(92, baseLinkDistance * 1.12)
        : Math.max(38, baseLinkDistance / (1 + 0.16 * Math.min(weight - 1, 7))));
    const stiffness = e.stiffness ?? Math.min(0.85, baseLinkStrength * weightBoost);
    validSources.push(sIdx);
    validTargets.push(tIdx);
    validRestLengths.push(restLength);
    validStiffnesses.push(stiffness);
  }

  const edgeCount = validSources.length;
  return {
    nodeCount,
    edgeCount,
    clusterCount: Math.max(1, clusterOrder.length),
    centerNodeIndex,
    nodeRadii,
    nodeMasses,
    nodeClusterIndices,
    nodeHashSeeds,
    edgeSources: Uint32Array.from(validSources),
    edgeTargets: Uint32Array.from(validTargets),
    edgeRestLengths: Float32Array.from(validRestLengths),
    edgeStiffnesses: Float32Array.from(validStiffnesses),
  };
}

/**
 * Pure TypeScript deterministic force-directed layout simulation.
 * Hot-path zero-allocation architecture:
 *  1. Flat Structure-of-Arrays (SoA) Barnes-Hut Quadtree in reusable TypedArrays (O(N log N))
 *  2. Flat TypedArray Hooke spring attraction
 *  3. Weak centering & cluster-sector anchor gravity
 *  4. Zero-allocation numeric open-addressed spatial hash for circle-radius collision avoidance
 */
export class ForceSimulation {
  public readonly nodeCount: number;
  public readonly edgeCount: number;

  private readonly nodeIndexById: Map<string, number>;
  private readonly edgeSources: Uint32Array;
  private readonly edgeTargets: Uint32Array;
  private readonly edgeRestLengths: Float32Array;
  private readonly edgeStiffnesses: Float32Array;

  private readonly x: Float64Array;
  private readonly y: Float64Array;
  private readonly vx: Float64Array;
  private readonly vy: Float64Array;
  private readonly radii: Float64Array;
  private readonly masses: Float64Array;
  private readonly pinned: Uint8Array;
  private readonly fx: Float64Array;
  private readonly fy: Float64Array;
  private readonly hasClusterAnchor: Uint8Array;
  private readonly anchorX: Float64Array;
  private readonly anchorY: Float64Array;

  // Flat SoA Barnes-Hut Quadtree buffers (reused across ticks, 0 object allocations)
  private bhCapacity: number;
  private bhCount = 0;
  private bhMinX: Float64Array;
  private bhMinY: Float64Array;
  private bhSize: Float64Array;
  private bhMass: Float64Array;
  private bhCx: Float64Array;
  private bhCy: Float64Array;
  private bhPointIdx: Int32Array;
  private bhHasChildren: Uint8Array;
  private bhChildren: Int32Array; // 4 ints per BH node, -1 = null
  private bhStack: Int32Array;

  // Zero-allocation numeric spatial hash buffers for collision avoidance
  private readonly hashMask: number;
  private readonly hashKeys: Int32Array;
  private readonly hashStamps: Int32Array;
  private readonly hashHeads: Int32Array;
  private readonly hashNext: Int32Array;
  private hashCurrentStamp = 0;
  private readonly maxNodeRadius: number;

  private readonly chargeStrength: number;
  private readonly thetaSq: number;
  private readonly centerStrength: number;
  private readonly clusterStrength: number;
  private readonly collisionPadding: number;
  private readonly alphaMin: number;
  private readonly alphaDecay: number;
  private readonly velocityDecay: number;
  private readonly maxSpeed: number;
  private readonly centerNodeIndex: number;

  private alpha: number;
  private alphaTarget = 0;
  private tickCount = 0;

  constructor(
    nodesOrPacked: readonly ForceSimulationNodeInput[] | PackedForceGraphBuffers,
    edgesOrOptions?: readonly ForceSimulationEdgeInput[] | ForceSimulationOptions,
    maybeOptions?: ForceSimulationOptions,
  ) {
    let packed: PackedForceGraphBuffers;
    let options: ForceSimulationOptions | undefined;
    this.nodeIndexById = new Map<string, number>();

    if (Array.isArray(nodesOrPacked)) {
      const nodes = nodesOrPacked as readonly ForceSimulationNodeInput[];
      const edges = Array.isArray(edgesOrOptions)
        ? (edgesOrOptions as readonly ForceSimulationEdgeInput[])
        : [];
      options = maybeOptions;
      for (let i = 0; i < nodes.length; i += 1) {
        const n = nodes[i];
        if (n) {
          this.nodeIndexById.set(n.id, i);
        }
      }
      packed = packForceGraphBuffers(nodes, edges, options);
    } else {
      packed = nodesOrPacked as PackedForceGraphBuffers;
      options = (Array.isArray(edgesOrOptions) ? maybeOptions : edgesOrOptions) as
        | ForceSimulationOptions
        | undefined;
    }

    this.nodeCount = packed.nodeCount;
    this.edgeCount = packed.edgeCount;
    this.edgeSources = packed.edgeSources;
    this.edgeTargets = packed.edgeTargets;
    this.edgeRestLengths = packed.edgeRestLengths;
    this.edgeStiffnesses = packed.edgeStiffnesses;

    this.chargeStrength = options?.chargeStrength ?? -420;
    const theta = options?.theta ?? 0.78;
    this.thetaSq = theta * theta;
    this.centerStrength = options?.centerStrength ?? 0.024;
    this.clusterStrength = options?.clusterStrength ?? 0.055;
    this.collisionPadding = options?.collisionPadding ?? 11;
    this.alpha = options?.alpha ?? 1.0;
    this.alphaMin = options?.alphaMin ?? 0.004;
    this.alphaDecay = options?.alphaDecay ?? 0.022;
    this.velocityDecay = options?.velocityDecay ?? 0.42;
    this.maxSpeed = options?.maxSpeed ?? 42;
    this.centerNodeIndex = packed.centerNodeIndex;

    this.x = new Float64Array(this.nodeCount);
    this.y = new Float64Array(this.nodeCount);
    this.vx = new Float64Array(this.nodeCount);
    this.vy = new Float64Array(this.nodeCount);
    this.radii = new Float64Array(this.nodeCount);
    this.masses = new Float64Array(this.nodeCount);
    this.pinned = new Uint8Array(this.nodeCount);
    this.fx = new Float64Array(this.nodeCount);
    this.fy = new Float64Array(this.nodeCount);
    this.hasClusterAnchor = new Uint8Array(this.nodeCount);
    this.anchorX = new Float64Array(this.nodeCount);
    this.anchorY = new Float64Array(this.nodeCount);

    let maxR = 13.5;
    for (let i = 0; i < this.nodeCount; i += 1) {
      const r = packed.nodeRadii[i] ?? 6;
      this.radii[i] = r;
      if (r > maxR) maxR = r;
      this.masses[i] = packed.nodeMasses[i] ?? 1;
    }
    this.maxNodeRadius = maxR;

    // Deterministic cluster-sector golden-angle initial placement
    const sectorCount = Math.max(1, packed.clusterCount);
    const sectorRingRadius =
      sectorCount <= 1 ? 0 : Math.max(210, Math.sqrt(Math.max(1, this.nodeCount)) * 26);
    const countInSector = new Int32Array(sectorCount);

    for (let i = 0; i < this.nodeCount; i += 1) {
      if (i === this.centerNodeIndex) {
        this.hasClusterAnchor[i] = 1;
        this.anchorX[i] = 0;
        this.anchorY[i] = 0;
        this.x[i] = 0;
        this.y[i] = 0;
        continue;
      }

      const rawCluster = packed.nodeClusterIndices[i] ?? -1;
      const hasCluster = rawCluster >= 0;
      const sectorIdx = hasCluster
        ? rawCluster % sectorCount
        : Math.abs(-rawCluster - 1) % sectorCount;
      const localOrder = countInSector[sectorIdx] ?? 0;
      countInSector[sectorIdx] = localOrder + 1;

      const sectorAngle = (sectorIdx / sectorCount) * Math.PI * 2;
      const centerX = Math.cos(sectorAngle) * sectorRingRadius;
      const centerY = Math.sin(sectorAngle) * sectorRingRadius;

      if (hasCluster && sectorCount > 1) {
        this.hasClusterAnchor[i] = 1;
        this.anchorX[i] = centerX;
        this.anchorY[i] = centerY;
      }

      const hash = packed.nodeHashSeeds[i] ?? i;
      const localRadius = 18 + Math.sqrt(localOrder + 1) * 18;
      const localAngle = localOrder * GOLDEN_ANGLE + ((hash % 360) * Math.PI) / 1800;

      this.x[i] = centerX + Math.cos(localAngle) * localRadius;
      this.y[i] = centerY + Math.sin(localAngle) * localRadius;
    }

    // Pre-allocate flat Barnes-Hut pool
    this.bhCapacity = Math.max(64, this.nodeCount * 4);
    this.bhMinX = new Float64Array(this.bhCapacity);
    this.bhMinY = new Float64Array(this.bhCapacity);
    this.bhSize = new Float64Array(this.bhCapacity);
    this.bhMass = new Float64Array(this.bhCapacity);
    this.bhCx = new Float64Array(this.bhCapacity);
    this.bhCy = new Float64Array(this.bhCapacity);
    this.bhPointIdx = new Int32Array(this.bhCapacity);
    this.bhHasChildren = new Uint8Array(this.bhCapacity);
    this.bhChildren = new Int32Array(this.bhCapacity * 4);
    this.bhStack = new Int32Array(Math.max(128, MAX_BH_DEPTH * 8));

    // Power-of-two spatial hash table size >= 2 * nodeCount
    let tableSize = 64;
    while (tableSize < this.nodeCount * 2 + 16) {
      tableSize <<= 1;
    }
    this.hashMask = tableSize - 1;
    this.hashKeys = new Int32Array(tableSize);
    this.hashStamps = new Int32Array(tableSize);
    this.hashHeads = new Int32Array(tableSize);
    this.hashNext = new Int32Array(Math.max(1, this.nodeCount));
  }

  public static fromPackedBuffers(
    packed: PackedForceGraphBuffers,
    options?: ForceSimulationOptions,
  ): ForceSimulation {
    return new ForceSimulation(packed, options);
  }

  public getAlpha(): number {
    return this.alpha;
  }

  public getTickCount(): number {
    return this.tickCount;
  }

  public isSettled(): boolean {
    if (this.nodeCount <= 1) {
      return true;
    }
    return this.alpha < this.alphaMin && this.alphaTarget < this.alphaMin;
  }

  public getNodeIndex(id: string): number {
    return this.nodeIndexById.get(id) ?? -1;
  }

  public getNodePosition(index: number): { x: number; y: number } | null {
    if (index < 0 || index >= this.nodeCount) {
      return null;
    }
    return {
      x: this.x[index] ?? 0,
      y: this.y[index] ?? 0,
    };
  }

  public getNodeRadius(index: number): number {
    if (index < 0 || index >= this.nodeCount) {
      return 6;
    }
    return this.radii[index] ?? 6;
  }

  public reheat(nextAlpha = 0.45): void {
    const clamped = Math.max(this.alphaMin * 2, Math.min(1.0, nextAlpha));
    if (clamped > this.alpha) {
      this.alpha = clamped;
    }
  }

  public pin(index: number, wx: number, wy: number): void {
    if (index < 0 || index >= this.nodeCount) {
      return;
    }
    if (!Number.isFinite(wx) || !Number.isFinite(wy)) {
      return;
    }
    this.pinned[index] = 1;
    this.fx[index] = wx;
    this.fy[index] = wy;
    this.x[index] = wx;
    this.y[index] = wy;
    this.vx[index] = 0;
    this.vy[index] = 0;
    this.alphaTarget = 0.08;
    if (this.alpha < 0.1) {
      this.alpha = 0.1;
    }
  }

  public unpin(index: number): void {
    if (index < 0 || index >= this.nodeCount) {
      return;
    }
    this.pinned[index] = 0;
    let anyPinned = false;
    for (let i = 0; i < this.nodeCount; i += 1) {
      if (this.pinned[i] === 1) {
        anyPinned = true;
        break;
      }
    }
    if (!anyPinned) {
      this.alphaTarget = 0;
      if (this.alpha < 0.12) {
        this.alpha = 0.12;
      }
    }
  }

  public getKineticEnergy(): number {
    let sum = 0;
    for (let i = 0; i < this.nodeCount; i += 1) {
      const vx = this.vx[i] ?? 0;
      const vy = this.vy[i] ?? 0;
      sum += 0.5 * (vx * vx + vy * vy);
    }
    return sum;
  }

  public getBounds(padding = 40): WorldBounds {
    if (this.nodeCount === 0) {
      return { minX: -200, minY: -200, maxX: 200, maxY: 200 };
    }
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < this.nodeCount; i += 1) {
      const px = this.x[i] ?? 0;
      const py = this.y[i] ?? 0;
      const r = this.radii[i] ?? 6;
      if (px - r < minX) minX = px - r;
      if (py - r < minY) minY = py - r;
      if (px + r > maxX) maxX = px + r;
      if (py + r > maxY) maxY = py + r;
    }
    return {
      minX: minX - padding,
      minY: minY - padding,
      maxX: maxX + padding,
      maxY: maxY + padding,
    };
  }

  /**
   * Exports packed world coordinates [x0, y0, x1, y1, ...] directly into `target`
   * (zero allocations when `target` is a recycled double-buffer Float32Array).
   */
  public exportPositions(target?: Float32Array): Float32Array {
    const out =
      target && target.length === this.nodeCount * 2
        ? target
        : new Float32Array(this.nodeCount * 2);
    for (let i = 0; i < this.nodeCount; i += 1) {
      out[i * 2] = this.x[i] ?? 0;
      out[i * 2 + 1] = this.y[i] ?? 0;
    }
    return out;
  }

  public tick(steps = 1): number {
    if (this.nodeCount <= 1) {
      this.alpha = 0;
      return 0;
    }

    const iterations = Math.max(1, Math.floor(steps));
    for (let s = 0; s < iterations; s += 1) {
      if (this.isSettled()) {
        break;
      }
      this.stepOnce();
      this.tickCount += 1;
    }
    return this.alpha;
  }

  private ensureBhCapacity(required: number): void {
    if (required <= this.bhCapacity) {
      return;
    }
    let nextCap = this.bhCapacity;
    while (nextCap < required) {
      nextCap <<= 1;
    }
    const growF64 = (src: Float64Array): Float64Array => {
      const dst = new Float64Array(nextCap);
      dst.set(src);
      return dst;
    };
    const growI32 = (src: Int32Array, scale = 1): Int32Array => {
      const dst = new Int32Array(nextCap * scale);
      dst.set(src);
      return dst;
    };
    const growU8 = (src: Uint8Array): Uint8Array => {
      const dst = new Uint8Array(nextCap);
      dst.set(src);
      return dst;
    };

    this.bhMinX = growF64(this.bhMinX);
    this.bhMinY = growF64(this.bhMinY);
    this.bhSize = growF64(this.bhSize);
    this.bhMass = growF64(this.bhMass);
    this.bhCx = growF64(this.bhCx);
    this.bhCy = growF64(this.bhCy);
    this.bhPointIdx = growI32(this.bhPointIdx);
    this.bhHasChildren = growU8(this.bhHasChildren);
    this.bhChildren = growI32(this.bhChildren, 4);
    this.bhCapacity = nextCap;
  }

  private allocBhNode(minX: number, minY: number, size: number): number {
    const id = this.bhCount;
    if (id >= this.bhCapacity) {
      this.ensureBhCapacity(id + 1);
    }
    this.bhCount = id + 1;
    this.bhMinX[id] = minX;
    this.bhMinY[id] = minY;
    this.bhSize[id] = size;
    this.bhMass[id] = 0;
    this.bhCx[id] = 0;
    this.bhCy[id] = 0;
    this.bhPointIdx[id] = -1;
    this.bhHasChildren[id] = 0;
    const base = id * 4;
    this.bhChildren[base] = -1;
    this.bhChildren[base + 1] = -1;
    this.bhChildren[base + 2] = -1;
    this.bhChildren[base + 3] = -1;
    return id;
  }

  private getOrCreateBhChild(parentId: number, q: number): number {
    const slot = parentId * 4 + q;
    const existing = this.bhChildren[slot] ?? -1;
    if (existing !== -1) {
      return existing;
    }
    const half = (this.bhSize[parentId] ?? 0) * 0.5;
    const pMinX = this.bhMinX[parentId] ?? 0;
    const pMinY = this.bhMinY[parentId] ?? 0;
    const minX = q === 1 || q === 3 ? pMinX + half : pMinX;
    const minY = q === 2 || q === 3 ? pMinY + half : pMinY;
    const childId = this.allocBhNode(minX, minY, half);
    this.bhChildren[slot] = childId;
    return childId;
  }

  private insertBhBody(
    rootId: number,
    bodyIdx: number,
    bx: number,
    by: number,
    bmass: number,
  ): void {
    let nodeId = rootId;
    let depth = 0;

    while (true) {
      const currentMass = this.bhMass[nodeId] ?? 0;
      if (currentMass === 0) {
        this.bhMass[nodeId] = bmass;
        this.bhCx[nodeId] = bx;
        this.bhCy[nodeId] = by;
        this.bhPointIdx[nodeId] = bodyIdx;
        return;
      }

      const totalMass = currentMass + bmass;
      this.bhCx[nodeId] = ((this.bhCx[nodeId] ?? 0) * currentMass + bx * bmass) / totalMass;
      this.bhCy[nodeId] = ((this.bhCy[nodeId] ?? 0) * currentMass + by * bmass) / totalMass;
      this.bhMass[nodeId] = totalMass;

      const size = this.bhSize[nodeId] ?? 0;
      if (depth >= MAX_BH_DEPTH || size <= 1e-3) {
        this.bhPointIdx[nodeId] = -1;
        return;
      }

      const half = size * 0.5;
      const midX = (this.bhMinX[nodeId] ?? 0) + half;
      const midY = (this.bhMinY[nodeId] ?? 0) + half;

      if (this.bhHasChildren[nodeId] === 0) {
        this.bhHasChildren[nodeId] = 1;
        const existingIdx = this.bhPointIdx[nodeId] ?? -1;
        this.bhPointIdx[nodeId] = -1;
        if (existingIdx >= 0) {
          const ex = this.x[existingIdx] ?? 0;
          const ey = this.y[existingIdx] ?? 0;
          const em = this.masses[existingIdx] ?? 1;
          const eq = (ey >= midY ? 2 : 0) | (ex >= midX ? 1 : 0);
          const existingChild = this.getOrCreateBhChild(nodeId, eq);
          // Re-insert displaced leaf directly (shallow recursion only on leaf split)
          this.insertBhBodyAtDepth(existingChild, existingIdx, ex, ey, em, depth + 1);
        }
      }

      const q = (by >= midY ? 2 : 0) | (bx >= midX ? 1 : 0);
      nodeId = this.getOrCreateBhChild(nodeId, q);
      depth += 1;
    }
  }

  private insertBhBodyAtDepth(
    startNodeId: number,
    bodyIdx: number,
    bx: number,
    by: number,
    bmass: number,
    startDepth: number,
  ): void {
    let nodeId = startNodeId;
    let depth = startDepth;

    while (true) {
      const currentMass = this.bhMass[nodeId] ?? 0;
      if (currentMass === 0) {
        this.bhMass[nodeId] = bmass;
        this.bhCx[nodeId] = bx;
        this.bhCy[nodeId] = by;
        this.bhPointIdx[nodeId] = bodyIdx;
        return;
      }

      const totalMass = currentMass + bmass;
      this.bhCx[nodeId] = ((this.bhCx[nodeId] ?? 0) * currentMass + bx * bmass) / totalMass;
      this.bhCy[nodeId] = ((this.bhCy[nodeId] ?? 0) * currentMass + by * bmass) / totalMass;
      this.bhMass[nodeId] = totalMass;

      const size = this.bhSize[nodeId] ?? 0;
      if (depth >= MAX_BH_DEPTH || size <= 1e-3) {
        this.bhPointIdx[nodeId] = -1;
        return;
      }

      const half = size * 0.5;
      const midX = (this.bhMinX[nodeId] ?? 0) + half;
      const midY = (this.bhMinY[nodeId] ?? 0) + half;

      if (this.bhHasChildren[nodeId] === 0) {
        this.bhHasChildren[nodeId] = 1;
        const existingIdx = this.bhPointIdx[nodeId] ?? -1;
        this.bhPointIdx[nodeId] = -1;
        if (existingIdx >= 0) {
          const ex = this.x[existingIdx] ?? 0;
          const ey = this.y[existingIdx] ?? 0;
          const em = this.masses[existingIdx] ?? 1;
          const eq = (ey >= midY ? 2 : 0) | (ex >= midX ? 1 : 0);
          const existingChild = this.getOrCreateBhChild(nodeId, eq);
          this.insertBhBodyAtDepth(existingChild, existingIdx, ex, ey, em, depth + 1);
        }
      }

      const q = (by >= midY ? 2 : 0) | (bx >= midX ? 1 : 0);
      nodeId = this.getOrCreateBhChild(nodeId, q);
      depth += 1;
    }
  }

  private stepOnce(): void {
    this.alpha += (this.alphaTarget - this.alpha) * this.alphaDecay;
    const alpha = this.alpha;

    this.applyCoulombRepulsion(alpha);
    this.applySpringAttraction(alpha);
    this.applyCenterGravity(alpha);

    const damp = 1 - this.velocityDecay;
    const maxSpeedSq = this.maxSpeed * this.maxSpeed;
    for (let i = 0; i < this.nodeCount; i += 1) {
      if (this.pinned[i] === 1) {
        this.x[i] = this.fx[i] ?? 0;
        this.y[i] = this.fy[i] ?? 0;
        this.vx[i] = 0;
        this.vy[i] = 0;
        continue;
      }

      let vx = (this.vx[i] ?? 0) * damp;
      let vy = (this.vy[i] ?? 0) * damp;

      const speedSq = vx * vx + vy * vy;
      if (speedSq > maxSpeedSq) {
        const scale = this.maxSpeed / Math.sqrt(speedSq);
        vx *= scale;
        vy *= scale;
      }

      const nx = (this.x[i] ?? 0) + vx;
      const ny = (this.y[i] ?? 0) + vy;

      this.vx[i] = Number.isFinite(vx) ? vx : 0;
      this.vy[i] = Number.isFinite(vy) ? vy : 0;
      this.x[i] = Number.isFinite(nx) ? nx : 0;
      this.y[i] = Number.isFinite(ny) ? ny : 0;
    }

    this.applyCollisionAvoidance();
  }

  private applyCoulombRepulsion(alpha: number): void {
    const n = this.nodeCount;
    const charge = this.chargeStrength * alpha;

    if (n <= 40) {
      for (let i = 0; i < n; i += 1) {
        const xi = this.x[i] ?? 0;
        const yi = this.y[i] ?? 0;
        const mi = this.masses[i] ?? 1;
        for (let j = i + 1; j < n; j += 1) {
          let dx = (this.x[j] ?? 0) - xi;
          let dy = (this.y[j] ?? 0) - yi;
          let distSq = dx * dx + dy * dy;
          if (distSq < 1e-4) {
            dx = ((i + j) % 2 === 0 ? 1 : -1) * 0.5;
            dy = (i % 2 === 0 ? 1 : -1) * 0.5;
            distSq = dx * dx + dy * dy;
          }
          const softenedSq = distSq + MIN_DIST_SQ;
          const mj = this.masses[j] ?? 1;
          const factor = (charge * mi * mj) / softenedSq;
          const fx = dx * factor;
          const fy = dy * factor;

          this.vx[i] = (this.vx[i] ?? 0) + fx;
          this.vy[i] = (this.vy[i] ?? 0) + fy;
          this.vx[j] = (this.vx[j] ?? 0) - fx;
          this.vy[j] = (this.vy[j] ?? 0) - fy;
        }
      }
      return;
    }

    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < n; i += 1) {
      const px = this.x[i] ?? 0;
      const py = this.y[i] ?? 0;
      if (px < minX) minX = px;
      if (py < minY) minY = py;
      if (px > maxX) maxX = px;
      if (py > maxY) maxY = py;
    }

    const span = Math.max(10, maxX - minX, maxY - minY) + 4;
    this.bhCount = 0;
    const rootId = this.allocBhNode(minX - 2, minY - 2, span);

    for (let i = 0; i < n; i += 1) {
      this.insertBhBody(rootId, i, this.x[i] ?? 0, this.y[i] ?? 0, this.masses[i] ?? 1);
    }

    const thetaSq = this.thetaSq;
    const stack = this.bhStack;

    for (let i = 0; i < n; i += 1) {
      if (this.pinned[i] === 1) {
        continue;
      }
      const px = this.x[i] ?? 0;
      const py = this.y[i] ?? 0;
      let accVx = 0;
      let accVy = 0;

      let sp = 0;
      stack[sp] = rootId;
      sp += 1;

      while (sp > 0) {
        sp -= 1;
        const nodeId = stack[sp] ?? -1;
        if (nodeId < 0) {
          continue;
        }
        const mass = this.bhMass[nodeId] ?? 0;
        if (mass === 0) {
          continue;
        }
        const hasChildren = this.bhHasChildren[nodeId] === 1;
        if (!hasChildren && this.bhPointIdx[nodeId] === i) {
          continue;
        }

        let dx = (this.bhCx[nodeId] ?? 0) - px;
        let dy = (this.bhCy[nodeId] ?? 0) - py;
        let distSq = dx * dx + dy * dy;
        const size = this.bhSize[nodeId] ?? 0;

        if (!hasChildren || (size * size) / Math.max(distSq, 1) < thetaSq) {
          if (distSq < 1e-4) {
            dx = (i % 2 === 0 ? 1 : -1) * 0.5;
            dy = (i % 3 === 0 ? 1 : -1) * 0.5;
            distSq = dx * dx + dy * dy;
          }
          const softenedSq = distSq + MIN_DIST_SQ;
          const factor = (charge * mass) / softenedSq;
          accVx += dx * factor;
          accVy += dy * factor;
        } else {
          const base = nodeId * 4;
          for (let q = 0; q < 4; q += 1) {
            const childId = this.bhChildren[base + q] ?? -1;
            if (childId !== -1) {
              stack[sp] = childId;
              sp += 1;
            }
          }
        }
      }

      this.vx[i] = (this.vx[i] ?? 0) + accVx;
      this.vy[i] = (this.vy[i] ?? 0) + accVy;
    }
  }

  private applySpringAttraction(alpha: number): void {
    const sources = this.edgeSources;
    const targets = this.edgeTargets;
    const restLengths = this.edgeRestLengths;
    const stiffnesses = this.edgeStiffnesses;
    const count = this.edgeCount;

    for (let i = 0; i < count; i += 1) {
      const s = sources[i] ?? 0;
      const t = targets[i] ?? 0;

      let dx = (this.x[t] ?? 0) - (this.x[s] ?? 0);
      let dy = (this.y[t] ?? 0) - (this.y[s] ?? 0);
      let dist = Math.hypot(dx, dy);
      if (dist < 1e-4) {
        dx = 0.5;
        dy = 0.5;
        dist = Math.SQRT1_2;
      }

      const displacement =
        ((dist - (restLengths[i] ?? 100)) / dist) * alpha * (stiffnesses[i] ?? 0.2);
      const fx = dx * displacement;
      const fy = dy * displacement;

      if (this.pinned[s] === 0) {
        this.vx[s] = (this.vx[s] ?? 0) + fx * 0.5;
        this.vy[s] = (this.vy[s] ?? 0) + fy * 0.5;
      }
      if (this.pinned[t] === 0) {
        this.vx[t] = (this.vx[t] ?? 0) - fx * 0.5;
        this.vy[t] = (this.vy[t] ?? 0) - fy * 0.5;
      }
    }
  }

  private applyCenterGravity(alpha: number): void {
    const centerK = this.centerStrength * alpha;
    const clusterK = this.clusterStrength * alpha;
    for (let i = 0; i < this.nodeCount; i += 1) {
      if (this.pinned[i] === 1) {
        continue;
      }
      const px = this.x[i] ?? 0;
      const py = this.y[i] ?? 0;
      if (i === this.centerNodeIndex) {
        const cPull = Math.min(0.65, 0.34 * Math.max(alpha, 0.15));
        this.vx[i] = (this.vx[i] ?? 0) - px * cPull;
        this.vy[i] = (this.vy[i] ?? 0) - py * cPull;
        continue;
      }
      let dvx = -px * centerK;
      let dvy = -py * centerK;
      if (this.hasClusterAnchor[i] === 1) {
        dvx += ((this.anchorX[i] ?? 0) - px) * clusterK;
        dvy += ((this.anchorY[i] ?? 0) - py) * clusterK;
      }
      this.vx[i] = (this.vx[i] ?? 0) + dvx;
      this.vy[i] = (this.vy[i] ?? 0) + dvy;
    }
  }

  private findOrInsertHashSlot(key: number, stamp: number): number {
    const mask = this.hashMask;
    let slot = Math.imul(key, 0x9e3779b1) & mask;
    while (this.hashStamps[slot] === stamp) {
      if (this.hashKeys[slot] === key) {
        return slot;
      }
      slot = (slot + 1) & mask;
    }
    this.hashStamps[slot] = stamp;
    this.hashKeys[slot] = key;
    this.hashHeads[slot] = -1;
    return slot;
  }

  private lookupHashHead(key: number, stamp: number): number {
    const mask = this.hashMask;
    let slot = Math.imul(key, 0x9e3779b1) & mask;
    while (this.hashStamps[slot] === stamp) {
      if (this.hashKeys[slot] === key) {
        return this.hashHeads[slot] ?? -1;
      }
      slot = (slot + 1) & mask;
    }
    return -1;
  }

  /**
   * Zero-allocation numeric open-addressed spatial hash collision avoidance.
   */
  private applyCollisionAvoidance(): void {
    const n = this.nodeCount;
    if (n <= 1) {
      return;
    }

    const pad = this.collisionPadding;
    const cellSize = (this.maxNodeRadius + pad) * 2.2;
    const invCell = 1 / cellSize;

    // Increment stamp (handle rare 32-bit wrap safely)
    this.hashCurrentStamp += 1;
    if (this.hashCurrentStamp >= 0x7fffffff) {
      this.hashStamps.fill(0);
      this.hashCurrentStamp = 1;
    }
    const stamp = this.hashCurrentStamp;

    for (let i = 0; i < n; i += 1) {
      const gx = Math.floor((this.x[i] ?? 0) * invCell);
      const gy = Math.floor((this.y[i] ?? 0) * invCell);
      const key = ((gx & 0xffff) << 16) | (gy & 0xffff);
      const slot = this.findOrInsertHashSlot(key, stamp);
      this.hashNext[i] = this.hashHeads[slot] ?? -1;
      this.hashHeads[slot] = i;
    }

    for (let i = 0; i < n; i += 1) {
      const xi = this.x[i] ?? 0;
      const yi = this.y[i] ?? 0;
      const ri = (this.radii[i] ?? 6) + pad * 0.5;
      const gx = Math.floor(xi * invCell);
      const gy = Math.floor(yi * invCell);

      for (let ox = -1; ox <= 1; ox += 1) {
        const ngx = (gx + ox) & 0xffff;
        for (let oy = -1; oy <= 1; oy += 1) {
          const key = (ngx << 16) | ((gy + oy) & 0xffff);
          let j = this.lookupHashHead(key, stamp);
          while (j !== -1) {
            if (j > i) {
              const xj = this.x[j] ?? 0;
              const yj = this.y[j] ?? 0;
              const rj = (this.radii[j] ?? 6) + pad * 0.5;
              const minDist = ri + rj;
              let dx = xj - xi;
              let dy = yj - yi;
              const distSq = dx * dx + dy * dy;

              if (distSq < minDist * minDist) {
                let dist = Math.sqrt(distSq);
                if (dist < 1e-4) {
                  dx = 0.5;
                  dy = 0.5;
                  dist = Math.SQRT1_2;
                }

                const overlap = (minDist - dist) * 0.42;
                const ux = (dx / dist) * overlap;
                const uy = (dy / dist) * overlap;

                const iPinned = this.pinned[i] === 1;
                const jPinned = this.pinned[j] === 1;

                if (!iPinned && !jPinned) {
                  this.x[i] = (this.x[i] ?? 0) - ux;
                  this.y[i] = (this.y[i] ?? 0) - uy;
                  this.x[j] = (this.x[j] ?? 0) + ux;
                  this.y[j] = (this.y[j] ?? 0) + uy;
                } else if (!iPinned && jPinned) {
                  this.x[i] = (this.x[i] ?? 0) - ux * 2;
                  this.y[i] = (this.y[i] ?? 0) - uy * 2;
                } else if (iPinned && !jPinned) {
                  this.x[j] = (this.x[j] ?? 0) + ux * 2;
                  this.y[j] = (this.y[j] ?? 0) + uy * 2;
                }
              }
            }
            j = this.hashNext[j] ?? -1;
          }
        }
      }
    }
  }
}
