import { parseAccessCode } from "./access-code.ts";
import {
  PROVIDERS, failed, okMeasurement, parseRoute, resourcesOf, unauthenticated,
  type Measurement, type Resource, type RouteBody,
} from "./limits.ts";

type Fetch = (url: string, init: RequestInit) => Promise<Response>;
export type ClientOptions = {
  /** The raw Access code setting (or undefined). Read only when a request is about to be sent. */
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
const MAX_BYTES = 64 * 1024;
/** Listed while there is no usable Access code: its card says to configure the plugin. It disappears once the inventory is loaded. */
export const SETUP: Resource = { id: "setup", providerId: "claude-code" };

export function createClient(options: ClientOptions) {
  const doFetch: Fetch = options.fetch ?? ((url, init) => fetch(url, init));
  const now = options.now ?? Date.now;
  const timeoutMs = options.timeoutMs ?? 8000;
  // Memory only, never on disk. `reset()` drops all of it; an answer that was asked for before a reset is thrown away.
  let generation = 0;
  let last: { body: RouteBody; at: number } | null = null;
  let inventory: Resource[] = [];
  let refused = false; // The server said 401 to the current code.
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

  /**
   * ONE request to the route serves every resource of the same refresh (answers are shared for 20 s).
   * The route calls no provider: it reads the local database of the owner's server, so this is not a collection of the other resources.
   */
  async function load(refresh: boolean): Promise<Loaded> {
    const t = now();
    if (last && t - last.at < (refresh ? MIN_GAP_MS : FRESH_MS)) return { kind: "ok", body: last.body };
    if (inflight) return inflight;
    const mine = generation;
    const pending: Promise<Loaded> = request()
      .then((result): Loaded => {
        if (mine !== generation) return { kind: "error", message: "Settings changed, try again" };
        if (result.kind === "ok") {
          last = { body: result.body, at: now() };
          inventory = resourcesOf(result.body);
          refused = false;
        } else if (result.kind === "unauthenticated") {
          last = null; // A refused or missing code: the old list is not trusted any more.
          inventory = [];
          refused = true;
        }
        return result;
      })
      .finally(() => {
        if (inflight === pending) inflight = null;
      });
    inflight = pending;
    return pending;
  }

  return {
    /**
     * Memory only: never touches the network (reading the local setting is not network).
     * Empty until the first background refresh has finished; the setup placeholder while there is no usable code.
     */
    async listResources(): Promise<Resource[]> {
      if (inventory.length > 0) return [...inventory];
      return refused || !parseAccessCode(await options.getCode()).ok ? [SETUP] : [];
    },
    /** Background refresh of the inventory (and of the shared answer). Never throws. */
    async refreshInventory(): Promise<void> {
      await load(false).catch(() => undefined);
    },
    /** The Access code changed or was removed: forget everything learned with the old one, at once. */
    reset(): void {
      generation += 1;
      last = null;
      inventory = [];
      refused = false;
      inflight = null;
      observed.clear();
    },
    /** Usage of exactly one resource. A resource the route no longer lists fails (the app relists). */
    async getResource(resourceId: string, refresh: boolean): Promise<Measurement> {
      if (resourceId === SETUP.id) return unauthenticated(null);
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
