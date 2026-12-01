import { test } from "node:test";
import assert from "node:assert/strict";
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import plugin from "../server.ts";
import { CODE, json, normal, ownerExhausted } from "./fixtures.ts";

const LIST = "provider-usage.v1.listResources";
const GET = "provider-usage.v1.getResource";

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
    const list = (await harness.behavior.callRpc(LIST, {})) as { label: string; resources: Array<Record<string, unknown>> };
    assert.equal(list.label, "cloudroom limits");
    assert.deepEqual(list.resources.map((r) => [r.id, r.providerId, r.accountKey, r.scope]), [
      ["claude-code", "claude-code", null, { kind: "shared" }],
      ["codex", "codex", null, { kind: "shared" }],
    ]);
    const got = (await harness.behavior.callRpc(GET, { resourceId: "claude-code", refresh: false })) as { usage: { status: string; windows: Array<{ label: string }> } };
    assert.equal(got.usage.status, "ok");
    assert.equal(got.usage.windows[0]!.label, "Five-hour · owner");
    assert.deepEqual(net.urls, ["https://plane.example.test/api/member/limits"]);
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

test("the settings form refuses a bad code", async () => {
  const { bb, harness } = createFakePluginHost({ pluginId: "cloudroom-limits", settings: {} });
  await plugin(bb);
  await assert.rejects(harness.behavior.setSettings({ accessCode: "http://x#nope" }));
  await harness.behavior.setSettings({ accessCode: CODE });
});
