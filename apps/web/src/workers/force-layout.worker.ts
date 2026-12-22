import {
  createForceWorkerHandler,
  type ForceWorkerInMessage,
  type ForceWorkerOutMessage,
} from "@pel/graph-engine";

interface WorkerScopeLike {
  addEventListener(
    type: "message",
    listener: (event: MessageEvent<ForceWorkerInMessage>) => void,
  ): void;
  postMessage(message: ForceWorkerOutMessage, transferables?: Transferable[]): void;
  close(): void;
}

const workerScope = globalThis as unknown as WorkerScopeLike;

const handler = createForceWorkerHandler({
  postMessage: (msg, transferables) => {
    workerScope.postMessage(msg, transferables);
  },
  close: () => {
    workerScope.close();
  },
});

workerScope.addEventListener("message", (event) => {
  handler.handleMessage(event.data);
});
