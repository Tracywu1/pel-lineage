import { describe, expect, it } from "vitest";
import {
  buildDoubleBufferedInitPayload,
  createForceWorkerHandler,
  DoubleBufferSwapper,
  type ForceWorkerOutMessage,
} from "./force-worker-protocol.js";
import { generateSyntheticForceGraph } from "./synthetic.js";

describe("force-worker-protocol double-buffered Float32Array Transferable ping-pong", () => {
  it("streams frames with zero steady-state ArrayBuffer allocations when buffers are recycled", () => {
    const graph = generateSyntheticForceGraph({ nodeCount: 80, edgeCount: 220, seed: 42 });
    const simNodes = graph.nodes.map((n) => ({
      id: n.id,
      clusterId: n.clusterId,
      radius: n.radius,
      isCenterAnchor: n.isCenterAnchor,
    }));
    const simEdges = graph.edges.map((e) => ({
      source: e.source,
      target: e.target,
      weight: e.weight,
    }));

    const emitted: Array<{ msg: ForceWorkerOutMessage; transfers: Transferable[] }> = [];
    const scheduledCallbacks: Array<() => void> = [];
    let closed = false;

    const handler = createForceWorkerHandler(
      {
        postMessage: (msg, transferables = []) => {
          emitted.push({ msg, transfers: transferables });
        },
        close: () => {
          closed = true;
        },
      },
      {
        scheduleTimer: (cb) => {
          scheduledCallbacks.push(cb);
          return scheduledCallbacks.length;
        },
        cancelTimer: () => {
          scheduledCallbacks.length = 0;
        },
      },
    );

    const swapper = new DoubleBufferSwapper();
    swapper.reset(1);

    const { message: initMsg, transferables } = buildDoubleBufferedInitPayload({
      generation: 1,
      nodes: simNodes,
      edges: simEdges,
      prewarmTicks: 20,
      ticksPerBatch: 5,
    });
    expect(transferables.length).toBe(10); // 8 packed arrays + bufferA + bufferB

    handler.handleMessage(initMsg);
    expect(emitted.length).toBe(1);
    const first = emitted[0];
    expect(first).toBeDefined();
    if (!first) return;
    expect(first.msg.bufferReused).toBe(true);
    expect(first.transfers).toEqual([first.msg.positions.buffer]);

    const swap1 = swapper.acceptFrame(first.msg);
    expect(swap1.accepted).toBe(true);
    expect(swap1.recycleMessage).toBeNull(); // Frame 1 has no previous front buffer yet

    // Step through 10 worker batches while recycling the previous front buffer each frame
    for (let step = 0; step < 10; step += 1) {
      const nextCb = scheduledCallbacks.shift();
      if (!nextCb) break;
      nextCb();
      const latest = emitted[emitted.length - 1];
      if (!latest) break;
      expect(latest.msg.bufferReused).toBe(true);
      const swap = swapper.acceptFrame(latest.msg);
      expect(swap.accepted).toBe(true);
      if (swap.recycleMessage) {
        handler.handleMessage(swap.recycleMessage);
      }
    }

    const workerStats = handler.getStats();
    const swapStats = swapper.getStats();
    expect(workerStats.fallbackAllocations).toBe(0);
    expect(workerStats.recycledCount).toBeGreaterThanOrEqual(8);
    expect(swapStats.buffersRecycled).toBe(workerStats.recycledCount);
    expect(swapStats.reusedFrames).toBe(swapStats.framesReceived);

    // Interactive pin / move / unpin / reheat / stale generation ignore / terminate
    handler.handleMessage({ type: "pinNode", generation: 1, index: 0, x: 50, y: -30 });
    handler.handleMessage({ type: "moveNode", generation: 1, index: 0, x: 60, y: -40 });
    handler.handleMessage({ type: "unpinNode", generation: 1, index: 0 });
    handler.handleMessage({ type: "reheat", generation: 1, alpha: 0.6 });
    // Stale generation should be ignored
    const staleSwap = swapper.acceptFrame({ ...first.msg, generation: 999 });
    expect(staleSwap.accepted).toBe(false);

    handler.handleMessage({ type: "terminate" });
    expect(closed).toBe(true);
  });

  it("applies backpressure when both buffers are in flight and resumes upon recycleBuffer", () => {
    const graph = generateSyntheticForceGraph({ nodeCount: 30, edgeCount: 60, seed: 7 });
    const simNodes = graph.nodes.map((n) => ({ id: n.id, radius: n.radius }));
    const simEdges = graph.edges.map((e) => ({
      source: e.source,
      target: e.target,
      weight: e.weight,
    }));

    const emitted: ForceWorkerOutMessage[] = [];
    const callbacks: Array<() => void> = [];

    const handler = createForceWorkerHandler(
      {
        postMessage: (msg) => emitted.push(msg),
        close: () => {},
      },
      {
        scheduleTimer: (cb) => {
          callbacks.push(cb);
          return callbacks.length;
        },
        cancelTimer: () => {
          callbacks.length = 0;
        },
      },
    );

    const { message: initMsg } = buildDoubleBufferedInitPayload({
      generation: 3,
      nodes: simNodes,
      edges: simEdges,
      prewarmTicks: 5,
      ticksPerBatch: 5,
    });

    handler.handleMessage(initMsg); // Emits Frame 1 (consumes bufferB)
    expect(emitted).toHaveLength(1);

    callbacks.shift()?.(); // Emits Frame 2 (consumes bufferA)
    expect(emitted).toHaveLength(2);

    // Neither buffer has been returned yet -> Frame 3 should trigger backpressure (no new allocation)
    callbacks.shift()?.();
    expect(emitted).toHaveLength(2);
    expect(handler.getStats().fallbackAllocations).toBe(0);

    // Return Frame 1's buffer -> immediately unblocks and emits Frame 3
    const firstEmitted = emitted[0];
    expect(firstEmitted).toBeDefined();
    if (!firstEmitted) return;
    handler.handleMessage({
      type: "recycleBuffer",
      generation: 3,
      buffer: firstEmitted.positions.buffer,
    });
    expect(emitted).toHaveLength(3);
    expect(emitted[2]?.bufferReused).toBe(true);
    handler.dispose();
  });
});
