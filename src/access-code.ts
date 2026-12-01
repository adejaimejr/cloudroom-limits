/** The Access code is one string: `<server address>#<key>`. The value is never logged and never put in an error message. */

const KEY_RE = /^crl_[A-Za-z0-9_-]{43}$/;
const ROUTE = "/api/member/limits";

export type AccessCode = { endpoint: string; key: string };
export type AccessCodeResult =
  | { ok: true; value: AccessCode }
  | { ok: false; reason: string };

export function parseAccessCode(raw: unknown): AccessCodeResult {
  if (typeof raw !== "string" || raw.trim() === "") {
    return { ok: false, reason: "empty" };
  }
  const text = raw.trim();
  const cut = text.lastIndexOf("#");
  if (cut <= 0) return { ok: false, reason: "Access code needs the form <address>#<key>." };
  const address = text.slice(0, cut);
  const key = text.slice(cut + 1);
  if (!KEY_RE.test(key)) return { ok: false, reason: "The key after # must start with crl_." };
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return { ok: false, reason: "The address before # is not a valid URL." };
  }
  if (url.protocol !== "https:" || url.hostname === "") {
    return { ok: false, reason: "The address must start with https://." };
  }
  if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") {
    return { ok: false, reason: "The address must be a plain https:// URL." };
  }
  const base = url.pathname.replace(/\/+$/, "");
  return { ok: true, value: { endpoint: `${url.origin}${base}${ROUTE}`, key } };
}

/** For the settings form: empty is allowed (unset); anything else must parse. */
export function accessCodeIssue(raw: string): string | null {
  if (raw.trim() === "") return null;
  const parsed = parseAccessCode(raw);
  return parsed.ok ? null : parsed.reason;
}
