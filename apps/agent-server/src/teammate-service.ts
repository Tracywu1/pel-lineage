import { getTeammateGraphData } from "@pel/db";
import { buildUndirectedAdjacency, findShortestWeightedPath } from "@pel/graph-engine";
import type {
  TeammateGraphEdge,
  TeammateGraphNode,
  TeammateShortestPathResponse,
} from "@pel/shared";

interface WeightedTeammateEdge extends TeammateGraphEdge {
  readonly weight: number;
}

/**
 * Reusable backend shortest-path query service built on @pel/db + domain-agnostic @pel/graph-engine.
 * Designed for direct reuse by Ticket #05 MCP tool `find_teammate_path`.
 */
export async function findShortestTeammatePathFromDb(
  sourcePlayerId: string,
  targetPlayerId: string,
): Promise<TeammateShortestPathResponse> {
  const graph = await getTeammateGraphData();
  const weightedEdges: WeightedTeammateEdge[] = graph.edges.map((edge) => ({
    ...edge,
    weight: edge.sharedSeasonsCount,
  }));
  const adjacency = buildUndirectedAdjacency(graph.nodes, weightedEdges);
  const result = findShortestWeightedPath(adjacency, sourcePlayerId, targetPlayerId);

  const pathNodes: TeammateGraphNode[] = [];
  for (const id of result.nodeIds) {
    const node = adjacency.nodeById.get(id);
    if (node) {
      pathNodes.push(node);
    }
  }

  const pathEdges: TeammateGraphEdge[] = result.edges.map(({ weight: _w, ...edge }) => edge);

  return {
    sourcePlayerId,
    targetPlayerId,
    found: result.found,
    degrees: result.hops,
    totalSharedSeasons: result.totalWeight,
    nodeIds: result.nodeIds,
    nodes: pathNodes,
    edges: pathEdges,
  };
}
