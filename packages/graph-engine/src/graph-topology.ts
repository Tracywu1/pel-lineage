export interface GraphNodeLike {
  readonly id: string;
}

export interface WeightedGraphEdgeLike {
  readonly id: string;
  readonly source: string;
  readonly target: string;
  readonly weight: number;
}

export interface AdjacencyNeighbor<TEdge extends WeightedGraphEdgeLike = WeightedGraphEdgeLike> {
  readonly neighborId: string;
  readonly edge: TEdge;
}

export interface UndirectedGraphInput<
  TNode extends GraphNodeLike = GraphNodeLike,
  TEdge extends WeightedGraphEdgeLike = WeightedGraphEdgeLike,
> {
  readonly nodes: readonly TNode[];
  readonly edges: readonly TEdge[];
}

export interface UndirectedAdjacencyGraph<
  TNode extends GraphNodeLike = GraphNodeLike,
  TEdge extends WeightedGraphEdgeLike = WeightedGraphEdgeLike,
> {
  readonly nodes: readonly TNode[];
  readonly edges: readonly TEdge[];
  readonly nodeById: ReadonlyMap<string, TNode>;
  readonly edgeById: ReadonlyMap<string, TEdge>;
  readonly adjacency: ReadonlyMap<string, readonly AdjacencyNeighbor<TEdge>[]>;
}

export interface WeightedShortestPathResult<
  TEdge extends WeightedGraphEdgeLike = WeightedGraphEdgeLike,
> {
  readonly found: boolean;
  /** Number of hops: 0 when source === target, -1 when unreachable */
  readonly hops: number;
  /** Cumulative edge weight sum along the optimal minimum-hop path */
  readonly totalWeight: number;
  /** Ordered node IDs from source to target inclusive */
  readonly nodeIds: string[];
  /** Ordered undirected edges along the path (length === nodeIds.length - 1) */
  readonly edges: TEdge[];
}

/**
 * Builds a deterministic undirected adjacency list & lookup indices for any weighted graph.
 * Neighbor lists are sorted by descending `edge.weight`, then lexicographically by `neighborId`.
 */
export function buildUndirectedAdjacency<
  TNode extends GraphNodeLike,
  TEdge extends WeightedGraphEdgeLike,
>(nodes: readonly TNode[], edges: readonly TEdge[]): UndirectedAdjacencyGraph<TNode, TEdge> {
  const nodeById = new Map<string, TNode>();
  const adjacencyMutable = new Map<string, AdjacencyNeighbor<TEdge>[]>();

  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i];
    if (!node) {
      continue;
    }
    nodeById.set(node.id, node);
    adjacencyMutable.set(node.id, []);
  }

  const edgeById = new Map<string, TEdge>();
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
      if (b.edge.weight !== a.edge.weight) {
        return b.edge.weight - a.edge.weight;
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

function isAdjacencyGraph<TNode extends GraphNodeLike, TEdge extends WeightedGraphEdgeLike>(
  input: UndirectedAdjacencyGraph<TNode, TEdge> | UndirectedGraphInput<TNode, TEdge>,
): input is UndirectedAdjacencyGraph<TNode, TEdge> {
  return "adjacency" in input && "nodeById" in input;
}

/**
 * Exact level-by-level BFS shortest-path DP on an undirected weighted graph.
 * Guarantees minimum hop count, and among all tied minimum-hop paths selects the one with
 * maximum cumulative edge weight, with deterministic lexicographic parent tie-breaking.
 */
export function findShortestWeightedPath<
  TNode extends GraphNodeLike,
  TEdge extends WeightedGraphEdgeLike,
>(
  graphInput: UndirectedAdjacencyGraph<TNode, TEdge> | UndirectedGraphInput<TNode, TEdge>,
  sourceId: string,
  targetId: string,
): WeightedShortestPathResult<TEdge> {
  const graph = isAdjacencyGraph(graphInput)
    ? graphInput
    : buildUndirectedAdjacency(graphInput.nodes, graphInput.edges);

  if (!graph.nodeById.has(sourceId) || !graph.nodeById.has(targetId)) {
    return {
      found: false,
      hops: -1,
      totalWeight: 0,
      nodeIds: [],
      edges: [],
    };
  }

  if (sourceId === targetId) {
    return {
      found: true,
      hops: 0,
      totalWeight: 0,
      nodeIds: [sourceId],
      edges: [],
    };
  }

  const dist = new Map<string, number>([[sourceId, 0]]);
  const bestWeight = new Map<string, number>([[sourceId, 0]]);
  const parentNode = new Map<string, string>();
  const parentEdge = new Map<string, TEdge>();

  let currentLayer: string[] = [sourceId];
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
        const edgeWeight = Math.max(1, entry.edge.weight);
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

    if (dist.has(targetId)) {
      break;
    }

    currentLayer = nextLayer;
    currentDist = nextDist;
  }

  const targetDist = dist.get(targetId);
  if (targetDist === undefined) {
    return {
      found: false,
      hops: -1,
      totalWeight: 0,
      nodeIds: [],
      edges: [],
    };
  }

  const reversedNodes: string[] = [];
  const reversedEdges: TEdge[] = [];
  let cursor: string | undefined = targetId;

  while (cursor !== undefined) {
    reversedNodes.push(cursor);
    if (cursor === sourceId) {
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
    hops: targetDist,
    totalWeight: bestWeight.get(targetId) ?? 0,
    nodeIds: reversedNodes,
    edges: reversedEdges,
  };
}

/**
 * Extracts the 1-hop ego neighborhood around `egoNodeId` (including induced internal edges
 * among 1-hop neighbors so local cliques remain intact), plus any explicitly preserved IDs.
 */
export function extractEgoSubgraph<
  TNode extends GraphNodeLike,
  TEdge extends WeightedGraphEdgeLike,
>(
  graph: UndirectedGraphInput<TNode, TEdge>,
  egoNodeId: string,
  options?: {
    readonly preserveNodeIds?: ReadonlySet<string>;
    readonly preserveEdgeIds?: ReadonlySet<string>;
  },
): UndirectedGraphInput<TNode, TEdge> {
  const preserveNodeIds = options?.preserveNodeIds;
  const preserveEdgeIds = options?.preserveEdgeIds;

  const nodeIds = new Set<string>();
  const keptEdgeIds = new Set<string>();
  const edges: TEdge[] = [];

  if (graph.nodes.some((n) => n.id === egoNodeId)) {
    nodeIds.add(egoNodeId);
  }
  if (preserveNodeIds) {
    for (const id of preserveNodeIds) {
      nodeIds.add(id);
    }
  }

  // First pass: direct incident edges + explicitly preserved edges
  for (let i = 0; i < graph.edges.length; i += 1) {
    const edge = graph.edges[i];
    if (!edge) {
      continue;
    }
    const isDirect = edge.source === egoNodeId || edge.target === egoNodeId;
    const isPreserved = preserveEdgeIds?.has(edge.id) ?? false;
    if (isDirect || isPreserved) {
      edges.push(edge);
      keptEdgeIds.add(edge.id);
      nodeIds.add(edge.source);
      nodeIds.add(edge.target);
    }
  }

  // Second pass: induced clique edges between 1-hop neighbors
  if (nodeIds.size > 2) {
    for (let i = 0; i < graph.edges.length; i += 1) {
      const edge = graph.edges[i];
      if (!edge || keptEdgeIds.has(edge.id)) {
        continue;
      }
      if (nodeIds.has(edge.source) && nodeIds.has(edge.target)) {
        edges.push(edge);
        keptEdgeIds.add(edge.id);
      }
    }
  }

  const nodes = graph.nodes.filter((n) => nodeIds.has(n.id));
  return { nodes, edges };
}
