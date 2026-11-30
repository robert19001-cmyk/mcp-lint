import { analyze, type Tool, type WorkerReply } from './lint-analysis';

self.addEventListener('message', (event: MessageEvent<Tool[]>) => {
  let reply: WorkerReply;
  try {
    reply = { result: analyze(event.data) };
  } catch (error) {
    reply = { error: error instanceof Error ? error.message : 'Unable to analyze the editor contents.' };
  }
  self.postMessage(reply);
});
