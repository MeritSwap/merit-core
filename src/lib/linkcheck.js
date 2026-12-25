// Tracking links (/tx#... and /tx/<id>) can be made by anyone, so a link opened from somewhere else is not trusted
// to say where money should go. Before such a link shows a deposit address to pay, the address is read back from
// the route: it must exist there and pay the recipient the link shows.
// This file is part of MeritSwap's open-source core (AGPL-3.0, see LICENSE and ADDITIONAL-TERMS.md).
import { CONFIG } from "../config";
import { sameAddr } from "./address";
import { memoHasDest } from "./guard";
import { isActiveThorVault } from "./verify";
import { tokens as nearTokens, match as nearMatch } from "./near";

const read = async (url, opts) => {
  const r = await fetch(url, opts);
  const j = await r.json().catch(() => null);
  return { status: r.status, ok: r.ok, j };
};
const notFound = (s) => s === 404 || s === 410;

// The refund address matters as much as the recipient: a link could pay the user's own address and still send a
// failed swap's refund to someone else. Where the route can carry a refund address, it must match the one the
// link shows, and a link that leaves it out doesn't count as confirmed.
// true: the route confirms this deposit address pays this recipient (and refunds to this refund address).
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
    if (src === "rift") return await riftOrder(ch);
    if (src === "chainflip") return await chainflipChannel(ch);
    if (src === "thorchain") return await thorReference(ch);
    // Relay and BOB Gateway don't show a request's recipient before it is paid: MeritSwap's server sealed the deposit
    // address to its recipient when the swap was opened, and the seal must match
    if (src === "relay" || src === "bob") return await sealCheck(ch, src);
    // Any other route (Maya is wallet-only) never shows a deposit address to pay: such a link is not real
    return false;
  } catch { return null; }
}

// A route that may or may not report the refund address: a different one is fake; none reported while the link or
// the route names one can't be confirmed from here (null)
function refundOk(got, want) {
  if (!got && !want) return true;
  if (!got) return null;
  return !!want && sameAddr(got, want);
}

async function nearDeposit(ch) {
  const qs = new URLSearchParams({ depositAddress: ch.address });
  if (ch.memo) qs.set("depositMemo", ch.memo);
  const { status, ok, j } = await read(`${CONFIG.NEAR_API}/v0/status?${qs}`);
  if (notFound(status)) return false;
  const qr = j?.quoteResponse?.quoteRequest, dep = j?.quoteResponse?.quote?.depositAddress;
  if (!ok || !qr || !dep || !qr.recipient) return null;
  if (!sameAddr(dep, ch.address) || qr.recipient !== ch.dest) return false;
  if (!ch.refundAddr || qr.refundTo !== ch.refundAddr) return false;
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
  if (!ok || !a?.depositAddress || !a?.recipient || !a?.refundTo) return null;
  return sameAddr(a.depositAddress, ch.address) && a.recipient === ch.dest && !!ch.refundAddr && a.refundTo === ch.refundAddr;
}

async function houdiniOrder(ch) {
  if (!/^[A-Za-z0-9_-]{6,64}$/.test(ch.id || "")) return false;
  const { status, ok, j } = await read(`/api/houdini/v2/orders/${ch.id}`);
  if (notFound(status)) return false;
  if (!ok || !j?.depositAddress || !j?.receiverAddress) return null;
  if (!sameAddr(j.depositAddress, ch.address) || !sameAddr(j.receiverAddress, ch.dest)) return false;
  return refundOk(j.refundAddress, ch.refundAddr);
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
  if (!acts.some((a) => sameAddr(a?.to_address, ch.address))) return false;
  return refundOk(sw.refund_address, ch.refundAddr);
}

async function riftOrder(ch) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ch.id || "")) return false;
  const { status, ok, j } = await read(`${CONFIG.RIFT_API}/order/${ch.id}`);
  if (notFound(status)) return false;
  if (!ok || !j?.deposit_address || !j?.to_address) return null;
  if (!sameAddr(j.deposit_address, ch.address) || !sameAddr(j.to_address, ch.dest)) return false;
  return refundOk(j.refund_address, ch.refundAddr);
}

// Relay, BOB Gateway: the seal MeritSwap's server made when the route opened this deposit address must cover exactly the
// addresses this link shows. A link without a seal, or with one that doesn't match, is not shown as payable.
async function sealCheck(ch, route) {
  if (typeof ch.seal !== "string" || !/^[A-Za-z0-9_-]{24}$/.test(ch.seal)) return false;
  const { ok, j } = await read(CONFIG.SEAL_API, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ r: route, a: String(ch.address), d: String(ch.dest), f: String(ch.refundAddr || ""), z: ch.seal }),
  });
  if (!ok || typeof j?.ok !== "boolean") return null;
  return j.ok;
}

async function chainflipChannel(ch) {
  if (!ch.id) return false;
  const { cfChannelStatus } = await import("./chainflip");
  const st = await cfChannelStatus(ch.id);
  if (st === false) return false;
  const dc = st?.depositChannel;
  if (!dc?.depositAddress || !st.destAddress) return null;
  if (!sameAddr(dc.depositAddress, ch.address) || !sameAddr(st.destAddress, ch.dest)) return false;
  const fok = st.fillOrKillParams || dc.fillOrKillParams;
  if (!fok?.refundAddress) return null;
  return !!ch.refundAddr && sameAddr(fok.refundAddress, ch.refundAddr);
}

// THORChain wallet-free: the reference saved in the link is looked up again. The registered memo must pay the
// link's recipient and the address must be an active THORChain vault (not always the one offered now: THORChain
// rotates between its active vaults). Older links have no reference and can't be checked.
async function thorReference(ch) {
  // Every wallet-free deposit MeritSwap opens carries its reference: a link without one can't be a real one
  if (!ch.reference || !ch.from?.id) return false;
  const { status, ok, j } = await read(`${CONFIG.MEMOLESS}/preflight`, {
    method: "POST", headers: { "content-type": "application/json", "x-client-id": CONFIG.CLIENT_ID },
    body: JSON.stringify({ asset: ch.from.id, reference: String(ch.reference), amount: String(ch.amount) }),
  });
  const d = j?.data;
  if (!ok || !d?.inbound_address || !d?.memo) return status >= 400 && status < 500 ? false : null;
  try { memoHasDest(d.memo, ch.dest); } catch { return false; }
  if (sameAddr(d.inbound_address, ch.address)) return true;
  return await isActiveThorVault({ chain: ch.from.chain, address: ch.address });
}
