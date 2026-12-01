import { test } from "node:test";
import assert from "node:assert/strict";
import { SETUP, createClient } from "../src/client.ts";
import { CODE, KEY, NOW, json, normal, ownerExhausted } from "./fixtures.ts";

type Call = { url: string; init: RequestInit };
function setup(answers: Array<Response | Error>, ...rest: [code?: unknown]) {
  const code = rest.length ? rest[0] : CODE;
  const calls: Call[] = [];
  let t = NOW;
  const state = { code };
  const client = createClient({
    getCode: async () => state.code,
    now: () => t,
    fetch: async (url, init) => {
      calls.push({ url, init });
      const next = answers.length > 1 ? answers.shift()! : answers[0]!; // the last answer repeats
      if (next instanceof Error) throw next;
      return next.clone();
    },
  });
  return { client, calls, state, tick: (ms: number) => (t += ms) };
}

test("get: calls the route with the Bearer key, no redirect, and maps the answer", async () => {
  const { client, calls } = setup([json(200, normal)]);
  const m = await client.getResource("claude-code", false);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.url, "https://plane.example.test/api/member/limits");
  const headers = calls[0]!.init.headers as Record<string, string>;
  assert.equal(headers.authorization, `Bearer ${KEY}`);
  assert.equal(calls[0]!.init.redirect, "error");
  assert.ok(calls[0]!.init.signal);
  assert.equal(m.usage.status, "ok");
  assert.equal(m.observedAt, Date.parse("2026-12-01T12:00:00Z"));
});
test("get: owner exhausted shows the owner row", async () => {
  const { client } = setup([json(200, ownerExhausted)]);
  const m = await client.getResource("claude-code", false);
  assert.ok(m.usage.status === "ok");
  assert.equal(m.usage.windows[0]!.label, "Five-hour · owner");
});
test("without a code: unauthenticated, and the network is not touched", async () => {
  for (const code of [undefined, "", "garbage"]) {
    const { client, calls } = setup([json(200, normal)], code);
    assert.equal((await client.getResource("claude-code", true)).usage.status, "unauthenticated");
    await client.refreshInventory();
    assert.deepEqual(await client.listResources(), [SETUP]);
    assert.equal((await client.getResource("setup", true)).usage.status, "unauthenticated");
    assert.equal(calls.length, 0);
  }
});
test("401 is unauthenticated, and the old list is dropped", async () => {
  const { client, tick } = setup([json(200, normal), json(401, { error: "Not allowed.", code: "unauthorized" })]);
  await client.getResource("codex", false);
  tick(60_000);
  assert.equal((await client.getResource("codex", false)).usage.status, "unauthenticated");
});
test("network error, timeout, 5xx: error with a short message, never the key", async () => {
  for (const answer of [new TypeError("fetch failed"), new DOMException("t", "TimeoutError"), json(502, {}), json(500, {})]) {
    const { client } = setup([answer]);
    const m = await client.getResource("claude-code", false);
    assert.ok(m.usage.status === "error");
    assert.equal(m.usage.message, "Server unreachable");
  }
  const busy = await setup([json(503, { code: "quota_unavailable" })]).client.getResource("claude-code", false);
  assert.ok(busy.usage.status === "error" && busy.usage.message.includes("busy"));
  const odd = await setup([new Response("<html>", { status: 200 })]).client.getResource("claude-code", false);
  assert.ok(odd.usage.status === "error" && !JSON.stringify(odd).includes(KEY));
});
test("an error keeps the last observedAt", async () => {
  const { client, tick } = setup([json(200, normal), new TypeError("down")]);
  const ok = await client.getResource("claude-code", false);
  tick(60_000);
  const bad = await client.getResource("claude-code", false);
  assert.equal(bad.observedAt, ok.observedAt);
});
test("the three resources of one refresh share one request; refresh respects a short minimum gap", async () => {
  const { client, calls, tick } = setup([json(200, normal)]);
  await Promise.all([client.getResource("claude-code", false), client.getResource("codex", false)]);
  assert.equal(calls.length, 1);
  await client.getResource("claude-code", true);
  assert.equal(calls.length, 1);
  tick(6_000);
  await client.getResource("claude-code", true);
  assert.equal(calls.length, 2);
  tick(30_000);
  await client.getResource("codex", false);
  assert.equal(calls.length, 3);
});
test("list never touches the network: empty until a refresh has run, then from memory", async () => {
  const { client, calls, tick } = setup([json(200, normal)]);
  assert.deepEqual(await client.listResources(), []);
  assert.deepEqual(await client.listResources(), []);
  assert.equal(calls.length, 0);
  await client.refreshInventory();
  assert.equal(calls.length, 1);
  assert.deepEqual((await client.listResources()).map((r) => r.id), ["claude-code", "codex"]);
  tick(10 * 60_000);
  assert.deepEqual((await client.listResources()).map((r) => r.id), ["claude-code", "codex"]);
  assert.equal(calls.length, 1);
});
test("the refresh serves the next getResource of the same update (one request), and a vanished provider leaves the next list", async () => {
  const gone = { ...normal, providers: [normal.providers[0]!] };
  const { client, calls, tick } = setup([json(200, normal), json(200, gone)]);
  await client.refreshInventory();
  await client.getResource("claude-code", false);
  assert.equal(calls.length, 1);
  tick(60_000);
  await client.refreshInventory();
  assert.deepEqual((await client.listResources()).map((r) => r.id), ["claude-code"]);
  await assert.rejects(client.getResource("codex", false), /no longer shared/);
  await assert.rejects(client.getResource("nope", false), /Unknown/);
});
test("a failed refresh keeps the inventory; a 401 empties it", async () => {
  const { client, tick } = setup([json(200, normal), new TypeError("down"), json(401, {})]);
  await client.refreshInventory();
  tick(60_000);
  await client.refreshInventory();
  assert.equal((await client.listResources()).length, 2);
  tick(60_000);
  await client.refreshInventory();
  assert.deepEqual(await client.listResources(), [SETUP]); // Refused code: only the setup card.
});
test("with a valid code the setup card is not there before the first refresh, and goes away after it", async () => {
  const { client, calls } = setup([json(200, normal)]);
  assert.deepEqual(await client.listResources(), []);
  await client.refreshInventory();
  assert.deepEqual((await client.listResources()).map((r) => r.id), ["claude-code", "codex"]);
  assert.equal(calls.length, 1);
});
test("the setup card answers unauthenticated without the network, also with a valid code", async () => {
  const { client, calls } = setup([json(200, normal)]);
  const m = await client.getResource("setup", false);
  assert.ok(m.usage.status === "unauthenticated" && m.observedAt === null);
  assert.equal(calls.length, 0);
});
test("reset drops inventory and measurements at once, and an answer still on its way is thrown away", async () => {
  let release!: (r: Response) => void;
  const client = createClient({
    getCode: async () => CODE,
    now: () => NOW,
    fetch: async () => new Promise<Response>((resolve) => (release = resolve)),
  });
  const slow = client.refreshInventory();
  await new Promise((r) => setImmediate(r));
  client.reset();
  release(json(200, normal));
  await slow;
  assert.deepEqual(await client.listResources(), []); // A valid code, nothing learned yet.

  const { client: c2, calls, state } = setup([json(200, normal)]);
  await c2.refreshInventory();
  const first = await c2.getResource("claude-code", false);
  assert.equal(first.usage.status, "ok");
  state.code = undefined;
  c2.reset();
  assert.deepEqual(await c2.listResources(), [SETUP]); // Code removed: back to the setup card.
  const after = await c2.getResource("claude-code", false);
  assert.equal(after.usage.status, "unauthenticated");
  assert.equal(after.observedAt, null); // The old observedAt is forgotten with the code.
  assert.equal(calls.length, 1);
});
test("a changed setting counts at once", async () => {
  const { client, state, calls } = setup([json(200, normal)], undefined);
  assert.equal((await client.getResource("claude-code", false)).usage.status, "unauthenticated");
  state.code = CODE;
  assert.equal((await client.getResource("claude-code", false)).usage.status, "ok");
  assert.equal(calls.length, 1);
});
