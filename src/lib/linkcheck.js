// Tracking links (/tx#... and /tx/<id>) can be made by anyone, so a link opened from somewhere else is not trusted
// to say where money should go. Before such a link shows a deposit address to pay, the address is read back from
// the route: it must exist there and pay the recipient the link shows.
// This file is part of Merit's open-source core (AGPL-3.0, see LICENSE and ADDITIONAL-TERMS.md).
import { CONFIG } from "../config";
import { sameAddr } from "./address";
import { memoHasDest } from "./guard";
import { tokens as nearTokens, match as nearMatch } from "./near";

const read = async (url, opts) => {
  const r = await fetch(url, opts);
  const j = await r.json().catch(() => null);
  return { status: r.status, ok: r.ok, j };
};
const notFound = (s) => s === 404 || s === 410;

// true: the route confirms this deposit address pays this recipient.
// false: the route doesn't know this deposit, or it pays someone else (the link is fake or was changed).
// null: this route can't be asked here, or didn't answer. The caller treats null as "not confirmed".
export async function verifyLink(ch) {
  if (!ch?.address || !ch?.dest) return false;
  try {
    const src = ch.source || "thorchain";
    if (src === "near" && ch.kind === "limit") return await nearOrder(ch);
    if (src === "near") return await nearDeposit(ch);
    if (src === "houdini") return await houdiniOrder(ch);
    if (src === "layerswap") return await layerswapSwap(ch);
    if (src === "chainflip") return await chainflipChannel(ch);
    if (src === "thorchain") return await thorReference(ch);
    // Relay and BOB Gateway don't show a request's recipient before it is paid
    return null;
  } catch { return null; }
}

async function nearDeposit(ch) {
  const qs = new URLSearchParams({ depositAddress: ch.address });
  if (ch.memo) qs.set("depositMemo", ch.memo);
  const { status, ok, j } = await read(`${CONFIG.NEAR_API}/v0/status?${qs}`);
  if (notFound(status)) return false;
  const qr = j?.quoteResponse?.quoteRequest, dep = j?.quoteResponse?.quote?.depositAddress;
  if (!ok || !qr || !dep || !qr.recipient) return null;
  if (!sameAddr(dep, ch.address) || qr.recipient !== ch.dest) return false;
  if (ch.refundAddr && qr.refundTo !== ch.refundAddr) return false;
  const list = await nearTokens().catch(() => null);
  if (list) {
    const fa = nearMatch(list, ch.from), ta = nearMatch(list, ch.to);
    if ((fa && qr.originAsset !== fa.assetId) || (ta && qr.destinationAsset !== ta.assetId)) return false;
  }
  return true;
}

async function nearOrder(ch) {
  if (!/^order_[A-Za-z0-9]{6,40}$/.test(ch.id || "")) return false;
  const { status, ok, j } = await read(`${CONFIG.NEAR_API}/v0/orders/${ch.id}`);
  if (notFound(status)) return false;
  const a = j?.data?.attributes;
  if (!ok || !a?.depositAddress || !a?.recipient) return null;
  return sameAddr(a.depositAddress, ch.address) && a.recipient === ch.dest;
}

async function houdiniOrder(ch) {
  if (!/^[A-Za-z0-9_-]{6,64}$/.test(ch.id || "")) return false;
  const { status, ok, j } = await read(`/api/houdini/v2/orders/${ch.id}`);
  if (notFound(status)) return false;
  if (!ok || !j?.depositAddress || !j?.receiverAddress) return null;
  return sameAddr(j.depositAddress, ch.address) && sameAddr(j.receiverAddress, ch.dest);
}

async function layerswapSwap(ch) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ch.id || "")) return false;
  const { status, ok, j } = await read(`${CONFIG.LAYERSWAP_API}/api/v2/swaps/${ch.id}`);
  if (notFound(status)) return false;
  const sw = j?.data?.swap;
  if (!ok || !sw?.destination_address) return null;
  if (!sameAddr(sw.destination_address, ch.dest)) return false;
  const acts = Array.isArray(j.data.deposit_actions) ? j.data.deposit_actions : [];
  if (!acts.some((a) => a?.to_address)) return null;
  return acts.some((a) => sameAddr(a?.to_address, ch.address));
}

async function chainflipChannel(ch) {
  if (!ch.id) return false;
  const { cfChannelStatus } = await import("./chainflip");
  const st = await cfChannelStatus(ch.id);
  if (st === false) return false;
  const dc = st?.depositChannel;
  if (!dc?.depositAddress || !st.destAddress) return null;
  return sameAddr(dc.depositAddress, ch.address) && sameAddr(st.destAddress, ch.dest);
}

// THORChain wallet-free: the reference saved in the link is looked up again. The registered memo must pay the
// link's recipient and the vault address must match. Older links have no reference and can't be checked.
async function thorReference(ch) {
  if (!ch.reference || !ch.from?.id) return null;
  const { status, ok, j } = await read(`${CONFIG.MEMOLESS}/preflight`, {
    method: "POST", headers: { "content-type": "application/json", "x-client-id": CONFIG.CLIENT_ID },
    body: JSON.stringify({ asset: ch.from.id, reference: String(ch.reference), amount: String(ch.amount) }),
  });
  const d = j?.data;
  if (!ok || !d?.inbound_address || !d?.memo) return status >= 400 && status < 500 ? false : null;
  if (!sameAddr(d.inbound_address, ch.address)) return false;
  try { memoHasDest(d.memo, ch.dest); } catch { return false; }
  return true;
}
