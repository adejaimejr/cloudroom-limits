export const KEY = "crl_" + "A".repeat(43);
export const CODE = `https://plane.example.test#${KEY}`;
export const NOW = Date.parse("2026-12-01T12:00:00Z");

const win = (window: string, used: number | null, resets: string | null, owner: string | null = null) => ({
  window, used_percent: used, resets_at: resets, owner_exhausted: owner !== null, owner_resets_at: owner,
});
const OBSERVED = "2026-12-01T12:00:00Z";

/** Mockup case 1: normal. */
export const normal = {
  observed_at: OBSERVED,
  providers: [
    { provider: "claude", source: "shared", windows: [win("5h", 20, "2026-12-01T14:10:00Z"), win("7d", 60, "2026-12-07T16:00:00Z")] },
    { provider: "codex", source: "shared", windows: [win("5h", 10, "2026-12-01T15:40:00Z"), win("7d", 27, "2026-12-06T13:00:00Z")] },
  ],
};
/** Case 2: the member's own slice is full (7d at 100, above 100 too). */
export const sliceFull = {
  ...normal,
  providers: [
    { provider: "claude", source: "shared", windows: [win("5h", 35, "2026-12-01T14:10:00Z"), win("7d", 100, "2026-12-07T16:00:00Z")] },
    normal.providers[1],
  ],
};
export const overage = {
  ...normal,
  providers: [{ provider: "claude", source: "shared", windows: [win("5h", 143.5, "2026-12-01T14:10:00Z")] }],
};
/** Case 3: the owner's 5h window is used up (back in 1h52m); the route marks THAT window only, the weekly keeps its real value. */
const OWNER = "2026-12-01T13:52:00Z";
export const ownerExhausted = {
  ...normal,
  providers: [
    { provider: "claude", source: "shared", windows: [win("5h", 20, "2026-12-01T14:10:00Z", OWNER), win("7d", 41, "2026-12-07T16:00:00Z")] },
    normal.providers[1],
  ],
};
/** The owner's weekly is used up (days away); the 5h is fine. */
export const ownerWeekly = {
  ...normal,
  providers: [{ provider: "claude", source: "shared", windows: [win("5h", 20, "2026-12-01T14:10:00Z"), win("7d", 41, "2026-12-07T16:00:00Z", "2026-12-04T09:00:00Z")] }],
};
/** The owner's window is used up and the member has no slice in it: the route adds the window on its own (100, reset = owner's). */
export const ownerNoSlice = {
  ...normal,
  providers: [{ provider: "codex", source: "shared", windows: [win("7d", 25, "2026-12-07T03:00:00Z"), win("5h", 100, "2026-12-01T13:00:00Z", "2026-12-01T13:00:00Z")] }],
};
/** Both windows of the owner used up. */
export const ownerBoth = {
  ...normal,
  providers: [{ provider: "claude", source: "shared", windows: [win("5h", 20, "2026-12-01T14:10:00Z", OWNER), win("7d", 41, "2026-12-07T16:00:00Z", "2026-12-04T09:00:00Z")] }],
};
export const cursorOwner = {
  ...normal,
  providers: [{ provider: "cursor", source: "shared", windows: [win("plan", 100, "2026-12-20T00:00:00Z", "2026-12-20T00:00:00Z")] }],
};
export const cursorOk = {
  ...normal,
  providers: [{ provider: "cursor", source: "shared", windows: [win("plan", 42, "2026-12-20T00:00:00Z")] }],
};
export const cursorNoReading = {
  ...normal,
  providers: [{ provider: "cursor", source: "shared", windows: [win("plan", null, null)] }],
};

export const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
