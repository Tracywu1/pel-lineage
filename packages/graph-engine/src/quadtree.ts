export interface Rect2D {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface QuadtreeOptions {
  /** Maximum items stored in a leaf before subdividing (default: 8) */
  maxObjects?: number;
  /** Maximum subdivision depth to prevent stack overflow on coincident points (default: 8) */
  maxDepth?: number;
}

interface QuadtreeEntry<T> {
  bounds: Rect2D;
  item: T;
}

interface QuadNode<T> {
  bounds: Rect2D;
  midX: number;
  midY: number;
  depth: number;
  entries: QuadtreeEntry<T>[];
  children: [QuadNode<T>, QuadNode<T>, QuadNode<T>, QuadNode<T>] | null;
}

export function rectsIntersect(a: Rect2D, b: Rect2D): boolean {
  return !(a.maxX < b.minX || a.minX > b.maxX || a.maxY < b.minY || a.minY > b.maxY);
}

export function rectContainsRect(outer: Rect2D, inner: Rect2D): boolean {
  return (
    inner.minX >= outer.minX &&
    inner.maxX <= outer.maxX &&
    inner.minY >= outer.minY &&
    inner.maxY <= outer.maxY
  );
}

export function expandRect(rect: Rect2D, padding: number): Rect2D {
  return {
    minX: rect.minX - padding,
    minY: rect.minY - padding,
    maxX: rect.maxX + padding,
    maxY: rect.maxY + padding,
  };
}

function createNode<T>(bounds: Rect2D, depth: number): QuadNode<T> {
  return {
    bounds,
    midX: (bounds.minX + bounds.maxX) * 0.5,
    midY: (bounds.minY + bounds.maxY) * 0.5,
    depth,
    entries: [],
    children: null,
  };
}

/**
 * Determines which single child quadrant fully contains `rect`.
 * Returns -1 when `rect` crosses a split axis so the entry remains in the parent node,
 * guaranteeing zero duplicate query results and safe handling of elongated curve AABBs.
 */
function getEnclosingChildIndex(node: QuadNode<unknown>, rect: Rect2D): number {
  const fitsTop = rect.maxY <= node.midY;
  const fitsBottom = rect.minY >= node.midY;
  const fitsLeft = rect.maxX <= node.midX;
  const fitsRight = rect.minX >= node.midX;

  if (fitsTop && fitsLeft) {
    return 0; // Top-Left
  }
  if (fitsTop && fitsRight) {
    return 1; // Top-Right
  }
  if (fitsBottom && fitsLeft) {
    return 2; // Bottom-Left
  }
  if (fitsBottom && fitsRight) {
    return 3; // Bottom-Right
  }
  return -1;
}

/**
 * Pure framework-agnostic generic 2D Quadtree spatial index.
 * Powers both Viewport Culling (world-space edges/nodes) and Label Collision Avoidance (screen-space AABBs).
 */
export class Quadtree<T> {
  public readonly bounds: Rect2D;
  public readonly maxObjects: number;
  public readonly maxDepth: number;

  private root: QuadNode<T>;
  private count = 0;

  constructor(bounds: Rect2D, options?: QuadtreeOptions) {
    if (bounds.maxX < bounds.minX || bounds.maxY < bounds.minY) {
      throw new RangeError("Invalid Quadtree bounds: max must be >= min");
    }
    this.bounds = { ...bounds };
    this.maxObjects = Math.max(1, options?.maxObjects ?? 8);
    this.maxDepth = Math.max(0, options?.maxDepth ?? 8);
    this.root = createNode<T>(this.bounds, 0);
  }

  public get size(): number {
    return this.count;
  }

  public clear(): void {
    this.root = createNode<T>(this.bounds, 0);
    this.count = 0;
  }

  public insert(bounds: Rect2D, item: T): boolean {
    if (!rectsIntersect(this.bounds, bounds)) {
      return false;
    }
    this.insertIntoNode(this.root, { bounds, item });
    this.count += 1;
    return true;
  }

  public query(range: Rect2D, out: T[] = []): T[] {
    if (!rectsIntersect(this.bounds, range)) {
      return out;
    }
    this.queryNode(this.root, range, out);
    return out;
  }

  /**
   * Short-circuiting collision test used by Label Collision Avoidance.
   * Returns true immediately upon finding the first intersecting AABB without allocating an array.
   */
  public hasIntersection(range: Rect2D): boolean {
    if (!rectsIntersect(this.bounds, range)) {
      return false;
    }
    return this.nodeHasIntersection(this.root, range);
  }

  private subdivide(node: QuadNode<T>): void {
    const { minX, minY, maxX, maxY } = node.bounds;
    const { midX, midY } = node;
    const nextDepth = node.depth + 1;

    node.children = [
      createNode<T>({ minX, minY, maxX: midX, maxY: midY }, nextDepth),
      createNode<T>({ minX: midX, minY, maxX, maxY: midY }, nextDepth),
      createNode<T>({ minX, minY: midY, maxX: midX, maxY }, nextDepth),
      createNode<T>({ minX: midX, minY: midY, maxX, maxY }, nextDepth),
    ];
  }

  private insertIntoNode(node: QuadNode<T>, entry: QuadtreeEntry<T>): void {
    if (node.children !== null) {
      const childIdx = getEnclosingChildIndex(node, entry.bounds);
      if (childIdx !== -1) {
        const child = node.children[childIdx];
        if (child) {
          this.insertIntoNode(child, entry);
          return;
        }
      }
      node.entries.push(entry);
      return;
    }

    node.entries.push(entry);

    if (node.entries.length > this.maxObjects && node.depth < this.maxDepth) {
      // Avoid pointless subdivision if the node region has collapsed to zero area
      if (
        node.bounds.maxX - node.bounds.minX <= 1e-6 ||
        node.bounds.maxY - node.bounds.minY <= 1e-6
      ) {
        return;
      }

      this.subdivide(node);
      const children = node.children;
      if (!children) {
        return;
      }

      const retained: QuadtreeEntry<T>[] = [];
      for (let i = 0; i < node.entries.length; i += 1) {
        const existing = node.entries[i];
        if (!existing) {
          continue;
        }
        const childIdx = getEnclosingChildIndex(node, existing.bounds);
        if (childIdx !== -1) {
          const child = children[childIdx];
          if (child) {
            this.insertIntoNode(child, existing);
            continue;
          }
        }
        retained.push(existing);
      }
      node.entries = retained;
    }
  }

  private queryNode(node: QuadNode<T>, range: Rect2D, out: T[]): void {
    for (let i = 0; i < node.entries.length; i += 1) {
      const entry = node.entries[i];
      if (entry && rectsIntersect(entry.bounds, range)) {
        out.push(entry.item);
      }
    }

    const children = node.children;
    if (!children) {
      return;
    }

    for (let i = 0; i < 4; i += 1) {
      const child = children[i];
      if (child && rectsIntersect(child.bounds, range)) {
        this.queryNode(child, range, out);
      }
    }
  }

  private nodeHasIntersection(node: QuadNode<T>, range: Rect2D): boolean {
    for (let i = 0; i < node.entries.length; i += 1) {
      const entry = node.entries[i];
      if (entry && rectsIntersect(entry.bounds, range)) {
        return true;
      }
    }

    const children = node.children;
    if (!children) {
      return false;
    }

    for (let i = 0; i < 4; i += 1) {
      const child = children[i];
      if (child && rectsIntersect(child.bounds, range)) {
        if (this.nodeHasIntersection(child, range)) {
          return true;
        }
      }
    }

    return false;
  }
}

export interface LabelOffsetSlot {
  dx: number;
  dy: number;
}

export interface LabelCandidate<TMeta = unknown> {
  id: string;
  /** Screen-space anchor X (center of label by default) */
  anchorX: number;
  /** Screen-space anchor Y (center of label by default) */
  anchorY: number;
  width: number;
  height: number;
  /** Higher priority labels are placed first */
  priority: number;
  /** Optional collision margin in pixels around the label box (default: 3) */
  padding?: number;
  /** Optional candidate screen offsets to try when the primary position collides */
  offsets?: readonly LabelOffsetSlot[];
  meta: TMeta;
}

export interface PlacedLabel<TMeta = unknown> {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  bounds: Rect2D;
  priority: number;
  offsetIndex: number;
  meta: TMeta;
}

export interface LabelPlacementResult<TMeta = unknown> {
  placed: PlacedLabel<TMeta>[];
  skippedCount: number;
}

const DEFAULT_LABEL_OFFSETS: readonly LabelOffsetSlot[] = [
  { dx: 0, dy: 0 },
  { dx: 0, dy: -24 },
  { dx: 0, dy: 24 },
  { dx: 36, dy: -24 },
  { dx: -36, dy: -24 },
  { dx: 0, dy: -48 },
  { dx: 0, dy: 48 },
];

/**
 * Priority-ordered screen-space label collision avoidance backed by Quadtree<Rect2D>.
 * Guarantees zero overlapping placed label AABBs at any zoom level.
 */
export function resolveLabelPlacements<TMeta>(
  candidates: readonly LabelCandidate<TMeta>[],
  viewportBounds: Rect2D,
  options?: QuadtreeOptions,
): LabelPlacementResult<TMeta> {
  if (candidates.length === 0) {
    return { placed: [], skippedCount: 0 };
  }

  // Deterministic descending priority sort (fast lexicographic tie-break instead of ICU localeCompare)
  const ordered = [...candidates].sort((a, b) => {
    if (b.priority !== a.priority) {
      return b.priority - a.priority;
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  const tree = new Quadtree<Rect2D>(viewportBounds, {
    maxObjects: options?.maxObjects ?? 8,
    maxDepth: options?.maxDepth ?? 7,
  });

  const placed: PlacedLabel<TMeta>[] = [];
  let skippedCount = 0;

  for (let i = 0; i < ordered.length; i += 1) {
    const candidate = ordered[i];
    if (!candidate) {
      continue;
    }

    const padding = candidate.padding ?? 3;
    const offsets = candidate.offsets ?? DEFAULT_LABEL_OFFSETS;
    let didPlace = false;

    for (let slotIdx = 0; slotIdx < offsets.length; slotIdx += 1) {
      const slot = offsets[slotIdx];
      if (!slot) {
        continue;
      }

      const x = candidate.anchorX - candidate.width * 0.5 + slot.dx;
      const y = candidate.anchorY - candidate.height * 0.5 + slot.dy;
      const box: Rect2D = {
        minX: x,
        minY: y,
        maxX: x + candidate.width,
        maxY: y + candidate.height,
      };

      if (!rectContainsRect(viewportBounds, box)) {
        continue;
      }

      const paddedBox = padding > 0 ? expandRect(box, padding) : box;
      if (tree.hasIntersection(paddedBox)) {
        continue;
      }

      tree.insert(box, box);
      placed.push({
        id: candidate.id,
        x,
        y,
        width: candidate.width,
        height: candidate.height,
        bounds: box,
        priority: candidate.priority,
        offsetIndex: slotIdx,
        meta: candidate.meta,
      });
      didPlace = true;
      break;
    }

    if (!didPlace) {
      skippedCount += 1;
    }
  }

  return { placed, skippedCount };
}
