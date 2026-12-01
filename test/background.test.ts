import { test } from "node:test";
import assert from "node:assert/strict";
import { createRefresher } from "../src/background.ts";

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

test("refreshes at start, on the timer, and on a kick; abort ends it", async () => {
  let runs = 0;
  const refresher = createRefresher(async () => void (runs += 1), 30);
  const controller = new AbortController();
  const done = refresher.run(controller.signal);
  await tick();
  assert.equal(runs, 1);
  await new Promise((r) => setTimeout(r, 80));
  assert.ok(runs >= 2);
  const before = runs;
  refresher.kick();
  await tick();
  assert.ok(runs > before);
  controller.abort();
  await done;
  const after = runs;
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(runs, after);
});
test("a kick during a running refresh is not lost", async () => {
  let runs = 0;
  let release!: () => void;
  const refresher = createRefresher(() => {
    runs += 1;
    return runs === 1 ? new Promise<void>((resolve) => (release = resolve)) : Promise.resolve();
  }, 60_000);
  const controller = new AbortController();
  const done = refresher.run(controller.signal);
  await tick();
  refresher.kick();
  release();
  await tick();
  await tick();
  assert.equal(runs, 2);
  controller.abort();
  await done;
});
