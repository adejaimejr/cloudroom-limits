import { test } from "node:test";
import assert from "node:assert/strict";
import { okMeasurement, parseRoute, resourcesOf, windowsOf } from "../src/limits.ts";
import { NOW, cursorNoReading, cursorOk, normal, overage, ownerExhausted, ownerWeekly, sliceFull } from "./fixtures.ts";

const windows = (body: unknown, route: string) => {
  const parsed = parseRoute(body);
  assert.ok(parsed);
  const m = okMeasurement(parsed, route, NOW);
  assert.ok(m && m.usage.status === "ok");
  return m.usage.windows;
};

test("normal: five-hour and weekly, percent and reset straight from the route", () => {
  const w = windows(normal, "claude");
  assert.deepEqual(w.map((x) => [x.kind, x.id, x.label, x.usedPercent, x.resetsAt]), [
    ["five-hour", "five-hour", "Five-hour", 20, "2026-12-01T14:10:00Z"],
    ["weekly", "weekly", "Weekly", 60, "2026-12-07T16:00:00Z"],
  ]);
  assert.ok(w.every((x) => x.model === null && x.cost === null));
});
test("slice full: 100 stays 100, overage stays above 100", () => {
  assert.equal(windows(sliceFull, "claude")[1]!.usedPercent, 100);
  assert.equal(windows(overage, "claude")[0]!.usedPercent, 143.5);
});
test("owner exhausted (back in under 5h): one 'Five-hour · owner' row at 100 with the owner's reset; the weekly keeps its real value", () => {
  const w = windows(ownerExhausted, "claude");
  assert.deepEqual(w.map((x) => [x.kind, x.label, x.usedPercent, x.resetsAt]), [
    ["custom", "Five-hour · owner", 100, "2026-12-01T13:52:00Z"],
    ["weekly", "Weekly", 41, "2026-12-07T16:00:00Z"],
  ]);
});
test("owner exhausted until days away: 'Weekly · owner' replaces the weekly row", () => {
  const w = windows(ownerWeekly, "claude");
  assert.deepEqual(w.map((x) => [x.label, x.usedPercent, x.resetsAt]), [
    ["Five-hour", 20, null],
    ["Weekly · owner", 100, "2026-12-04T09:00:00Z"],
  ]);
});
test("owner row is added when the provider has no such window", () => {
  const body = { ...ownerExhausted, providers: [{ provider: "codex", source: "shared", windows: [{ window: "7d", used_percent: 25, resets_at: "2026-12-07T03:00:00-03:00", owner_exhausted: true, owner_resets_at: "2026-12-01T13:00:00Z" }] }] };
  assert.deepEqual(windows(body, "codex").map((x) => x.label), ["Five-hour · owner", "Weekly"]);
});
test("the row labels fit the app's own rule (rowLabel -> '5h owner' and '7d owner')", () => {
  const rowLabel = (label: string) => /^Five-hour · (.+)$/u.exec(label)?.[1] ? `5h ${/^Five-hour · (.+)$/u.exec(label)![1]}` : /^Weekly · (.+)$/u.exec(label)?.[1] ? `7d ${/^Weekly · (.+)$/u.exec(label)![1]}` : label;
  assert.equal(rowLabel("Five-hour · owner"), "5h owner");
  assert.equal(rowLabel("Weekly · owner"), "7d owner");
});
test("cursor: Plan usage, and no bar without a reading", () => {
  assert.deepEqual(windows(cursorOk, "cursor").map((x) => [x.kind, x.label, x.usedPercent]), [["custom", "Plan usage", 42]]);
  assert.deepEqual(windows(cursorNoReading, "cursor"), []);
});
test("resources: one per provider, fixed order, app provider ids (Cursor is acp-cursor)", () => {
  assert.deepEqual(resourcesOf(parseRoute({ ...normal, providers: [...cursorOk.providers, ...normal.providers] })!), [
    { id: "claude-code", providerId: "claude-code" },
    { id: "codex", providerId: "codex" },
    { id: "cursor", providerId: "acp-cursor" },
  ]);
});
test("a provider that is not in the answer has no measurement", () => {
  assert.equal(okMeasurement(parseRoute(normal)!, "cursor", NOW), null);
});
test("observedAt is the route's time; junk in the answer is dropped, a wrong shape is refused", () => {
  assert.equal(okMeasurement(parseRoute(normal)!, "claude", NOW)!.observedAt, Date.parse("2026-12-01T12:00:00Z"));
  const dirty = parseRoute({ observed_at: "x", providers: [{ provider: "evil", windows: [] }, { provider: "claude", windows: [{ window: "5h", used_percent: -3, resets_at: "bad" }, { window: "9y", used_percent: 5 }, 7] }] })!;
  assert.deepEqual(dirty.providers.map((p) => p.provider), ["claude"]);
  assert.equal(dirty.observed_at, null);
  assert.deepEqual(windowsOf(dirty.providers[0]!, NOW), []);
  assert.equal(parseRoute("x"), null);
  assert.equal(parseRoute({}), null);
});
