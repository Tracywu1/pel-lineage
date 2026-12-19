import type { TeammateGraphEdge, TeammateGraphNode, TeammateGraphResponse } from "@pel/shared";

export interface TeammateFilterOptions {
  /** Minimum shared seasons per edge (1 = all, 2 = >=2 seasons, 3 = >=3 seasons) */
  minSharedSeasons?: number;
  /** Optional season codes allow-list */
  seasonCodes?: readonly string[];
  /** Optional franchise IDs allow-list (retains players/stints touching selected clubs) */
  franchiseIds?: readonly string[];
  /** Optional ego-network player ID (isolates strictly this player + 1-hop teammates) */
  egoPlayerId?: string | null;
  /** Active shortest-path IDs preserved even when filtered out by strength/scope */
  preservePathNodeIds?: readonly string[];
  preservePathEdgeIds?: readonly string[];
}

export interface TeammateAdjacencyNeighbor {
  neighborId: string;
  edge: TeammateGraphEdge;
}

export interface TeammateGraphInput {
  nodes: readonly TeammateGraphNode[];
  edges: readonly TeammateGraphEdge[];
}

export interface TeammateAdjacencyGraph {
  nodes: readonly TeammateGraphNode[];
  edges: readonly TeammateGraphEdge[];
  nodeById: ReadonlyMap<string, TeammateGraphNode>;
  edgeById: ReadonlyMap<string, TeammateGraphEdge>;
  adjacency: ReadonlyMap<string, readonly TeammateAdjacencyNeighbor[]>;
}

export interface TeammateShortestPathResult {
  found: boolean;
  /** Number of hops: 0 when source === target, -1 when unreachable */
  degrees: number;
  /** Sum of sharedSeasonsCount along the winning shortest path */
  totalSharedSeasons: number;
  /** Ordered player IDs from source to target inclusive */
  nodeIds: string[];
  /** Ordered undirected co-stint edges along the path (length === nodeIds.length - 1) */
  edges: TeammateGraphEdge[];
}

/**
 * Builds a deterministic undirected adjacency list & lookup indices for teammate graphs.
 * Neighbor lists are sorted by descending `sharedSeasonsCount`, then lexicographically by `neighborId`.
 */
export function buildTeammateAdjacency(
  nodes: readonly TeammateGraphNode[],
  edges: readonly TeammateGraphEdge[],
): TeammateAdjacencyGraph {
  const nodeById = new Map<string, TeammateGraphNode>();
  const adjacencyMutable = new Map<string, TeammateAdjacencyNeighbor[]>();

  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i];
    if (!node) {
      continue;
    }
    nodeById.set(node.id, node);
    adjacencyMutable.set(node.id, []);
  }

  const edgeById = new Map<string, TeammateGraphEdge>();
  for (let i = 0; i < edges.length; i += 1) {
    const edge = edges[i];
    if (!edge || edge.source === edge.target) {
      continue;
    }
    if (!nodeById.has(edge.source) || !nodeById.has(edge.target)) {
      continue;
    }
    edgeById.set(edge.id, edge);
    adjacencyMutable.get(edge.source)?.push({ neighborId: edge.target, edge });
    adjacencyMutable.get(edge.target)?.push({ neighborId: edge.source, edge });
  }

  for (const list of adjacencyMutable.values()) {
    list.sort((a, b) => {
      if (b.edge.sharedSeasonsCount !== a.edge.sharedSeasonsCount) {
        return b.edge.sharedSeasonsCount - a.edge.sharedSeasonsCount;
      }
      return a.neighborId < b.neighborId ? -1 : a.neighborId > b.neighborId ? 1 : 0;
    });
  }

  return {
    nodes,
    edges,
    nodeById,
    edgeById,
    adjacency: adjacencyMutable,
  };
}

function isAdjacencyGraph(
  input: TeammateAdjacencyGraph | TeammateGraphInput,
): input is TeammateAdjacencyGraph {
  return "adjacency" in input && "nodeById" in input;
}

/**
 * Finds the minimum-hop path between two players using exact level-by-level BFS shortest-path DP.
 * Among all paths tied for the minimum hop count, guarantees selecting the path with the
 * highest cumulative `sharedSeasonsCount` (strongest teammate bond), with deterministic tie-breaking.
 */
export function findShortestTeammatePath(
  graphInput: TeammateAdjacencyGraph | TeammateGraphInput,
  sourcePlayerId: string,
  targetPlayerId: string,
): TeammateShortestPathResult {
  const graph = isAdjacencyGraph(graphInput)
    ? graphInput
    : buildTeammateAdjacency(graphInput.nodes, graphInput.edges);

  if (!graph.nodeById.has(sourcePlayerId) || !graph.nodeById.has(targetPlayerId)) {
    return {
      found: false,
      degrees: -1,
      totalSharedSeasons: 0,
      nodeIds: [],
      edges: [],
    };
  }

  if (sourcePlayerId === targetPlayerId) {
    return {
      found: true,
      degrees: 0,
      totalSharedSeasons: 0,
      nodeIds: [sourcePlayerId],
      edges: [],
    };
  }

  const dist = new Map<string, number>([[sourcePlayerId, 0]]);
  const bestWeight = new Map<string, number>([[sourcePlayerId, 0]]);
  const parentNode = new Map<string, string>();
  const parentEdge = new Map<string, TeammateGraphEdge>();

  let currentLayer: string[] = [sourcePlayerId];
  let currentDist = 0;

  while (currentLayer.length > 0) {
    const nextLayer: string[] = [];
    const nextDist = currentDist + 1;

    for (let i = 0; i < currentLayer.length; i += 1) {
      const u = currentLayer[i];
      if (!u) {
        continue;
      }
      const uWeight = bestWeight.get(u) ?? 0;
      const neighbors = graph.adjacency.get(u);
      if (!neighbors) {
        continue;
      }

      for (let j = 0; j < neighbors.length; j += 1) {
        const entry = neighbors[j];
        if (!entry) {
          continue;
        }
        const v = entry.neighborId;
        const edgeWeight = Math.max(1, entry.edge.sharedSeasonsCount);
        const candidateWeight = uWeight + edgeWeight;
        const existingDist = dist.get(v);

        if (existingDist === undefined) {
          dist.set(v, nextDist);
          bestWeight.set(v, candidateWeight);
          parentNode.set(v, u);
          parentEdge.set(v, entry.edge);
          nextLayer.push(v);
        } else if (existingDist === nextDist) {
          const prevWeight = bestWeight.get(v) ?? -1;
          const prevParent = parentNode.get(v) ?? "";
          if (candidateWeight > prevWeight || (candidateWeight === prevWeight && u < prevParent)) {
            bestWeight.set(v, candidateWeight);
            parentNode.set(v, u);
            parentEdge.set(v, entry.edge);
          }
        }
      }
    }

    // Stop after completing the entire layer that first reaches targetPlayerId
    if (dist.has(targetPlayerId)) {
      break;
    }

    currentLayer = nextLayer;
    currentDist = nextDist;
  }

  const targetDist = dist.get(targetPlayerId);
  if (targetDist === undefined) {
    return {
      found: false,
      degrees: -1,
      totalSharedSeasons: 0,
      nodeIds: [],
      edges: [],
    };
  }

  const reversedNodes: string[] = [];
  const reversedEdges: TeammateGraphEdge[] = [];
  let cursor: string | undefined = targetPlayerId;

  while (cursor !== undefined) {
    reversedNodes.push(cursor);
    if (cursor === sourcePlayerId) {
      break;
    }
    const edge = parentEdge.get(cursor);
    const prev = parentNode.get(cursor);
    if (!edge || prev === undefined) {
      break;
    }
    reversedEdges.push(edge);
    cursor = prev;
  }

  reversedNodes.reverse();
  reversedEdges.reverse();

  return {
    found: true,
    degrees: targetDist,
    totalSharedSeasons: bestWeight.get(targetPlayerId) ?? 0,
    nodeIds: reversedNodes,
    edges: reversedEdges,
  };
}

/**
 * Pure subgraph filter for the Teammate Relationship Graph.
 * Supports shared-season strength thresholds, season/club slicing, and single-player
 * ego-network isolation while always preserving any active BFS shortest-path nodes & edges.
 */
export function filterTeammateGraph(
  graph: TeammateGraphResponse,
  options?: TeammateFilterOptions,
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

  const nodeById = new Map<string, TeammateGraphNode>(graph.nodes.map((n) => [n.id, n]));
  const rawFilteredEdges: TeammateGraphEdge[] = [];

  for (let i = 0; i < graph.edges.length; i += 1) {
    const edge = graph.edges[i];
    if (!edge) {
      continue;
    }

    const isPreserved = preserveEdgeSet.has(edge.id);

    // Ego-network mode: keep all direct 1-hop edges around egoPlayerId (and optionally season filter)
    if (egoPlayerId !== null) {
      if (edge.source !== egoPlayerId && edge.target !== egoPlayerId && !isPreserved) {
        continue;
      }
      if (seasonSet !== null && !isPreserved) {
        const matchingStints = edge.sharedStints.filter((s) => seasonSet.has(s.seasonCode));
        if (matchingStints.length === 0) {
          continue;
        }
        rawFilteredEdges.push({
          ...edge,
          sharedStints: matchingStints,
          sharedSeasonsCount: matchingStints.length,
        });
        continue;
      }
      rawFilteredEdges.push(edge);
      continue;
    }

    if (isPreserved) {
      rawFilteredEdges.push(edge);
      continue;
    }

    let stints = edge.sharedStints;
    if (seasonSet !== null) {
      stints = stints.filter((s) => seasonSet.has(s.seasonCode));
      if (stints.length === 0) {
        continue;
      }
    }

    if (clubSet !== null) {
      const sNode = nodeById.get(edge.source);
      const tNode = nodeById.get(edge.target);
      const stintMatchesClub = stints.some((s) => clubSet.has(s.franchiseId));
      const endpointMatchesClub =
        (sNode?.primaryFranchiseId !== null &&
          sNode?.primaryFranchiseId !== undefined &&
          clubSet.has(sNode.primaryFranchiseId)) ||
        (sNode?.currentFranchiseId !== null &&
          sNode?.currentFranchiseId !== undefined &&
          clubSet.has(sNode.currentFranchiseId)) ||
        (tNode?.primaryFranchiseId !== null &&
          tNode?.primaryFranchiseId !== undefined &&
          clubSet.has(tNode.primaryFranchiseId)) ||
        (tNode?.currentFranchiseId !== null &&
          tNode?.currentFranchiseId !== undefined &&
          clubSet.has(tNode.currentFranchiseId));
      if (!stintMatchesClub && !endpointMatchesClub) {
        continue;
      }
    }

    const effectiveShared = stints.length;
    if (effectiveShared < minShared) {
      continue;
    }

    rawFilteredEdges.push(
      stints === edge.sharedStints
        ? edge
        : {
            ...edge,
            sharedStints: stints,
            sharedSeasonsCount: effectiveShared,
          },
    );
  }

  const keptNodeIds = new Set<string>(preserveNodeSet);
  if (egoPlayerId && nodeById.has(egoPlayerId)) {
    keptNodeIds.add(egoPlayerId);
  }
  for (let i = 0; i < rawFilteredEdges.length; i += 1) {
    const edge = rawFilteredEdges[i];
    if (edge) {
      keptNodeIds.add(edge.source);
      keptNodeIds.add(edge.target);
    }
  }

  // In ego-network mode, also include internal edges between the 1-hop neighbors so cliques read naturally
  const finalEdges = [...rawFilteredEdges];
  if (egoPlayerId !== null && keptNodeIds.size > 2) {
    const existingIds = new Set(finalEdges.map((e) => e.id));
    for (let i = 0; i < graph.edges.length; i += 1) {
      const edge = graph.edges[i];
      if (!edge || existingIds.has(edge.id)) {
        continue;
      }
      if (keptNodeIds.has(edge.source) && keptNodeIds.has(edge.target)) {
        if (seasonSet !== null) {
          const matchingStints = edge.sharedStints.filter((s) => seasonSet.has(s.seasonCode));
          if (matchingStints.length === 0) {
            continue;
          }
          finalEdges.push({
            ...edge,
            sharedStints: matchingStints,
            sharedSeasonsCount: matchingStints.length,
          });
        } else {
          finalEdges.push(edge);
        }
      }
    }
  }

  const nodes = graph.nodes.filter((n) => keptNodeIds.has(n.id));
  return {
    franchises: graph.franchises,
    nodes,
    edges: finalEdges,
  };
}
