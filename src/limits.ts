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
const FIVE_HOURS_MS = 5 * 3600_000;
const MARGIN_MS = 60_000;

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

function plain(provider: string, w: RouteWindow): UsageWindow | null {
  if (w.used_percent === null) return null; // Cursor with no reading: no bar, nothing invented.
  const used = w.used_percent;
  if (w.window === "5h") return { kind: "five-hour", id: "five-hour", label: "Five-hour", usedPercent: used, resetsAt: w.resets_at, model: null, cost: null };
  if (w.window === "7d") return { kind: "weekly", id: "weekly", label: "Weekly", usedPercent: used, resetsAt: w.resets_at, model: null, cost: null };
  if (w.window === "plan") return { kind: "custom", id: "plan", label: "Plan usage", usedPercent: used, resetsAt: w.resets_at, model: null, cost: null };
  return null;
}

/**
 * The owner's account is used up: ONE full row "<window> · owner" counts down to the owner's reset (the app draws "5h owner").
 * Which window: the route does not say, so the time left decides (up to 5h: the five-hour one, else the weekly one; Cursor: the plan).
 * It replaces that window when the provider has it and is added when not; the member's other windows stay as they are.
 */
function ownerRow(provider: string, ownerResetsAt: string, nowMs: number): UsageWindow {
  if (provider === "cursor") {
    return { kind: "custom", id: "plan-owner", label: "Plan · owner", usedPercent: 100, resetsAt: ownerResetsAt, model: null, cost: null };
  }
  const left = Date.parse(ownerResetsAt) - nowMs;
  if (left <= FIVE_HOURS_MS + MARGIN_MS) {
    return { kind: "custom", id: "five-hour-owner", label: "Five-hour · owner", usedPercent: 100, resetsAt: ownerResetsAt, model: null, cost: null };
  }
  return { kind: "custom", id: "weekly-owner", label: "Weekly · owner", usedPercent: 100, resetsAt: ownerResetsAt, model: null, cost: null };
}

const WINDOW_OF_OWNER: Record<string, string> = { "five-hour-owner": "five-hour", "weekly-owner": "weekly", "plan-owner": "plan" };
const RANK: Record<string, number> = { "five-hour": 0, "five-hour-owner": 0, weekly: 1, "weekly-owner": 1, plan: 2, "plan-owner": 2 };

export function windowsOf(provider: RouteProvider, nowMs: number): UsageWindow[] {
  let rows = provider.windows.flatMap((w) => {
    const row = plain(provider.provider, w);
    return row ? [row] : [];
  });
  const exhausted = provider.windows.find((w) => w.owner_exhausted && w.owner_resets_at);
  if (exhausted?.owner_resets_at) {
    const owner = ownerRow(provider.provider, exhausted.owner_resets_at, nowMs);
    rows = rows.filter((r) => r.id !== WINDOW_OF_OWNER[owner.id]);
    rows.push(owner);
  }
  return rows.sort((a, b) => (RANK[a.id] ?? 9) - (RANK[b.id] ?? 9));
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
  return { accountKey: null, observedAt: observed, usage: { status: "ok", ...NONE, windows: windowsOf(provider, nowMs), credits: null } };
}
export const unauthenticated = (observedAt: number | null): Measurement => ({ accountKey: null, observedAt, usage: { status: "unauthenticated", ...NONE } });
export const failed = (message: string, observedAt: number | null): Measurement => ({ accountKey: null, observedAt, usage: { status: "error", ...NONE, message } });
