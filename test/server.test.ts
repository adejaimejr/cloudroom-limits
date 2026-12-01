import { test } from "node:test";
import assert from "node:assert/strict";
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import plugin from "../server.ts";
import { CODE, json, normal, ownerExhausted } from "./fixtures.ts";

const LIST = "provider-usage.v1.listResources";
const GET = "provider-usage.v1.getResource";

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
async function settle() {
  for (let i = 0; i < 20; i++) await tick();
}

function stubFetch(answers: Response[]) {
  const original = globalThis.fetch;
  const urls: string[] = [];
  globalThis.fetch = (async (url: string) => {
    urls.push(String(url));
    return (answers.length > 1 ? answers.shift()! : answers[0]!).clone();
  }) as typeof fetch;
  return { urls, restore: () => void (globalThis.fetch = original) };
}

test("through the SDK harness: list and get over the RPC, with the secret setting", async () => {
  const net = stubFetch([json(200, ownerExhausted)]);
  try {
    const { bb, harness } = createFakePluginHost({ pluginId: "cloudroom-limits", settings: { accessCode: CODE } });
    await plugin(bb);
    assert.deepEqual(((await harness.behavior.callRpc(LIST, {})) as { resources: unknown[] }).resources, []); // Nothing yet: list is memory only.
    assert.equal(net.urls.length, 0);
    const service = harness.behavior.runService("refresh-inventory"); // The background refresh the host starts after the factory.
    await settle();
    const list = (await harness.behavior.callRpc(LIST, {})) as { label: string; resources: Array<Record<string, unknown>> };
    assert.equal(list.label, "cloudroom limits");
    assert.deepEqual(list.resources.map((r) => [r.id, r.providerId, r.accountKey, r.scope]), [
      ["claude-code", "claude-code", null, { kind: "shared" }],
      ["codex", "codex", null, { kind: "shared" }],
    ]);
    const got = (await harness.behavior.callRpc(GET, { resourceId: "claude-code", refresh: false })) as { usage: { status: string; windows: Array<{ label: string }> } };
    assert.equal(got.usage.status, "ok");
    assert.equal(got.usage.windows[0]!.label, "Five-hour · owner");
    assert.deepEqual(net.urls, ["https://plane.example.test/api/member/limits"]); // The background refresh served the read too.
    service.controller.abort(); // Unload: the loop ends and leaves no timer behind.
    await service.done;
  } finally {
    net.restore();
  }
});

test("without a code: unauthenticated, no request", async () => {
  const net = stubFetch([json(200, normal)]);
  try {
    const { bb, harness } = createFakePluginHost({ pluginId: "cloudroom-limits", settings: {} });
    await plugin(bb);
    const got = (await harness.behavior.callRpc(GET, { resourceId: "claude-code", refresh: false })) as { usage: { status: string } };
    assert.equal(got.usage.status, "unauthenticated");
    assert.equal(net.urls.length, 0);
  } finally {
    net.restore();
  }
});

test("without a code the list is the setup card, and it asks to configure", async () => {
  const net = stubFetch([json(200, normal)]);
  try {
    const { bb, harness } = createFakePluginHost({ pluginId: "cloudroom-limits", settings: {} });
    await plugin(bb);
    const list = (await harness.behavior.callRpc(LIST, {})) as { resources: Array<Record<string, unknown>> };
    assert.deepEqual(list.resources.map((r) => [r.id, r.providerId, r.label]), [["setup", "claude-code", "cloudroom limits"]]);
    const got = (await harness.behavior.callRpc(GET, { resourceId: "setup", refresh: false })) as { usage: { status: string } };
    assert.equal(got.usage.status, "unauthenticated");
    assert.equal(net.urls.length, 0);
  } finally {
    net.restore();
  }
});

test("the settings form refuses a bad code", async () => {
  const { bb, harness } = createFakePluginHost({ pluginId: "cloudroom-limits", settings: {} });
  await plugin(bb);
  await assert.rejects(harness.behavior.setSettings({ accessCode: "http://x#nope" }));
  await harness.behavior.setSettings({ accessCode: CODE });
});

test("changing or removing the Access code drops the memory at once and refreshes with the new one", async () => {
  const net = stubFetch([json(200, normal)]);
  try {
    const { bb, harness } = createFakePluginHost({ pluginId: "cloudroom-limits", settings: { accessCode: CODE } });
    await plugin(bb);
    const service = harness.behavior.runService("refresh-inventory");
    await settle();
    assert.equal(((await harness.behavior.callRpc(LIST, {})) as { resources: unknown[] }).resources.length, 2);
    await harness.behavior.setSettings({ accessCode: null });
    await settle();
    const got = (await harness.behavior.callRpc(GET, { resourceId: "claude-code", refresh: false })) as { observedAt: unknown; usage: { status: string } };
    assert.equal(got.usage.status, "unauthenticated");
    assert.equal(got.observedAt, null);
    assert.deepEqual(((await harness.behavior.callRpc(LIST, {})) as { resources: Array<{ id: string }> }).resources.map((r) => r.id), ["setup"]);
    const before = net.urls.length;
    await harness.behavior.setSettings({ accessCode: CODE.replace("plane.example.test", "other.example.test") });
    await settle();
    assert.equal(net.urls.length, before + 1);
    assert.equal(net.urls.at(-1), "https://other.example.test/api/member/limits");
    assert.equal(((await harness.behavior.callRpc(LIST, {})) as { resources: unknown[] }).resources.length, 2);
    service.controller.abort();
    await service.done;
  } finally {
    net.restore();
  }
});
