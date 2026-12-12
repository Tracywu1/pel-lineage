import { getTeammateGraphData } from "@pel/db";
import { buildTeammateAdjacency, findShortestTeammatePath } from "@pel/graph-engine";
import type { TeammateGraphNode, TeammateShortestPathResponse } from "@pel/shared";

/**
 * Reusable backend shortest-path query service built on @pel/db + @pel/graph-engine.
 * Designed for direct reuse by Ticket #05 MCP tool `find_teammate_path`.
 */
export async function findShortestTeammatePathFromDb(
  sourcePlayerId: string,
  targetPlayerId: string,
): Promise<TeammateShortestPathResponse> {
  const graph = await getTeammateGraphData();
  const adjacency = buildTeammateAdjacency(graph.nodes, graph.edges);
  const result = findShortestTeammatePath(adjacency, sourcePlayerId, targetPlayerId);

  const pathNodes: TeammateGraphNode[] = [];
  for (const id of result.nodeIds) {
    const node = adjacency.nodeById.get(id);
    if (node) {
      pathNodes.push(node);
    }
  }

  return {
    sourcePlayerId,
    targetPlayerId,
    found: result.found,
    degrees: result.degrees,
    totalSharedSeasons: result.totalSharedSeasons,
    nodeIds: result.nodeIds,
    nodes: pathNodes,
    edges: result.edges,
  };
}
