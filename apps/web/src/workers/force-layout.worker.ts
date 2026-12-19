import { ForceSimulation } from "@pel/graph-engine";
import type { ForceWorkerInMessage, ForceWorkerOutMessage } from "./force-layout-protocol";

interface WorkerScopeLike {
  addEventListener(
    type: "message",
    listener: (event: MessageEvent<ForceWorkerInMessage>) => void,
  ): void;
  postMessage(message: ForceWorkerOutMessage, transfer?: Transferable[]): void;
  close(): void;
}

const workerScope = globalThis as unknown as WorkerScopeLike;

let simulation: ForceSimulation | null = null;
let timerId: ReturnType<typeof setTimeout> | null = null;
let simStartMs = 0;

const FRAME_INTERVAL_MS = 16; // 60fps throttled position emission
const TICKS_PER_BATCH = 3;

function stopLoop(): void {
  if (timerId !== null) {
    clearTimeout(timerId);
    timerId = null;
  }
}

function emitFrame(tickTimeMs: number, settled: boolean): void {
  if (!simulation) {
    return;
  }
  const positions = simulation.exportPositions();
  if (settled) {
    const msg: ForceWorkerOutMessage = {
      type: "settled",
      positions,
      alpha: simulation.getAlpha(),
      tick: simulation.getTickCount(),
      totalTimeMs: performance.now() - simStartMs,
      settled: true,
    };
    workerScope.postMessage(msg, [positions.buffer]);
    return;
  }

  const msg: ForceWorkerOutMessage = {
    type: "frame",
    positions,
    alpha: simulation.getAlpha(),
    tick: simulation.getTickCount(),
    tickTimeMs,
    settled: false,
  };
  workerScope.postMessage(msg, [positions.buffer]);
}

function scheduleNextBatch(): void {
  if (timerId !== null || !simulation) {
    return;
  }
  timerId = setTimeout(runBatch, FRAME_INTERVAL_MS);
}

function runBatch(): void {
  timerId = null;
  if (!simulation) {
    return;
  }

  const t0 = performance.now();
  simulation.tick(TICKS_PER_BATCH);
  const dt = performance.now() - t0;

  if (simulation.isSettled()) {
    emitFrame(dt, true);
    return;
  }

  emitFrame(dt, false);
  scheduleNextBatch();
}

workerScope.addEventListener("message", (event) => {
  const msg = event.data;
  if (!msg) {
    return;
  }

  switch (msg.type) {
    case "init": {
      stopLoop();
      simStartMs = performance.now();
      simulation = new ForceSimulation(msg.nodes, msg.edges);
      // Pre-warm physics to near-convergence before emitting frame 1 so the constellation
      // appears immediately stable without a chaotic 4-second on-screen explosion.
      const t0 = performance.now();
      simulation.tick(165);
      const dt = performance.now() - t0;
      if (simulation.isSettled()) {
        emitFrame(dt, true);
      } else {
        emitFrame(dt, false);
        scheduleNextBatch();
      }
      break;
    }

    case "pinNode":
    case "moveNode": {
      if (!simulation) {
        return;
      }
      simulation.pin(msg.index, msg.x, msg.y);
      scheduleNextBatch();
      break;
    }

    case "unpinNode": {
      if (!simulation) {
        return;
      }
      simulation.unpin(msg.index);
      scheduleNextBatch();
      break;
    }

    case "reheat": {
      if (!simulation) {
        return;
      }
      simStartMs = performance.now();
      simulation.reheat(msg.alpha ?? 0.55);
      scheduleNextBatch();
      break;
    }

    case "terminate": {
      stopLoop();
      simulation = null;
      workerScope.close();
      break;
    }
  }
});
