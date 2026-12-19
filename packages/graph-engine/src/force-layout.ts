import type { WorldBounds } from "./camera.js";

export interface ForceSimulationNodeInput {
  id: string;
  primaryFranchiseId: string | null;
  teammateCount: number;
  topBidCount?: number;
}

export interface ForceSimulationEdgeInput {
  source: string;
  target: string;
  sharedSeasonsCount: number;
}

export interface ForceSimulationOptions {
  /** Negative Coulomb charge strength (default: -420) */
  chargeStrength?: number;
  /** Barnes-Hut opening angle threshold (default: 0.78) */
  theta?: number;
  /** Base Hooke spring rest distance in world units (default: 108) */
  linkDistance?: number;
  /** Base Hooke spring stiffness (default: 0.22) */
  linkStrength?: number;
  /** Weak centering gravity pull toward (0, 0) (default: 0.024) */
  centerStrength?: number;
  /** Gentle club-constellation anchor pull keeping dynasties visually coherent (default: 0.055) */
  clusterStrength?: number;
  /** Extra world-space padding around colliding node circles (default: 11) */
  collisionPadding?: number;
  /** Initial annealing temperature alpha (default: 1.0) */
  alpha?: number;
  /** Convergence threshold below which simulation sleeps (default: 0.004) */
  alphaMin?: number;
  /** Exponential annealing decay per tick (default: 0.022) */
  alphaDecay?: number;
  /** Velocity damping factor in [0, 1) (default: 0.42) */
  velocityDecay?: number;
  /** Max displacement per tick to preserve numerical stability (default: 42) */
  maxSpeed?: number;
  /** Optional featured player ID anchored at the constellation center (0, 0) */
  centerNodeId?: string | null;
}

/** Featured player anchored at the enlarged C-position in the Teammate Relationship Graph (青稚) */
export const FEATURED_CENTER_PLAYER_ID = "p_qzz_754a3056";

interface IndexedEdge {
  sourceIdx: number;
  targetIdx: number;
  sharedSeasonsCount: number;
  restLength: number;
  stiffness: number;
}

interface BarnesHutNode {
  minX: number;
  minY: number;
  size: number;
  mass: number;
  cx: number;
  cy: number;
  pointIndex: number; // >= 0 for single-body leaf, -1 for internal/multi-body
  children:
    | [BarnesHutNode | null, BarnesHutNode | null, BarnesHutNode | null, BarnesHutNode | null]
    | null;
}

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const MIN_DIST_SQ = 16; // Softening radius^2 = 4^2 to prevent infinite Coulomb spikes
const MAX_BH_DEPTH = 14;

/**
 * Deterministic visual node radius (in world px) shared by ForceSimulation collision
 * avoidance and TeammateCanvasRenderer.
 */
export function computeTeammateNodeRadius(teammateCount: number, topBidCount = 0): number {
  const degreeRadius = 4.6 + Math.sqrt(Math.max(0, teammateCount)) * 1.45;
  const marqueeBonus = topBidCount > 0 ? 1.2 : 0;
  return Math.min(13.5, degreeRadius + marqueeBonus);
}

function hashStringDeterministic(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function createBhNode(minX: number, minY: number, size: number): BarnesHutNode {
  return {
    minX,
    minY,
    size,
    mass: 0,
    cx: 0,
    cy: 0,
    pointIndex: -1,
    children: null,
  };
}

function getQuadrantIndex(node: BarnesHutNode, x: number, y: number): 0 | 1 | 2 | 3 {
  const half = node.size * 0.5;
  const right = x >= node.minX + half;
  const bottom = y >= node.minY + half;
  if (!bottom && !right) {
    return 0;
  }
  if (!bottom && right) {
    return 1;
  }
  if (bottom && !right) {
    return 2;
  }
  return 3;
}

function createChildBhNode(parent: BarnesHutNode, q: 0 | 1 | 2 | 3): BarnesHutNode {
  const half = parent.size * 0.5;
  const minX = q === 1 || q === 3 ? parent.minX + half : parent.minX;
  const minY = q === 2 || q === 3 ? parent.minY + half : parent.minY;
  return createBhNode(minX, minY, half);
}

function insertBhBody(
  node: BarnesHutNode,
  idx: number,
  x: number,
  y: number,
  mass: number,
  xs: Float64Array,
  ys: Float64Array,
  masses: Float64Array,
  depth: number,
): void {
  if (node.mass === 0) {
    node.mass = mass;
    node.cx = x;
    node.cy = y;
    node.pointIndex = idx;
    return;
  }

  // Update center of mass incrementally
  const totalMass = node.mass + mass;
  node.cx = (node.cx * node.mass + x * mass) / totalMass;
  node.cy = (node.cy * node.mass + y * mass) / totalMass;
  node.mass = totalMass;

  if (depth >= MAX_BH_DEPTH || node.size <= 1e-3) {
    node.pointIndex = -1;
    return;
  }

  if (node.children === null) {
    node.children = [null, null, null, null];
    const existingIdx = node.pointIndex;
    node.pointIndex = -1;
    if (existingIdx >= 0) {
      const ex = xs[existingIdx] ?? 0;
      const ey = ys[existingIdx] ?? 0;
      const em = masses[existingIdx] ?? 1;
      const eq = getQuadrantIndex(node, ex, ey);
      let child = node.children[eq];
      if (!child) {
        child = createChildBhNode(node, eq);
        node.children[eq] = child;
      }
      insertBhBody(child, existingIdx, ex, ey, em, xs, ys, masses, depth + 1);
    }
  }

  const q = getQuadrantIndex(node, x, y);
  let child = node.children[q];
  if (!child) {
    child = createChildBhNode(node, q);
    node.children[q] = child;
  }
  insertBhBody(child, idx, x, y, mass, xs, ys, masses, depth + 1);
}

/**
 * Pure TypeScript deterministic force-directed layout simulation.
 * Runs identically in Node.js (Vitest/benchmarks) and browser Web Workers.
 *
 * Forces:
 *  1. Barnes-Hut Quadtree Coulomb repulsion (O(N log N))
 *  2. Shared-season-weighted Hooke spring attraction along co-stint edges
 *  3. Weak centering gravity toward (0, 0)
 *  4. Circle-radius collision avoidance
 */
export class ForceSimulation {
  public readonly nodeCount: number;
  public readonly edgeCount: number;

  private readonly nodeIds: string[];
  private readonly nodeIndexById: Map<string, number>;
  private readonly edges: IndexedEdge[];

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
    nodes: readonly ForceSimulationNodeInput[],
    edges: readonly ForceSimulationEdgeInput[],
    options?: ForceSimulationOptions,
  ) {
    this.nodeCount = nodes.length;
    this.chargeStrength = options?.chargeStrength ?? -420;
    const theta = options?.theta ?? 0.78;
    this.thetaSq = theta * theta;
    const baseLinkDistance = options?.linkDistance ?? 108;
    const baseLinkStrength = options?.linkStrength ?? 0.22;
    this.centerStrength = options?.centerStrength ?? 0.024;
    this.clusterStrength = options?.clusterStrength ?? 0.055;
    this.collisionPadding = options?.collisionPadding ?? 11;
    this.alpha = options?.alpha ?? 1.0;
    this.alphaMin = options?.alphaMin ?? 0.004;
    this.alphaDecay = options?.alphaDecay ?? 0.022;
    this.velocityDecay = options?.velocityDecay ?? 0.42;
    this.maxSpeed = options?.maxSpeed ?? 42;
    const centerNodeId =
      options?.centerNodeId === undefined ? FEATURED_CENTER_PLAYER_ID : options.centerNodeId;

    this.nodeIds = new Array<string>(this.nodeCount);
    this.nodeIndexById = new Map<string, number>();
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

    // Deterministic franchise sector clustering for initial placement
    const franchiseOrder: string[] = [];
    const franchiseSet = new Set<string>();
    let resolvedCenterIdx = -1;
    for (let i = 0; i < nodes.length; i += 1) {
      const node = nodes[i];
      if (!node) {
        continue;
      }
      this.nodeIds[i] = node.id;
      this.nodeIndexById.set(node.id, i);
      const isCenterFeatured = centerNodeId !== null && node.id === centerNodeId;
      if (isCenterFeatured) {
        resolvedCenterIdx = i;
      }
      const baseRadius = computeTeammateNodeRadius(node.teammateCount, node.topBidCount ?? 0);
      this.radii[i] = isCenterFeatured ? Math.max(baseRadius * 2.1, 28) : baseRadius;
      this.masses[i] = isCenterFeatured
        ? 3.4
        : 1 + Math.min(2.2, Math.sqrt(Math.max(1, node.teammateCount)) * 0.25);

      const sectorKey = node.primaryFranchiseId ?? "__free_agent__";
      if (!franchiseSet.has(sectorKey)) {
        franchiseSet.add(sectorKey);
        franchiseOrder.push(sectorKey);
      }
    }
    this.centerNodeIndex = resolvedCenterIdx;
    franchiseOrder.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

    const sectorIndexByFranchise = new Map<string, number>();
    for (let i = 0; i < franchiseOrder.length; i += 1) {
      const key = franchiseOrder[i];
      if (key !== undefined) {
        sectorIndexByFranchise.set(key, i);
      }
    }

    const sectorCount = Math.max(1, franchiseOrder.length);
    const sectorRingRadius =
      sectorCount <= 1 ? 0 : Math.max(210, Math.sqrt(Math.max(1, this.nodeCount)) * 26);
    const countInSector = new Int32Array(sectorCount);

    for (let i = 0; i < nodes.length; i += 1) {
      const node = nodes[i];
      if (!node) {
        continue;
      }
      if (i === this.centerNodeIndex) {
        this.hasClusterAnchor[i] = 1;
        this.anchorX[i] = 0;
        this.anchorY[i] = 0;
        this.x[i] = 0;
        this.y[i] = 0;
        continue;
      }

      const sectorKey = node.primaryFranchiseId ?? "__free_agent__";
      const sectorIdx = sectorIndexByFranchise.get(sectorKey) ?? 0;
      const localOrder = countInSector[sectorIdx] ?? 0;
      countInSector[sectorIdx] = localOrder + 1;

      const sectorAngle = (sectorIdx / sectorCount) * Math.PI * 2;
      const centerX = Math.cos(sectorAngle) * sectorRingRadius;
      const centerY = Math.sin(sectorAngle) * sectorRingRadius;

      if (node.primaryFranchiseId && sectorCount > 1) {
        this.hasClusterAnchor[i] = 1;
        this.anchorX[i] = centerX;
        this.anchorY[i] = centerY;
      }

      // Golden-angle spiral inside each club sector with deterministic hash jitter
      const hash = hashStringDeterministic(node.id);
      const localRadius = 18 + Math.sqrt(localOrder + 1) * 18;
      const localAngle = localOrder * GOLDEN_ANGLE + ((hash % 360) * Math.PI) / 1800;

      this.x[i] = centerX + Math.cos(localAngle) * localRadius;
      this.y[i] = centerY + Math.sin(localAngle) * localRadius;
    }

    // Pre-index edges with sharedSeasonsCount-weighted Hooke parameters
    // 1-season transient edges pull softly so distinct club dynasties do not collapse into a hairball
    const indexedEdges: IndexedEdge[] = [];
    for (let i = 0; i < edges.length; i += 1) {
      const e = edges[i];
      if (!e) {
        continue;
      }
      const sIdx = this.nodeIndexById.get(e.source);
      const tIdx = this.nodeIndexById.get(e.target);
      if (sIdx === undefined || tIdx === undefined || sIdx === tIdx) {
        continue;
      }
      const shared = Math.max(1, e.sharedSeasonsCount);
      const weightBoost = shared === 1 ? 0.45 : 1 + 0.34 * Math.log2(1 + shared);
      const restLength =
        shared === 1
          ? Math.max(92, baseLinkDistance * 1.12)
          : Math.max(38, baseLinkDistance / (1 + 0.16 * Math.min(shared - 1, 7)));
      const stiffness = Math.min(0.85, baseLinkStrength * weightBoost);
      indexedEdges.push({
        sourceIdx: sIdx,
        targetIdx: tIdx,
        sharedSeasonsCount: shared,
        restLength,
        stiffness,
      });
    }
    this.edges = indexedEdges;
    this.edgeCount = indexedEdges.length;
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

  /**
   * Pins a node at world coordinates (wx, wy) during interactive dragging and keeps
   * the simulation warm so connected teammates dynamically follow.
   */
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

  /**
   * Total kinetic energy (0.5 * sum(vx^2 + vy^2)), useful for convergence verification.
   */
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
   * Exports packed world coordinates [x0, y0, x1, y1, ...] into a Float32Array
   * ready for zero-copy Transferable transfer across Web Worker boundaries.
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

  /**
   * Runs `steps` physics ticks and returns the remaining `alpha`.
   */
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

  private stepOnce(): void {
    // 1. Decay annealing temperature
    this.alpha += (this.alphaTarget - this.alpha) * this.alphaDecay;
    const alpha = this.alpha;

    // 2. Coulomb repulsion via Barnes-Hut quadtree
    this.applyCoulombRepulsion(alpha);

    // 3. Shared-season-weighted Hooke spring attraction
    this.applySpringAttraction(alpha);

    // 4. Weak centering gravity
    this.applyCenterGravity(alpha);

    // 5. Integrate velocities with damping & clamping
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

    // 6. Circle-radius collision avoidance
    this.applyCollisionAvoidance();
  }

  private applyCoulombRepulsion(alpha: number): void {
    const n = this.nodeCount;
    const charge = this.chargeStrength * alpha;

    // For tiny graphs, exact pairwise is faster than allocating a tree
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

    // Build Barnes-Hut root covering all bodies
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
    const root = createBhNode(minX - 2, minY - 2, span);

    for (let i = 0; i < n; i += 1) {
      insertBhBody(
        root,
        i,
        this.x[i] ?? 0,
        this.y[i] ?? 0,
        this.masses[i] ?? 1,
        this.x,
        this.y,
        this.masses,
        0,
      );
    }

    const thetaSq = this.thetaSq;
    for (let i = 0; i < n; i += 1) {
      if (this.pinned[i] === 1) {
        continue;
      }
      this.accumulateBhForce(root, i, this.x[i] ?? 0, this.y[i] ?? 0, charge, thetaSq);
    }
  }

  private accumulateBhForce(
    node: BarnesHutNode,
    idx: number,
    px: number,
    py: number,
    charge: number,
    thetaSq: number,
  ): void {
    if (node.mass === 0) {
      return;
    }
    if (node.children === null && node.pointIndex === idx) {
      return;
    }

    let dx = node.cx - px;
    let dy = node.cy - py;
    let distSq = dx * dx + dy * dy;

    if (node.children === null || (node.size * node.size) / Math.max(distSq, 1) < thetaSq) {
      if (distSq < 1e-4) {
        dx = (idx % 2 === 0 ? 1 : -1) * 0.5;
        dy = (idx % 3 === 0 ? 1 : -1) * 0.5;
        distSq = dx * dx + dy * dy;
      }
      const softenedSq = distSq + MIN_DIST_SQ;
      const factor = (charge * node.mass) / softenedSq;
      this.vx[idx] = (this.vx[idx] ?? 0) + dx * factor;
      this.vy[idx] = (this.vy[idx] ?? 0) + dy * factor;
      return;
    }

    for (let q = 0; q < 4; q += 1) {
      const child = node.children[q];
      if (child) {
        this.accumulateBhForce(child, idx, px, py, charge, thetaSq);
      }
    }
  }

  private applySpringAttraction(alpha: number): void {
    for (let i = 0; i < this.edges.length; i += 1) {
      const edge = this.edges[i];
      if (!edge) {
        continue;
      }
      const s = edge.sourceIdx;
      const t = edge.targetIdx;

      let dx = (this.x[t] ?? 0) - (this.x[s] ?? 0);
      let dy = (this.y[t] ?? 0) - (this.y[s] ?? 0);
      let dist = Math.hypot(dx, dy);
      if (dist < 1e-4) {
        dx = 0.5;
        dy = 0.5;
        dist = Math.SQRT1_2;
      }

      const displacement = ((dist - edge.restLength) / dist) * alpha * edge.stiffness;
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
        // Keep featured C-position player firmly anchored near the visual center (0, 0)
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

  /**
   * Spatial-hash-accelerated circle-radius collision avoidance preventing visual node overlap.
   */
  private applyCollisionAvoidance(): void {
    const n = this.nodeCount;
    if (n <= 1) {
      return;
    }

    const pad = this.collisionPadding;
    const cellSize = (13.5 + pad) * 2.2;
    const invCell = 1 / cellSize;
    const grid = new Map<string, number[]>();

    for (let i = 0; i < n; i += 1) {
      const gx = Math.floor((this.x[i] ?? 0) * invCell);
      const gy = Math.floor((this.y[i] ?? 0) * invCell);
      const key = `${gx},${gy}`;
      let bucket = grid.get(key);
      if (!bucket) {
        bucket = [];
        grid.set(key, bucket);
      }
      bucket.push(i);
    }

    for (let i = 0; i < n; i += 1) {
      const xi = this.x[i] ?? 0;
      const yi = this.y[i] ?? 0;
      const ri = (this.radii[i] ?? 6) + pad * 0.5;
      const gx = Math.floor(xi * invCell);
      const gy = Math.floor(yi * invCell);

      for (let ox = -1; ox <= 1; ox += 1) {
        for (let oy = -1; oy <= 1; oy += 1) {
          const bucket = grid.get(`${gx + ox},${gy + oy}`);
          if (!bucket) {
            continue;
          }
          for (let k = 0; k < bucket.length; k += 1) {
            const j = bucket[k];
            if (j === undefined || j <= i) {
              continue;
            }
            const xj = this.x[j] ?? 0;
            const yj = this.y[j] ?? 0;
            const rj = (this.radii[j] ?? 6) + pad * 0.5;
            const minDist = ri + rj;
            let dx = xj - xi;
            let dy = yj - yi;
            const distSq = dx * dx + dy * dy;

            if (distSq >= minDist * minDist) {
              continue;
            }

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
      }
    }
  }
}
