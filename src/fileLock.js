// In-process async mutex for the JSON-file state stores (queue.js,
// approvals.js). The server is a single Node process, so serialising
// the read-modify-write cycles inside this process is enough — no
// cross-process lockfile is needed.
//
// The bug it fixes: createTask/updateTask/appendHistory (and the
// approval equivalents) did readAll() -> mutate -> writeAll() with no
// lock. Two overlapping calls both read the same snapshot, and the
// second write silently dropped the first call's change — a 100-way
// concurrent enqueue kept only 1 task (see test/queue-race.js).
// Writes were already atomic (temp file + rename, so readers never
// see a torn file), but atomicity is not serialisation: the lost
// update happened between the read and the rename.
//
// Usage: wrap the WHOLE read-modify-write cycle — never the read and
// the write separately:
//   return withLock(async () => { const xs = await readAll(); ...; await writeAll(xs); });
//
// withLock chains every call onto a single promise tail, so critical
// sections run strictly one at a time, in call order. A throwing
// section still releases the lock (the tail always settles) and the
// error propagates to that caller only.

let tail = Promise.resolve();

export function withLock(fn) {
  const run = tail.then(fn, fn);
  // The tail must never stay rejected, or every later caller would
  // fail with an old error. Swallow here; `run` still carries the
  // real outcome to its own caller.
  tail = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}
