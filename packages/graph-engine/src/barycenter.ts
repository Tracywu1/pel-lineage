import type { BarycenterOptimizationResult } from "./types.js";

export type { BarycenterOptimizationResult };

export interface CrossingEdgeInput {
  readonly fromLaneId: string | null;
  readonly toLaneId: string | null;
  readonly columnIndex: number;
  /** Optional positive weight multiplier for high-priority arcs (default: 1) */
  readonly weight?: number;
}

export interface BarycenterOptions {
  /** Maximum number of weighted barycenter sweeps (default: 24) */
  readonly maxIterations?: number;
  /** Inertia blend factor [0, 1) to prevent oscillation across sweeps (default: 0.3) */
  readonly damping?: number;
  /** Enable deterministic post-pass sifting / adjacent-swap refinement (default: true) */
  readonly enableRefinement?: boolean;
}

interface IndexedEdge {
  fromIdx: number;
  toIdx: number;
  columnIndex: number;
  weight: number;
}

interface ColumnEdgeBucket {
  edges: Array<{ u: number; v: number }>;
}

/**
 * Exact combinatorial edge crossing counter for multi-column swimlane diagrams.
 *
 * Within each column (disjoint along the horizontal axis), two cross-lane edges
 * e1 = (u1 -> v1) and e2 = (u2 -> v2) cross if and only if:
 *   (pos(u1) - pos(u2)) * (pos(v1) - pos(v2)) < 0
 *
 * Uses a Fenwick Tree (Binary Indexed Tree) per column to achieve O(E log L) exact counting.
 */
export function countEdgeCrossings(
  laneOrder: readonly string[],
  edges: readonly CrossingEdgeInput[],
): number {
  const laneCount = laneOrder.length;
  if (laneCount < 2 || edges.length < 2) {
    return 0;
  }

  const posById = new Map<string, number>();
  for (let i = 0; i < laneCount; i += 1) {
    const id = laneOrder[i];
    if (id !== undefined) {
      posById.set(id, i);
    }
  }

  const byColumn = new Map<number, ColumnEdgeBucket>();
  for (const edge of edges) {
    if (!edge.fromLaneId || !edge.toLaneId) {
      continue;
    }
    const u = posById.get(edge.fromLaneId);
    const v = posById.get(edge.toLaneId);
    if (u === undefined || v === undefined || u === v) {
      continue;
    }
    let bucket = byColumn.get(edge.columnIndex);
    if (!bucket) {
      bucket = { edges: [] };
      byColumn.set(edge.columnIndex, bucket);
    }
    bucket.edges.push({ u, v });
  }

  const bit = new Int32Array(laneCount + 2);
  let totalCrossings = 0;

  for (const bucket of byColumn.values()) {
    const list = bucket.edges;
    if (list.length < 2) {
      continue;
    }

    list.sort((a, b) => (a.u !== b.u ? a.u - b.u : a.v - b.v));

    bit.fill(0);
    let inserted = 0;

    for (let i = 0; i < list.length; i += 1) {
      const item = list[i];
      if (!item) {
        continue;
      }
      const vIdx = item.v + 1;

      let lessOrEqual = 0;
      for (let k = vIdx; k > 0; k -= k & -k) {
        lessOrEqual += bit[k] ?? 0;
      }

      totalCrossings += inserted - lessOrEqual;

      for (let k = vIdx; k <= laneCount; k += k & -k) {
        bit[k] = (bit[k] ?? 0) + 1;
      }
      inserted += 1;
    }
  }

  return totalCrossings;
}

function countCrossingsForPermutation(
  order: readonly number[],
  laneCount: number,
  columnBuckets: readonly IndexedEdge[][],
  posOfLane: Int32Array,
  bit: Int32Array,
): number {
  for (let i = 0; i < laneCount; i += 1) {
    const laneIdx = order[i];
    if (laneIdx !== undefined) {
      posOfLane[laneIdx] = i;
    }
  }

  let totalCrossings = 0;

  for (let b = 0; b < columnBuckets.length; b += 1) {
    const bucket = columnBuckets[b];
    if (!bucket || bucket.length < 2) {
      continue;
    }

    const pairs: Array<{ u: number; v: number }> = [];
    for (let i = 0; i < bucket.length; i += 1) {
      const e = bucket[i];
      if (!e) {
        continue;
      }
      const u = posOfLane[e.fromIdx] ?? 0;
      const v = posOfLane[e.toIdx] ?? 0;
      pairs.push({ u, v });
    }

    pairs.sort((a, bPair) => (a.u !== bPair.u ? a.u - bPair.u : a.v - bPair.v));

    bit.fill(0);
    let inserted = 0;
    for (let i = 0; i < pairs.length; i += 1) {
      const pair = pairs[i];
      if (!pair) {
        continue;
      }
      const vIdx = pair.v + 1;
      let lessOrEqual = 0;
      for (let k = vIdx; k > 0; k -= k & -k) {
        lessOrEqual += bit[k] ?? 0;
      }
      totalCrossings += inserted - lessOrEqual;

      for (let k = vIdx; k <= laneCount; k += k & -k) {
        bit[k] = (bit[k] ?? 0) + 1;
      }
      inserted += 1;
    }
  }

  return totalCrossings;
}

function runBarycenterSweeps(
  seedOrder: readonly number[],
  laneCount: number,
  neighbors: readonly Map<number, number>[],
  columnBuckets: readonly IndexedEdge[][],
  maxIterations: number,
  damping: number,
  posOfLane: Int32Array,
  bit: Int32Array,
): { order: number[]; crossings: number; iterations: number } {
  let currentOrder = [...seedOrder];
  let bestOrder = [...seedOrder];
  let bestCrossings = countCrossingsForPermutation(
    currentOrder,
    laneCount,
    columnBuckets,
    posOfLane,
    bit,
  );
  let iterationsRun = 0;

  const scores = new Float64Array(laneCount);

  for (let iter = 0; iter < maxIterations; iter += 1) {
    iterationsRun += 1;
    for (let pos = 0; pos < laneCount; pos += 1) {
      const laneIdx = currentOrder[pos];
      if (laneIdx !== undefined) {
        posOfLane[laneIdx] = pos;
      }
    }

    const effectiveDamping = iter % 2 === 0 ? 0 : damping;

    for (let laneIdx = 0; laneIdx < laneCount; laneIdx += 1) {
      const currentPos = posOfLane[laneIdx] ?? laneIdx;
      const adj = neighbors[laneIdx];
      if (!adj || adj.size === 0) {
        scores[laneIdx] = currentPos;
        continue;
      }

      let weightedSum = 0;
      let weightTotal = 0;
      for (const [neighborIdx, weight] of adj.entries()) {
        weightedSum += (posOfLane[neighborIdx] ?? neighborIdx) * weight;
        weightTotal += weight;
      }

      const barycenter = weightTotal > 0 ? weightedSum / weightTotal : currentPos;
      scores[laneIdx] = (1 - effectiveDamping) * barycenter + effectiveDamping * currentPos;
    }

    const nextOrder = [...currentOrder].sort((a, b) => {
      const diff = (scores[a] ?? 0) - (scores[b] ?? 0);
      if (Math.abs(diff) > 1e-9) {
        return diff;
      }
      return (posOfLane[a] ?? a) - (posOfLane[b] ?? b);
    });

    const crossings = countCrossingsForPermutation(
      nextOrder,
      laneCount,
      columnBuckets,
      posOfLane,
      bit,
    );
    if (crossings < bestCrossings) {
      bestCrossings = crossings;
      bestOrder = [...nextOrder];
      if (bestCrossings === 0) {
        break;
      }
    }

    let unchanged = true;
    for (let i = 0; i < laneCount; i += 1) {
      if (nextOrder[i] !== currentOrder[i]) {
        unchanged = false;
        break;
      }
    }
    currentOrder = nextOrder;
    if (unchanged && iter >= 2) {
      break;
    }
  }

  return { order: bestOrder, crossings: bestCrossings, iterations: iterationsRun };
}

function buildHubCenteredSeed(
  laneCount: number,
  weightedDegrees: readonly number[],
  neighbors: readonly Map<number, number>[],
): number[] {
  const byDegree = Array.from({ length: laneCount }, (_, i) => i).sort((a, b) => {
    const diff = (weightedDegrees[b] ?? 0) - (weightedDegrees[a] ?? 0);
    return diff !== 0 ? diff : a - b;
  });

  const placed: number[] = [];
  const used = new Uint8Array(laneCount);

  const first = byDegree[0];
  if (first === undefined) {
    return [];
  }
  placed.push(first);
  used[first] = 1;

  while (placed.length < laneCount) {
    let bestCandidate = -1;
    let bestAttraction = -1;
    for (let i = 0; i < byDegree.length; i += 1) {
      const candidate = byDegree[i];
      if (candidate === undefined || used[candidate] === 1) {
        continue;
      }
      const adj = neighbors[candidate];
      let attraction = 0;
      if (adj) {
        for (let j = 0; j < placed.length; j += 1) {
          const p = placed[j];
          if (p !== undefined) {
            attraction += adj.get(p) ?? 0;
          }
        }
      }
      if (attraction > bestAttraction) {
        bestAttraction = attraction;
        bestCandidate = candidate;
      }
    }

    if (bestCandidate === -1) {
      break;
    }

    const adj = neighbors[bestCandidate];
    let leftPull = 0;
    let rightPull = 0;
    const mid = (placed.length - 1) / 2;
    if (adj) {
      for (let pos = 0; pos < placed.length; pos += 1) {
        const p = placed[pos];
        if (p === undefined) {
          continue;
        }
        const w = adj.get(p) ?? 0;
        if (pos <= mid) {
          leftPull += w;
        } else {
          rightPull += w;
        }
      }
    }

    if (leftPull > rightPull) {
      placed.unshift(bestCandidate);
    } else {
      placed.push(bestCandidate);
    }
    used[bestCandidate] = 1;
  }

  return placed;
}

/**
 * Optimizes swimlane ordering using Weighted Barycenter Heuristic sweeps
 * followed by deterministic sifting / adjacent-swap refinement to minimize cross-lane edge crossings.
 */
export function optimizeLaneOrder(
  laneOrder: readonly string[],
  edges: readonly CrossingEdgeInput[],
  options?: BarycenterOptions,
): BarycenterOptimizationResult {
  const originalOrder = [...laneOrder];
  const laneCount = originalOrder.length;
  const maxIterations = Math.max(1, options?.maxIterations ?? 24);
  const damping = Math.max(0, Math.min(0.85, options?.damping ?? 0.3));
  const enableRefinement = options?.enableRefinement ?? true;

  const originalCrossings = countEdgeCrossings(originalOrder, edges);

  if (laneCount < 3 || originalCrossings === 0) {
    return {
      originalOrder,
      optimizedOrder: [...originalOrder],
      originalCrossings,
      optimizedCrossings: originalCrossings,
      reductionCount: 0,
      reductionPercent: 0,
      iterations: 0,
    };
  }

  const indexById = new Map<string, number>();
  for (let i = 0; i < laneCount; i += 1) {
    const id = originalOrder[i];
    if (id !== undefined) {
      indexById.set(id, i);
    }
  }

  const neighbors: Map<number, number>[] = Array.from({ length: laneCount }, () => new Map());
  const weightedDegrees = new Array<number>(laneCount).fill(0);
  const columnMap = new Map<number, IndexedEdge[]>();

  for (const edge of edges) {
    if (!edge.fromLaneId || !edge.toLaneId) {
      continue;
    }
    const fromIdx = indexById.get(edge.fromLaneId);
    const toIdx = indexById.get(edge.toLaneId);
    if (fromIdx === undefined || toIdx === undefined || fromIdx === toIdx) {
      continue;
    }
    const weight = Math.max(0.1, edge.weight ?? 1);
    const fromMap = neighbors[fromIdx];
    const toMap = neighbors[toIdx];
    if (fromMap && toMap) {
      fromMap.set(toIdx, (fromMap.get(toIdx) ?? 0) + weight);
      toMap.set(fromIdx, (toMap.get(fromIdx) ?? 0) + weight);
    }
    weightedDegrees[fromIdx] = (weightedDegrees[fromIdx] ?? 0) + weight;
    weightedDegrees[toIdx] = (weightedDegrees[toIdx] ?? 0) + weight;

    let bucket = columnMap.get(edge.columnIndex);
    if (!bucket) {
      bucket = [];
      columnMap.set(edge.columnIndex, bucket);
    }
    bucket.push({ fromIdx, toIdx, columnIndex: edge.columnIndex, weight });
  }

  const columnBuckets = Array.from(columnMap.values()).filter((b) => b.length >= 2);
  const posOfLane = new Int32Array(laneCount);
  const bit = new Int32Array(laneCount + 2);

  const identitySeed = Array.from({ length: laneCount }, (_, i) => i);
  const sweep1 = runBarycenterSweeps(
    identitySeed,
    laneCount,
    neighbors,
    columnBuckets,
    maxIterations,
    damping,
    posOfLane,
    bit,
  );

  const hubSeed = buildHubCenteredSeed(laneCount, weightedDegrees, neighbors);
  const sweep2 = runBarycenterSweeps(
    hubSeed,
    laneCount,
    neighbors,
    columnBuckets,
    maxIterations,
    damping,
    posOfLane,
    bit,
  );

  const degreeSeed = Array.from({ length: laneCount }, (_, i) => i).sort((a, b) => {
    const diff = (weightedDegrees[b] ?? 0) - (weightedDegrees[a] ?? 0);
    return diff !== 0 ? diff : a - b;
  });
  const sweep3 = runBarycenterSweeps(
    degreeSeed,
    laneCount,
    neighbors,
    columnBuckets,
    maxIterations,
    damping,
    posOfLane,
    bit,
  );

  const reverseSeed = [...identitySeed].reverse();
  const sweep4 = runBarycenterSweeps(
    reverseSeed,
    laneCount,
    neighbors,
    columnBuckets,
    maxIterations,
    damping,
    posOfLane,
    bit,
  );

  const sweeps = [sweep1, sweep2, sweep3, sweep4];
  let bestOrder = identitySeed;
  let bestCrossings = originalCrossings;
  let totalIterations = 0;
  for (let i = 0; i < sweeps.length; i += 1) {
    const sw = sweeps[i];
    if (!sw) {
      continue;
    }
    totalIterations = Math.max(totalIterations, sw.iterations);
    if (sw.crossings < bestCrossings) {
      bestCrossings = sw.crossings;
      bestOrder = sw.order;
    }
  }

  if (enableRefinement && bestCrossings > 0) {
    if (laneCount <= 32) {
      const nodesByDegree = Array.from({ length: laneCount }, (_, i) => i).sort((a, b) => {
        const diff = (weightedDegrees[b] ?? 0) - (weightedDegrees[a] ?? 0);
        return diff !== 0 ? diff : a - b;
      });

      const maxSiftPasses = laneCount <= 24 ? 3 : 2;
      for (let pass = 0; pass < maxSiftPasses; pass += 1) {
        let improvedInPass = false;
        for (let ni = 0; ni < nodesByDegree.length; ni += 1) {
          const node = nodesByDegree[ni];
          if (node === undefined) {
            continue;
          }
          const currentIndex = bestOrder.indexOf(node);
          if (currentIndex === -1) {
            continue;
          }

          const baseWithoutNode = [
            ...bestOrder.slice(0, currentIndex),
            ...bestOrder.slice(currentIndex + 1),
          ];

          let bestPos = currentIndex;
          for (let targetPos = 0; targetPos <= baseWithoutNode.length; targetPos += 1) {
            if (targetPos === currentIndex) {
              continue;
            }
            const candidate = [
              ...baseWithoutNode.slice(0, targetPos),
              node,
              ...baseWithoutNode.slice(targetPos),
            ];
            const crossings = countCrossingsForPermutation(
              candidate,
              laneCount,
              columnBuckets,
              posOfLane,
              bit,
            );
            if (crossings < bestCrossings) {
              bestCrossings = crossings;
              bestPos = targetPos;
              improvedInPass = true;
            }
          }

          if (bestPos !== currentIndex) {
            bestOrder = [
              ...baseWithoutNode.slice(0, bestPos),
              node,
              ...baseWithoutNode.slice(bestPos),
            ];
            if (bestCrossings === 0) {
              break;
            }
          }
        }
        totalIterations += 1;
        if (!improvedInPass || bestCrossings === 0) {
          break;
        }
      }
    } else {
      const maxSwapPasses = 3;
      for (let pass = 0; pass < maxSwapPasses; pass += 1) {
        let improved = false;
        for (let i = 0; i < laneCount - 1; i += 1) {
          const a = bestOrder[i];
          const b = bestOrder[i + 1];
          if (a === undefined || b === undefined) {
            continue;
          }
          bestOrder[i] = b;
          bestOrder[i + 1] = a;
          const crossings = countCrossingsForPermutation(
            bestOrder,
            laneCount,
            columnBuckets,
            posOfLane,
            bit,
          );
          if (crossings < bestCrossings) {
            bestCrossings = crossings;
            improved = true;
          } else {
            bestOrder[i] = a;
            bestOrder[i + 1] = b;
          }
        }
        totalIterations += 1;
        if (!improved || bestCrossings === 0) {
          break;
        }
      }
    }
  }

  const optimizedOrder = bestOrder.map((idx) => originalOrder[idx] ?? "");
  const verifiedOptimizedCrossings = countEdgeCrossings(optimizedOrder, edges);
  const reductionCount = Math.max(0, originalCrossings - verifiedOptimizedCrossings);
  const reductionPercent =
    originalCrossings > 0 ? Number(((reductionCount / originalCrossings) * 100).toFixed(2)) : 0;

  return {
    originalOrder,
    optimizedOrder,
    originalCrossings,
    optimizedCrossings: verifiedOptimizedCrossings,
    reductionCount,
    reductionPercent,
    iterations: totalIterations,
  };
}
