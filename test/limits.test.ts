import { test } from "node:test";
import assert from "node:assert/strict";
import { okMeasurement, parseRoute, resourcesOf, windowsOf } from "../src/limits.ts";
import { NOW, cursorNoReading, cursorOk, normal, overage, ownerBoth, ownerExhausted, ownerNoSlice, ownerWeekly, sliceFull, cursorOwner } from "./fixtures.ts";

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
test("owner exhausted on the 5h window: 'Five-hour · owner' at 100 with the owner's reset; the weekly keeps its real value", () => {
  assert.deepEqual(windows(ownerExhausted, "claude").map((x) => [x.kind, x.id, x.label, x.usedPercent, x.resetsAt]), [
    ["custom", "five-hour-owner", "Five-hour · owner", 100, "2026-12-01T13:52:00Z"],
    ["weekly", "weekly", "Weekly", 41, "2026-12-07T16:00:00Z"],
  ]);
});
test("owner exhausted on the weekly window, even when it ends within 5 hours: the window decides, never the time", () => {
  assert.deepEqual(windows(ownerWeekly, "claude").map((x) => [x.label, x.usedPercent, x.resetsAt]), [
    ["Five-hour", 20, "2026-12-01T14:10:00Z"],
    ["Weekly · owner", 100, "2026-12-04T09:00:00Z"],
  ]);
  const soon = { ...ownerWeekly, providers: [{ provider: "claude", source: "shared", windows: [{ window: "7d", used_percent: 41, resets_at: "2026-12-07T16:00:00Z", owner_exhausted: true, owner_resets_at: "2026-12-01T12:30:00Z" }] }] };
  assert.deepEqual(windows(soon, "claude").map((x) => x.label), ["Weekly · owner"]);
});
test("owner window without a member slice (route adds it): one owner row, the other window as it is, in order", () => {
  assert.deepEqual(windows(ownerNoSlice, "codex").map((x) => [x.label, x.usedPercent, x.resetsAt]), [
    ["Five-hour · owner", 100, "2026-12-01T13:00:00Z"],
    ["Weekly", 25, "2026-12-07T03:00:00Z"],
  ]);
});
test("both owner windows: two owner rows", () => {
  assert.deepEqual(windows(ownerBoth, "claude").map((x) => [x.label, x.resetsAt]), [
    ["Five-hour · owner", "2026-12-01T13:52:00Z"],
    ["Weekly · owner", "2026-12-04T09:00:00Z"],
  ]);
});
test("cursor owner exhausted: 'Plan · owner'", () => {
  assert.deepEqual(windows(cursorOwner, "cursor").map((x) => [x.id, x.label, x.usedPercent, x.resetsAt]), [["plan-owner", "Plan · owner", 100, "2026-12-20T00:00:00Z"]]);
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
  assert.deepEqual(windowsOf(dirty.providers[0]!), []);
  assert.equal(parseRoute("x"), null);
  assert.equal(parseRoute({}), null);
});
