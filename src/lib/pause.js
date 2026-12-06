// Emergency pause switch (/api/status): flows other than the main swap screen (pay link, batch payouts, auto-convert address)
// check this before getting a new deposit address. If the switch can't be read, the flow isn't stopped (a server error must not lock anyone out).
export async function assertNotPaused(sources = []) {
  let j = null;
  try { const r = await fetch("/api/status", { cache: "no-store" }); if (r.ok) j = await r.json(); } catch { /* couldn't be read */ }
  if (!j) return;
  if (j.paused || sources.some((s) => (j.sources || []).includes(s))) throw new Error(j.message || "Swaps are temporarily paused. Please try again later.");
}
