/** The route answer -> provider-usage.v1. Pure: no network, no clock except the one passed in. */

export type RouteWindow = {
  window: string;
  used_percent: number | null;
  resets_at: string | null;
  owner_exhausted: boolean;
  owner_resets_at: string | null;
};
export type RouteProvider = { provider: string; windows: RouteWindow[] };
export type RouteBody = { observed_at: string | null; providers: RouteProvider[] };

export type UsageWindow = {
  kind: "five-hour" | "weekly" | "custom";
  id: string;
  label: string;
  usedPercent: number;
  resetsAt: string | null;
  model: null;
  cost: null;
};
export type Resource = { id: string; providerId: string };

/** Route name -> app provider id (the ids of the app's own registry; Cursor is the ACP agent `acp-cursor`). */
export const PROVIDERS: Record<string, { resourceId: string; providerId: string }> = {
  claude: { resourceId: "claude-code", providerId: "claude-code" },
  codex: { resourceId: "codex", providerId: "codex" },
  cursor: { resourceId: "cursor", providerId: "acp-cursor" },
};
const ORDER = ["claude", "codex", "cursor"];

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isIso = (v: unknown): v is string => typeof v === "string" && !Number.isNaN(Date.parse(v));

/** Validates the shape by hand; anything unknown is dropped, a wrong shape is `null`. */
export function parseRoute(body: unknown): RouteBody | null {
  if (!isRecord(body) || !Array.isArray(body.providers)) return null;
  const providers: RouteProvider[] = [];
  for (const item of body.providers) {
    if (!isRecord(item) || typeof item.provider !== "string" || !Array.isArray(item.windows)) continue;
    if (!(item.provider in PROVIDERS)) continue;
    const windows: RouteWindow[] = [];
    for (const w of item.windows) {
      if (!isRecord(w) || typeof w.window !== "string") continue;
      const used = typeof w.used_percent === "number" && Number.isFinite(w.used_percent) && w.used_percent >= 0 ? w.used_percent : null;
      windows.push({
        window: w.window,
        used_percent: used,
        resets_at: isIso(w.resets_at) ? w.resets_at : null,
        owner_exhausted: w.owner_exhausted === true,
        owner_resets_at: isIso(w.owner_resets_at) ? w.owner_resets_at : null,
      });
    }
    providers.push({ provider: item.provider, windows });
  }
  return { observed_at: isIso(body.observed_at) ? body.observed_at : null, providers };
}

export function resourcesOf(body: RouteBody): Resource[] {
  const seen = new Set(body.providers.map((p) => p.provider));
  return ORDER.filter((name) => seen.has(name)).map((name) => ({
    id: PROVIDERS[name]!.resourceId,
    providerId: PROVIDERS[name]!.providerId,
  }));
}

const LABEL: Record<string, { id: string; kind: "five-hour" | "weekly" | "custom"; label: string; owner: string }> = {
  "5h": { id: "five-hour", kind: "five-hour", label: "Five-hour", owner: "Five-hour · owner" },
  "7d": { id: "weekly", kind: "weekly", label: "Weekly", owner: "Weekly · owner" },
  plan: { id: "plan", kind: "custom", label: "Plan usage", owner: "Plan · owner" },
};
const RANK: Record<string, number> = { "5h": 0, "7d": 1, plan: 2 };

/**
 * One row per window, as the route says it. A window whose owner account is used up is ONE full row "<window> · owner"
 * (100%, counting down to the owner's reset; the app draws "5h owner" / "7d owner"); the others keep their real value.
 * Nothing is inferred: the route marks the window itself.
 */
function row(w: RouteWindow): UsageWindow | null {
  const spec = LABEL[w.window];
  if (!spec) return null;
  if (w.owner_exhausted) {
    return { kind: "custom", id: `${spec.id}-owner`, label: spec.owner, usedPercent: 100, resetsAt: w.owner_resets_at ?? w.resets_at, model: null, cost: null };
  }
  if (w.used_percent === null) return null; // Cursor with no reading: no bar, nothing invented.
  return { kind: spec.kind, id: spec.id, label: spec.label, usedPercent: w.used_percent, resetsAt: w.resets_at, model: null, cost: null };
}

export function windowsOf(provider: RouteProvider): UsageWindow[] {
  return provider.windows
    .filter((w) => w.window in LABEL)
    .sort((a, b) => RANK[a.window]! - RANK[b.window]!)
    .flatMap((w) => {
      const r = row(w);
      return r ? [r] : [];
    });
}

export type Measurement = {
  accountKey: null;
  observedAt: number | null;
  usage:
    | { status: "ok"; plan: null; accountEmail: null; planLabel: null; windows: UsageWindow[]; credits: null }
    | { status: "unauthenticated" | "not_installed" | "expired"; plan: null; accountEmail: null; planLabel: null }
    | { status: "error"; plan: null; accountEmail: null; planLabel: null; message: string };
};
const NONE = { plan: null, accountEmail: null, planLabel: null } as const;

export function okMeasurement(body: RouteBody, route: string, nowMs: number): Measurement | null {
  const provider = body.providers.find((p) => p.provider === route);
  if (!provider) return null;
  const observed = body.observed_at ? Date.parse(body.observed_at) : nowMs;
  return { accountKey: null, observedAt: observed, usage: { status: "ok", ...NONE, windows: windowsOf(provider), credits: null } };
}
export const unauthenticated = (observedAt: number | null): Measurement => ({ accountKey: null, observedAt, usage: { status: "unauthenticated", ...NONE } });
export const failed = (message: string, observedAt: number | null): Measurement => ({ accountKey: null, observedAt, usage: { status: "error", ...NONE, message } });
