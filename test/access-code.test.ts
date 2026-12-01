import { test } from "node:test";
import assert from "node:assert/strict";
import { accessCodeIssue, parseAccessCode } from "../src/access-code.ts";
import { CODE, KEY } from "./fixtures.ts";

test("a good code gives the endpoint and the key", () => {
  const r = parseAccessCode(CODE);
  assert.ok(r.ok);
  assert.equal(r.value.endpoint, "https://plane.example.test/api/member/limits");
  assert.equal(r.value.key, KEY);
});
test("spaces around and a trailing slash are tolerated, a path prefix is kept", () => {
  const r = parseAccessCode(`  https://plane.example.test/plane/#${KEY}\n`);
  assert.ok(r.ok);
  assert.equal(r.value.endpoint, "https://plane.example.test/plane/api/member/limits");
});
test("refused: http, no key, wrong key, no address, credentials, query, junk", () => {
  for (const bad of [
    `http://plane.example.test#${KEY}`,
    "https://plane.example.test",
    "https://plane.example.test#",
    `https://plane.example.test#crl_short`,
    `https://plane.example.test#xyz_${"A".repeat(43)}`,
    `#${KEY}`,
    KEY,
    `https://user:pw@plane.example.test#${KEY}`,
    `https://plane.example.test?a=1#${KEY}`,
    `not a url#${KEY}`,
    "",
    "   ",
  ]) assert.equal(parseAccessCode(bad).ok, false, bad);
  assert.equal(parseAccessCode(undefined).ok, false);
  assert.equal(parseAccessCode(42).ok, false);
});
test("the reason never contains the key", () => {
  for (const bad of [`http://plane.example.test#${KEY}`, `https://plane.example.test#${KEY}x`, `junk#${KEY}`]) {
    const r = parseAccessCode(bad);
    assert.ok(!r.ok);
    assert.ok(!r.reason.includes(KEY) && !r.reason.includes("AAAA"));
  }
});
test("the settings check: empty is fine, a bad value has a message", () => {
  assert.equal(accessCodeIssue(""), null);
  assert.equal(accessCodeIssue(CODE), null);
  assert.equal(typeof accessCodeIssue("nope"), "string");
});
