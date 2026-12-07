// Resolve the data directory shared by the queue, the approval gate
// and the ops agent's campaign snapshot.
// DATA_DIR wins when set (the Dockerfile sets /app/data; .env.example
// suggests ./data for repo-local runs). Otherwise fall back to the
// goal-workspace data/ next to team/ — the stage-1 local layout.
// Relative DATA_DIR values resolve against the process working
// directory, so run the server from the repo root.

import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function dataDir() {
  if (process.env.DATA_DIR) return path.resolve(process.env.DATA_DIR);
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'data');
}

export function dataFile(name) {
  return path.join(dataDir(), name);
}
