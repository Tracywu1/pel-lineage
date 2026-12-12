import type { ForceSimulationEdgeInput, ForceSimulationNodeInput } from "@pel/graph-engine";

export type ForceWorkerInMessage =
  | {
      type: "init";
      nodes: ForceSimulationNodeInput[];
      edges: ForceSimulationEdgeInput[];
    }
  | {
      type: "pinNode";
      index: number;
      x: number;
      y: number;
    }
  | {
      type: "moveNode";
      index: number;
      x: number;
      y: number;
    }
  | {
      type: "unpinNode";
      index: number;
    }
  | {
      type: "reheat";
      alpha?: number;
    }
  | {
      type: "terminate";
    };

export type ForceWorkerOutMessage =
  | {
      type: "frame";
      positions: Float32Array;
      alpha: number;
      tick: number;
      tickTimeMs: number;
      settled: false;
    }
  | {
      type: "settled";
      positions: Float32Array;
      alpha: number;
      tick: number;
      totalTimeMs: number;
      settled: true;
    };
