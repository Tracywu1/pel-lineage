import type { TeammateGraphEdge, TeammateGraphNode } from "@pel/shared";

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
