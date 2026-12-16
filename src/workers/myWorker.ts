import type { WorkerMessage } from "src/types/worker";
import { messageHandler } from "./handler";

self.onmessage = (e: MessageEvent<WorkerMessage>) => {
  const res = messageHandler(e.data);

  if (res === undefined) {
    return;
  }

  // the generated schedules can be MBs, move their buffer instead of copying
  self.postMessage(
    res,
    res.type === "generate" ? [res.schedules.sections.buffer] : [],
  );
};
