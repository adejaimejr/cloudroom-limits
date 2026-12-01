import { parseAccessCode } from "./access-code.ts";
import {
  PROVIDERS, failed, okMeasurement, parseRoute, resourcesOf, unauthenticated,
  type Measurement, type Resource, type RouteBody,
} from "./limits.ts";

type Fetch = (url: string, init: RequestInit) => Promise<Response>;
export type ClientOptions = {
  /** The raw Access code setting (or undefined). Read at every use so a changed setting counts at once. */
  getCode: () => Promise<unknown>;
  fetch?: Fetch;
  now?: () => number;
  timeoutMs?: number;
};

type Loaded =
  | { kind: "ok"; body: RouteBody }
  | { kind: "unauthenticated" }
  | { kind: "error"; message: string };

const FRESH_MS = 20_000; // The three resources of one card refresh share one request.
const MIN_GAP_MS = 5_000; // A manual refresh still does not ask more often than this.
const RETRY_LIST_MS = 60_000; // After a failed first look, `list` does not touch the network again for this long.
const MAX_BYTES = 64 * 1024;
const PLACEHOLDER: Resource = { id: "claude-code", providerId: "claude-code" };

export function createClient(options: ClientOptions) {
  const doFetch: Fetch = options.fetch ?? ((url, init) => fetch(url, init));
  const now = options.now ?? Date.now;
  const timeoutMs = options.timeoutMs ?? 8000;
  let last: { body: RouteBody; at: number } | null = null;
  let lastTry = -Infinity;
  let inflight: Promise<Loaded> | null = null;
  const observed = new Map<string, number>();

  async function request(): Promise<Loaded> {
    const code = parseAccessCode(await options.getCode());
    if (!code.ok) return { kind: "unauthenticated" };
    let response: Response;
    try {
      response = await doFetch(code.value.endpoint, {
        method: "GET",
        headers: { authorization: `Bearer ${code.value.key}`, accept: "application/json" },
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      return { kind: "error", message: "Server unreachable" };
    }
    if (response.status === 401) return { kind: "unauthenticated" };
    if (response.status >= 500) return { kind: "error", message: response.status === 503 ? "Server busy, try again soon" : "Server unreachable" };
    if (response.status !== 200) return { kind: "error", message: "Unexpected answer from the server" };
    let text: string;
    try {
      text = await response.text();
    } catch {
      return { kind: "error", message: "Server unreachable" };
    }
    if (text.length > MAX_BYTES) return { kind: "error", message: "Unexpected answer from the server" };
    let body: RouteBody | null = null;
    try {
      body = parseRoute(JSON.parse(text));
    } catch {
      body = null;
    }
    return body ? { kind: "ok", body } : { kind: "error", message: "Unexpected answer from the server" };
  }

  async function load(refresh: boolean): Promise<Loaded> {
    const t = now();
    if (last && t - last.at < (refresh ? MIN_GAP_MS : FRESH_MS)) return { kind: "ok", body: last.body };
    if (inflight) return inflight;
    lastTry = t;
    inflight = request()
      .then((result) => {
        if (result.kind === "ok") last = { body: result.body, at: now() };
        else if (result.kind === "unauthenticated") last = null; // A refused or missing code: the old list is not trusted any more.
        return result;
      })
      .finally(() => {
        inflight = null;
      });
    return inflight;
  }

  return {
    /** Cheap: from what the last answer said. The network is touched only when there is no answer yet and a code is set. */
    async listResources(): Promise<Resource[]> {
      if (!last && now() - lastTry >= RETRY_LIST_MS && parseAccessCode(await options.getCode()).ok) await load(false);
      return last ? resourcesOf(last.body) : [PLACEHOLDER];
    },
    /** Usage of exactly one resource. A resource the route no longer lists fails (the app relists). */
    async getResource(resourceId: string, refresh: boolean): Promise<Measurement> {
      const route = Object.keys(PROVIDERS).find((name) => PROVIDERS[name]!.resourceId === resourceId);
      if (!route) throw new Error("Unknown resource");
      const result = await load(refresh);
      const before = observed.get(resourceId) ?? null;
      if (result.kind === "unauthenticated") return unauthenticated(before);
      if (result.kind === "error") return failed(result.message, before);
      const measurement = okMeasurement(result.body, route, now());
      if (!measurement) throw new Error("This provider is no longer shared");
      if (measurement.observedAt !== null) observed.set(resourceId, measurement.observedAt);
      return measurement;
    },
  };
}
