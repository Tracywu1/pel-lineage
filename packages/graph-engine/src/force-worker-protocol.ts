import {
  ForceSimulation,
  type ForceSimulationEdgeInput,
  type ForceSimulationNodeInput,
  type ForceSimulationOptions,
  type PackedForceGraphBuffers,
  packForceGraphBuffers,
} from "./force-layout.js";

export type ForceWorkerInMessage =
  | {
      readonly type: "init";
      readonly generation: number;
      readonly packed?: PackedForceGraphBuffers;
      readonly nodes?: readonly ForceSimulationNodeInput[];
      readonly edges?: readonly ForceSimulationEdgeInput[];
      readonly options?: ForceSimulationOptions;
      /** Pre-allocated fixed-length ping-pong ArrayBuffers (nodeCount * 2 * 4 bytes each) */
      readonly bufferA?: ArrayBuffer;
      readonly bufferB?: ArrayBuffer;
      /** Pre-warm ticks executed synchronously inside the Worker before emitting frame 1 */
      readonly prewarmTicks?: number;
      /** Physics ticks executed per 16ms batch (default: 3) */
      readonly ticksPerBatch?: number;
    }
  | {
      readonly type: "recycleBuffer";
      readonly generation: number;
      readonly buffer: ArrayBuffer;
    }
  | {
      readonly type: "pinNode";
      readonly generation?: number;
      readonly index: number;
      readonly x: number;
      readonly y: number;
    }
  | {
      readonly type: "moveNode";
      readonly generation?: number;
      readonly index: number;
      readonly x: number;
      readonly y: number;
    }
  | {
      readonly type: "unpinNode";
      readonly generation?: number;
      readonly index: number;
    }
  | {
      readonly type: "reheat";
      readonly generation?: number;
      readonly alpha?: number;
    }
  | {
      readonly type: "terminate";
    };

export type ForceWorkerOutMessage =
  | {
      readonly type: "frame";
      readonly generation: number;
      readonly positions: Float32Array<ArrayBuffer>;
      readonly alpha: number;
      readonly tick: number;
      readonly tickTimeMs: number;
      readonly bufferReused: boolean;
      readonly settled: false;
    }
  | {
      readonly type: "settled";
      readonly generation: number;
      readonly positions: Float32Array<ArrayBuffer>;
      readonly alpha: number;
      readonly tick: number;
      readonly totalTimeMs: number;
      readonly bufferReused: boolean;
      readonly settled: true;
    };

export interface ForceWorkerScopeLike {
  postMessage(message: ForceWorkerOutMessage, transferables?: Transferable[]): void;
  close(): void;
}

export interface ForceWorkerControllerOptions {
  readonly frameIntervalMs?: number;
  readonly defaultPrewarmTicks?: number;
  readonly defaultTicksPerBatch?: number;
  readonly scheduleTimer?: (cb: () => void, delayMs: number) => unknown;
  readonly cancelTimer?: (handle: unknown) => void;
  readonly now?: () => number;
}

export interface ForceWorkerHandlerStats {
  readonly activeGeneration: number;
  readonly freeBufferCount: number;
  readonly framesEmitted: number;
  readonly recycledCount: number;
  readonly fallbackAllocations: number;
}

/**
 * Pure, framework-agnostic Worker message handler implementing fixed-length
 * Float32Array + Transferable double-buffered Ping-Pong position streaming with backpressure.
 */
export function createForceWorkerHandler(
  scope: ForceWorkerScopeLike,
  options?: ForceWorkerControllerOptions,
): {
  readonly handleMessage: (msg: ForceWorkerInMessage | null | undefined) => void;
  readonly getStats: () => ForceWorkerHandlerStats;
  readonly dispose: () => void;
} {
  const frameIntervalMs = options?.frameIntervalMs ?? 16;
  const defaultPrewarmTicks = options?.defaultPrewarmTicks ?? 165;
  const defaultTicksPerBatch = options?.defaultTicksPerBatch ?? 3;
  const scheduleTimer =
    options?.scheduleTimer ?? ((cb: () => void, ms: number) => setTimeout(cb, ms));
  const cancelTimer =
    options?.cancelTimer ??
    ((handle: unknown) => {
      clearTimeout(handle as ReturnType<typeof setTimeout>);
    });
  const now = options?.now ?? (() => performance.now());

  let simulation: ForceSimulation | null = null;
  let timerHandle: unknown = null;
  let activeGeneration = 0;
  let expectedByteLength = 0;
  let ticksPerBatch = defaultTicksPerBatch;
  let simStartMs = 0;
  let waitingForBuffer = false;
  let pendingSettledEmit = false;

  const freeBuffers: ArrayBuffer[] = [];
  let framesEmitted = 0;
  let recycledCount = 0;
  let fallbackAllocations = 0;

  function stopLoop(): void {
    if (timerHandle !== null) {
      cancelTimer(timerHandle);
      timerHandle = null;
    }
  }

  function acquireBuffer(): { view: Float32Array<ArrayBuffer>; reused: boolean } | null {
    if (!simulation) {
      return null;
    }
    while (freeBuffers.length > 0) {
      const candidate = freeBuffers.pop();
      if (candidate && candidate.byteLength === expectedByteLength) {
        return { view: new Float32Array(candidate), reused: true };
      }
    }
    // Backpressure: if double-buffering was initialized with buffers, wait for main thread to recycle
    if (expectedByteLength > 0 && framesEmitted >= 2) {
      return null;
    }
    fallbackAllocations += 1;
    return {
      view: new Float32Array(
        new ArrayBuffer(simulation.nodeCount * 2 * Float32Array.BYTES_PER_ELEMENT),
      ),
      reused: false,
    };
  }

  function emitFrame(tickTimeMs: number, settled: boolean): boolean {
    if (!simulation) {
      return false;
    }
    const acquired = acquireBuffer();
    if (!acquired) {
      waitingForBuffer = true;
      pendingSettledEmit = settled;
      return false;
    }
    waitingForBuffer = false;
    pendingSettledEmit = false;

    simulation.exportPositions(acquired.view);
    const positions = acquired.view;
    framesEmitted += 1;

    if (settled) {
      const msg: ForceWorkerOutMessage = {
        type: "settled",
        generation: activeGeneration,
        positions,
        alpha: simulation.getAlpha(),
        tick: simulation.getTickCount(),
        totalTimeMs: now() - simStartMs,
        bufferReused: acquired.reused,
        settled: true,
      };
      scope.postMessage(msg, [positions.buffer]);
      return true;
    }

    const msg: ForceWorkerOutMessage = {
      type: "frame",
      generation: activeGeneration,
      positions,
      alpha: simulation.getAlpha(),
      tick: simulation.getTickCount(),
      tickTimeMs,
      bufferReused: acquired.reused,
      settled: false,
    };
    scope.postMessage(msg, [positions.buffer]);
    return true;
  }

  function scheduleNextBatch(): void {
    if (timerHandle !== null || !simulation || waitingForBuffer) {
      return;
    }
    timerHandle = scheduleTimer(runBatch, frameIntervalMs);
  }

  function runBatch(): void {
    timerHandle = null;
    if (!simulation) {
      return;
    }

    const t0 = now();
    simulation.tick(ticksPerBatch);
    const dt = now() - t0;

    if (simulation.isSettled()) {
      emitFrame(dt, true);
      return;
    }

    if (emitFrame(dt, false)) {
      scheduleNextBatch();
    }
  }

  function handleMessage(msg: ForceWorkerInMessage | null | undefined): void {
    if (!msg) {
      return;
    }

    switch (msg.type) {
      case "init": {
        stopLoop();
        activeGeneration = msg.generation;
        simStartMs = now();
        freeBuffers.length = 0;
        waitingForBuffer = false;
        pendingSettledEmit = false;
        ticksPerBatch = Math.max(1, msg.ticksPerBatch ?? defaultTicksPerBatch);

        if (msg.packed) {
          simulation = ForceSimulation.fromPackedBuffers(msg.packed, msg.options);
        } else {
          simulation = new ForceSimulation(msg.nodes ?? [], msg.edges ?? [], msg.options);
        }

        expectedByteLength = simulation.nodeCount * 2 * Float32Array.BYTES_PER_ELEMENT;
        if (msg.bufferA && msg.bufferA.byteLength === expectedByteLength) {
          freeBuffers.push(msg.bufferA);
        }
        if (msg.bufferB && msg.bufferB.byteLength === expectedByteLength) {
          freeBuffers.push(msg.bufferB);
        }

        const prewarm = Math.max(0, msg.prewarmTicks ?? defaultPrewarmTicks);
        const t0 = now();
        if (prewarm > 0) {
          simulation.tick(prewarm);
        }
        const dt = now() - t0;

        if (simulation.isSettled()) {
          emitFrame(dt, true);
        } else if (emitFrame(dt, false)) {
          scheduleNextBatch();
        }
        break;
      }

      case "recycleBuffer": {
        if (
          msg.generation !== activeGeneration ||
          msg.buffer.byteLength !== expectedByteLength ||
          freeBuffers.length >= 2
        ) {
          return;
        }
        freeBuffers.push(msg.buffer);
        recycledCount += 1;

        if (waitingForBuffer && simulation) {
          const isSettledNow = pendingSettledEmit || simulation.isSettled();
          if (emitFrame(0, isSettledNow) && !isSettledNow) {
            scheduleNextBatch();
          }
        }
        break;
      }

      case "pinNode":
      case "moveNode": {
        if (!simulation || (msg.generation !== undefined && msg.generation !== activeGeneration)) {
          return;
        }
        simulation.pin(msg.index, msg.x, msg.y);
        scheduleNextBatch();
        break;
      }

      case "unpinNode": {
        if (!simulation || (msg.generation !== undefined && msg.generation !== activeGeneration)) {
          return;
        }
        simulation.unpin(msg.index);
        scheduleNextBatch();
        break;
      }

      case "reheat": {
        if (!simulation || (msg.generation !== undefined && msg.generation !== activeGeneration)) {
          return;
        }
        simStartMs = now();
        simulation.reheat(msg.alpha ?? 0.55);
        scheduleNextBatch();
        break;
      }

      case "terminate": {
        stopLoop();
        simulation = null;
        freeBuffers.length = 0;
        scope.close();
        break;
      }
    }
  }

  return {
    handleMessage,
    getStats: () => ({
      activeGeneration,
      freeBufferCount: freeBuffers.length,
      framesEmitted,
      recycledCount,
      fallbackAllocations,
    }),
    dispose: () => {
      stopLoop();
      simulation = null;
      freeBuffers.length = 0;
    },
  };
}

/**
 * Helper to create a zero-copy `init` payload + Transferable list for a Force Worker.
 */
export function buildDoubleBufferedInitPayload(params: {
  readonly generation: number;
  readonly nodes: readonly ForceSimulationNodeInput[];
  readonly edges: readonly ForceSimulationEdgeInput[];
  readonly options?: ForceSimulationOptions;
  readonly prewarmTicks?: number;
  readonly ticksPerBatch?: number;
}): {
  readonly message: Extract<ForceWorkerInMessage, { type: "init" }>;
  readonly transferables: Transferable[];
} {
  const packed = packForceGraphBuffers(params.nodes, params.edges, params.options);
  const byteLength = packed.nodeCount * 2 * Float32Array.BYTES_PER_ELEMENT;
  const bufferA = new ArrayBuffer(byteLength);
  const bufferB = new ArrayBuffer(byteLength);

  const transferables: Transferable[] = [
    packed.nodeRadii.buffer,
    packed.nodeMasses.buffer,
    packed.nodeClusterIndices.buffer,
    packed.nodeHashSeeds.buffer,
    packed.edgeSources.buffer,
    packed.edgeTargets.buffer,
    packed.edgeRestLengths.buffer,
    packed.edgeStiffnesses.buffer,
    bufferA,
    bufferB,
  ];

  const message: Extract<ForceWorkerInMessage, { type: "init" }> = {
    type: "init",
    generation: params.generation,
    packed,
    options: params.options,
    bufferA,
    bufferB,
    prewarmTicks: params.prewarmTicks,
    ticksPerBatch: params.ticksPerBatch,
  };

  return { message, transferables };
}

export interface DoubleBufferSwapStats {
  readonly framesReceived: number;
  readonly buffersRecycled: number;
  readonly reusedFrames: number;
}

/**
 * Main-thread double-buffer tracker: swaps incoming Worker Float32Array to front
 * and returns the detached previous ArrayBuffer ready to be sent via `recycleBuffer`.
 */
export class DoubleBufferSwapper {
  private generation = 0;
  private frontBuffer: Float32Array<ArrayBuffer> | null = null;
  private framesReceived = 0;
  private buffersRecycled = 0;
  private reusedFrames = 0;

  public reset(nextGeneration: number): void {
    this.generation = nextGeneration;
    this.frontBuffer = null;
    this.framesReceived = 0;
    this.buffersRecycled = 0;
    this.reusedFrames = 0;
  }

  public getFrontPositions(): Float32Array<ArrayBuffer> | null {
    return this.frontBuffer;
  }

  public acceptFrame(msg: ForceWorkerOutMessage): {
    readonly accepted: boolean;
    readonly recycleMessage: Extract<ForceWorkerInMessage, { type: "recycleBuffer" }> | null;
    readonly recycleTransfer: Transferable[];
  } {
    if (msg.generation !== this.generation) {
      return { accepted: false, recycleMessage: null, recycleTransfer: [] };
    }

    const previous = this.frontBuffer;
    this.frontBuffer = msg.positions;
    this.framesReceived += 1;
    if (msg.bufferReused) {
      this.reusedFrames += 1;
    }

    if (previous && previous.buffer !== msg.positions.buffer && previous.buffer.byteLength > 0) {
      this.buffersRecycled += 1;
      return {
        accepted: true,
        recycleMessage: {
          type: "recycleBuffer",
          generation: this.generation,
          buffer: previous.buffer,
        },
        recycleTransfer: [previous.buffer],
      };
    }

    return { accepted: true, recycleMessage: null, recycleTransfer: [] };
  }

  public getStats(): DoubleBufferSwapStats {
    return {
      framesReceived: this.framesReceived,
      buffersRecycled: this.buffersRecycled,
      reusedFrames: this.reusedFrames,
    };
  }
}
