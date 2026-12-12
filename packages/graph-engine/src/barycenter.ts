export interface CrossingEdgeInput {
  fromFranchiseId: string | null;
  toFranchiseId: string | null;
  seasonIndex: number;
  weight?: number;
  isTopBid?: boolean;
}

export interface BarycenterOptions {
  /** Maximum number of weighted barycenter sweeps (default: 24) */
  maxIterations?: number;
  /** Extra weight multiplier for top-bid marquee transfers (default: 3) */
  topBidWeight?: number;
  /** Inertia blend factor [0, 1) to prevent oscillation across sweeps (default: 0.3) */
  damping?: number;
  /** Enable deterministic post-pass sifting / adjacent-swap refinement (default: true) */
  enableRefinement?: boolean;
}

export interface BarycenterOptimizationResult {
  originalOrder: string[];
  optimizedOrder: string[];
  originalCrossings: number;
  optimizedCrossings: number;
  reductionCount: number;
  reductionPercent: number;
  iterations: number;
}

interface IndexedEdge {
  fromIdx: number;
  toIdx: number;
  seasonIndex: number;
  weight: number;
}

interface SeasonEdgeBucket {
  edges: Array<{ u: number; v: number }>;
}

/**
 * Exact combinatorial edge crossing counter for multi-season swimlane diagrams.
 *
 * Within each season column (disjoint along the horizontal time axis), two cross-lane edges
 * e1 = (u1 -> v1) and e2 = (u2 -> v2) cross if and only if:
 *   (pos(u1) - pos(u2)) * (pos(v1) - pos(v2)) < 0
 *
 * Uses a Fenwick Tree (Binary Indexed Tree) per season to achieve O(E log L) exact counting.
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

  const bySeason = new Map<number, SeasonEdgeBucket>();
  for (const edge of edges) {
    if (!edge.fromFranchiseId || !edge.toFranchiseId) {
      continue;
    }
    const u = posById.get(edge.fromFranchiseId);
    const v = posById.get(edge.toFranchiseId);
    if (u === undefined || v === undefined || u === v) {
      continue;
    }
    let bucket = bySeason.get(edge.seasonIndex);
    if (!bucket) {
      bucket = { edges: [] };
      bySeason.set(edge.seasonIndex, bucket);
    }
    bucket.edges.push({ u, v });
  }

  const bit = new Int32Array(laneCount + 2);
  let totalCrossings = 0;

  for (const bucket of bySeason.values()) {
    const list = bucket.edges;
    if (list.length < 2) {
      continue;
    }

    // Sort by u ascending, then v ascending so edges sharing the same u never create false inversions.
    list.sort((a, b) => (a.u !== b.u ? a.u - b.u : a.v - b.v));

    bit.fill(0);
    let inserted = 0;

    for (let i = 0; i < list.length; i += 1) {
      const item = list[i];
      if (!item) {
        continue;
      }
      const vIdx = item.v + 1;

      // Count previously inserted edges with v_prev <= v
      let lessOrEqual = 0;
      for (let k = vIdx; k > 0; k -= k & -k) {
        lessOrEqual += bit[k] ?? 0;
      }

      totalCrossings += inserted - lessOrEqual;

      // Insert current v into Fenwick tree
      for (let k = vIdx; k <= laneCount; k += k & -k) {
        bit[k] = (bit[k] ?? 0) + 1;
      }
      inserted += 1;
    }
  }

  return totalCrossings;
}

/**
 * Fast internal crossing counter operating directly on pre-indexed integer arrays
 * to avoid per-iteration Map/String lookups during heuristic optimization & refinement.
 */
function countCrossingsForPermutation(
  order: readonly number[],
  laneCount: number,
  seasonBuckets: readonly IndexedEdge[][],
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

  for (let b = 0; b < seasonBuckets.length; b += 1) {
    const bucket = seasonBuckets[b];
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
  seasonBuckets: readonly IndexedEdge[][],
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
    seasonBuckets,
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

    // Alternate pure barycenter and damped barycenter to escape symmetric oscillation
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
      seasonBuckets,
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

    // Stop early if permutation stabilized across two consecutive sweeps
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

    // Decide whether placing at front or back brings it closer to its already-placed neighbors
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
 * Optimizes club swimlane ordering using Weighted Barycenter Heuristic sweeps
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
  const topBidWeight = options?.topBidWeight ?? 3;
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
  const seasonMap = new Map<number, IndexedEdge[]>();

  for (const edge of edges) {
    if (!edge.fromFranchiseId || !edge.toFranchiseId) {
      continue;
    }
    const fromIdx = indexById.get(edge.fromFranchiseId);
    const toIdx = indexById.get(edge.toFranchiseId);
    if (fromIdx === undefined || toIdx === undefined || fromIdx === toIdx) {
      continue;
    }
    const weight = Math.max(0.1, (edge.weight ?? 1) * (edge.isTopBid ? topBidWeight : 1));
    const fromMap = neighbors[fromIdx];
    const toMap = neighbors[toIdx];
    if (fromMap && toMap) {
      fromMap.set(toIdx, (fromMap.get(toIdx) ?? 0) + weight);
      toMap.set(fromIdx, (toMap.get(fromIdx) ?? 0) + weight);
    }
    weightedDegrees[fromIdx] = (weightedDegrees[fromIdx] ?? 0) + weight;
    weightedDegrees[toIdx] = (weightedDegrees[toIdx] ?? 0) + weight;

    let bucket = seasonMap.get(edge.seasonIndex);
    if (!bucket) {
      bucket = [];
      seasonMap.set(edge.seasonIndex, bucket);
    }
    bucket.push({ fromIdx, toIdx, seasonIndex: edge.seasonIndex, weight });
  }

  const seasonBuckets = Array.from(seasonMap.values()).filter((b) => b.length >= 2);
  const posOfLane = new Int32Array(laneCount);
  const bit = new Int32Array(laneCount + 2);

  // Seed 1: Original ordering
  const identitySeed = Array.from({ length: laneCount }, (_, i) => i);
  const sweep1 = runBarycenterSweeps(
    identitySeed,
    laneCount,
    neighbors,
    seasonBuckets,
    maxIterations,
    damping,
    posOfLane,
    bit,
  );

  // Seed 2: Hub-centered weighted attraction seed
  const hubSeed = buildHubCenteredSeed(laneCount, weightedDegrees, neighbors);
  const sweep2 = runBarycenterSweeps(
    hubSeed,
    laneCount,
    neighbors,
    seasonBuckets,
    maxIterations,
    damping,
    posOfLane,
    bit,
  );

  // Seed 3: Weighted-degree descending seed
  const degreeSeed = Array.from({ length: laneCount }, (_, i) => i).sort((a, b) => {
    const diff = (weightedDegrees[b] ?? 0) - (weightedDegrees[a] ?? 0);
    return diff !== 0 ? diff : a - b;
  });
  const sweep3 = runBarycenterSweeps(
    degreeSeed,
    laneCount,
    neighbors,
    seasonBuckets,
    maxIterations,
    damping,
    posOfLane,
    bit,
  );

  // Seed 4: Reverse original ordering (breaks asymmetric local minima)
  const reverseSeed = [...identitySeed].reverse();
  const sweep4 = runBarycenterSweeps(
    reverseSeed,
    laneCount,
    neighbors,
    seasonBuckets,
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

  // Deterministic refinement pass: sifting for <= 32 lanes, adjacent swaps for larger sets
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
              seasonBuckets,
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
      // Fast adjacent-swap pass for large lane counts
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
            seasonBuckets,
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
