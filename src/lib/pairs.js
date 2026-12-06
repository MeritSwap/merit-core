// Coin pair pages (/swap/btc-to-eth): used both in the browser and at build time (vite.config.js).
// Nothing browser- or React-specific belongs in this file.

export const COINS = {
  btc: { sym: "BTC", name: "Bitcoin", id: "BTC.BTC", net: "the Bitcoin network", conf: "10–30 minutes (1–2 block confirmations)", addr: "a Bitcoin address (starting with bc1, 1 or 3)",
    about: "Bitcoin is the original cryptocurrency and the largest by market value. Merit swaps native BTC on the Bitcoin network — not a wrapped token on another chain." },
  eth: { sym: "ETH", name: "Ethereum", id: "ETH.ETH", net: "Ethereum mainnet", conf: "about 1–3 minutes", addr: "an Ethereum address (starting with 0x)",
    about: "Ether is the native asset of Ethereum, the largest smart-contract network. Swaps to ETH are paid out on Ethereum mainnet to any 0x address you control." },
  sol: { sym: "SOL", name: "Solana", id: "SOL.SOL", net: "Solana", conf: "a few seconds", addr: "a Solana address",
    about: "SOL is the native token of Solana, a fast, low-fee blockchain. Merit delivers native SOL directly to your Solana wallet address." },
  xrp: { sym: "XRP", name: "XRP", id: "XRP.XRP", net: "the XRP Ledger", conf: "a few seconds", addr: "an XRP Ledger address (starting with r)",
    about: "XRP is the native asset of the XRP Ledger, known for settling payments in seconds. Some exchanges require a destination tag; self-custody wallets usually don't." },
  doge: { sym: "DOGE", name: "Dogecoin", id: "DOGE.DOGE", net: "the Dogecoin network", conf: "about 5–15 minutes", addr: "a Dogecoin address (starting with D)",
    about: "Dogecoin is one of the oldest and most traded proof-of-work coins. Merit swaps native DOGE on its own chain, with no wrapping." },
  ltc: { sym: "LTC", name: "Litecoin", id: "LTC.LTC", net: "the Litecoin network", conf: "about 5–15 minutes", addr: "a Litecoin address (starting with ltc1, L or M)",
    about: "Litecoin is a long-running Bitcoin-style network with faster blocks and low fees, often used to move value quickly between wallets." },
  bch: { sym: "BCH", name: "Bitcoin Cash", id: "BCH.BCH", net: "the Bitcoin Cash network", conf: "about 10–30 minutes", addr: "a Bitcoin Cash address (bitcoincash: or q…)",
    about: "Bitcoin Cash is a Bitcoin fork with larger blocks and low fees. Merit swaps native BCH on its own chain." },
  bnb: { sym: "BNB", name: "BNB", id: "BSC.BNB", net: "BNB Chain", conf: "under a minute", addr: "a BNB Chain address (starting with 0x)",
    about: "BNB is the native asset of BNB Chain, an EVM network with low fees. Swaps to BNB are paid out on BNB Chain to any 0x address." },
  avax: { sym: "AVAX", name: "Avalanche", id: "AVAX.AVAX", net: "the Avalanche C-Chain", conf: "a few seconds", addr: "an Avalanche C-Chain address (starting with 0x)",
    about: "AVAX is the native token of Avalanche's C-Chain, an EVM network with fast finality." },
  trx: { sym: "TRX", name: "Tron", id: "TRON.TRX", net: "the Tron network", conf: "about a minute", addr: "a Tron address (starting with T)",
    about: "TRX is the native token of Tron, a network widely used for low-cost stablecoin transfers." },
  atom: { sym: "ATOM", name: "Cosmos", id: "GAIA.ATOM", net: "the Cosmos Hub", conf: "under a minute", addr: "a Cosmos address (starting with cosmos1)",
    about: "ATOM is the native token of the Cosmos Hub, the centre of the interchain ecosystem." },
  zec: { sym: "ZEC", name: "Zcash", id: "ZEC.ZEC", net: "the Zcash network", conf: "about 10–20 minutes", addr: "a Zcash address (shielded u1 or transparent t1)",
    about: "Zcash is a privacy-focused cryptocurrency. Merit can pay out to a shielded (u1) address through NEAR Intents, so the ZEC you receive lands straight in the shielded pool. Transparent (t1) addresses work on every route." },
  usdt: { sym: "USDT", name: "Tether", id: "ETH.USDT-0XDAC17F958D2EE523A2206206994597C13D831EC7", net: "Ethereum (ERC-20)", conf: "about 1–3 minutes", addr: "an Ethereum address (starting with 0x)",
    about: "USDT is the largest US-dollar stablecoin. This page swaps the ERC-20 version on Ethereum; other networks can be picked in the swap." },
  usdc: { sym: "USDC", name: "USD Coin", id: "ETH.USDC-0XA0B86991C6218B36C1D19D4A2E9EB0CE3606EB48", net: "Ethereum (ERC-20)", conf: "about 1–3 minutes", addr: "an Ethereum address (starting with 0x)",
    about: "USDC is a fully reserved US-dollar stablecoin issued by Circle. This page swaps the ERC-20 version on Ethereum." },
  // Monero is Private mode only (Houdini): pages with this coin open the swap screen on the Private tab
  xmr: { sym: "XMR", name: "Monero", id: "XMR.XMR", priv: true, net: "the Monero network", conf: "about 20 minutes (10 confirmations)", addr: "a Monero address (starting with 4 or 8)",
    about: "Monero is the leading privacy coin: amounts, senders and receivers are hidden on its blockchain by default. Merit swaps native XMR through its Private mode, powered by Houdini." },
};

const both = (a, list) => list.flatMap((b) => [[a, b], [b, a]]);
export const PAIRS = [
  ...both("btc", ["eth", "sol", "xrp", "doge", "ltc", "bnb", "usdt", "usdc", "bch", "avax", "trx", "zec", "atom"]),
  ...both("eth", ["sol", "xrp", "doge", "ltc", "bnb", "usdt", "usdc", "avax", "trx"]),
  ...both("sol", ["usdt", "usdc", "xrp", "doge"]),
  ["xrp", "usdt"], ["doge", "usdt"], ["ltc", "usdt"], ["usdt", "xrp"], ["usdt", "doge"], ["usdt", "ltc"],
  ...both("xmr", ["btc", "eth", "usdt", "usdc", "sol", "ltc", "zec"]),
].map(([a, b]) => `${a}-to-${b}`);

export function parsePair(slug) {
  if (!PAIRS.includes(slug)) return null;
  const [a, b] = slug.split("-to-");
  return { slug, a, b, from: COINS[a], to: COINS[b], priv: !!(COINS[a].priv || COINS[b].priv) };
}

// If longer than 60 characters, the short form is used so it isn't cut off in search results
const fit = (long, short) => (long.length <= 60 ? long : short);
export const pairTitle = (p) => p.priv
  ? fit(`Swap ${p.from.sym} to ${p.to.sym} — Private ${p.from.name} to ${p.to.name}, No KYC | Merit`, `Swap ${p.from.sym} to ${p.to.sym} Privately, No KYC | Merit`)
  : fit(`Swap ${p.from.sym} to ${p.to.sym} — Best ${p.from.sym}/${p.to.sym} Rate, 0% Added Fee | Merit`, `Swap ${p.from.sym} to ${p.to.sym} — Best Rate, 0% Added Fee | Merit`);
export const pairDesc = (p) => p.priv
  ? `Swap ${p.from.name} (${p.from.sym}) to ${p.to.name} (${p.to.sym}) privately: Houdini routes it through two separate exchanges. No sign-up, no KYC.`
  : `Swap native ${p.from.name} (${p.from.sym}) to ${p.to.name} (${p.to.sym}) at the best rate from THORChain, NEAR Intents, Chainflip and more. 0% added.`;
// With the live price on the server (functions/swap/[slug].js): short, so it isn't cut off in search results
export const pairDescLive = (p, rate) => `1 ${p.from.sym} ≈ ${rate} ${p.to.sym} right now. Swap native ${p.from.name} to ${p.to.name} at the best live cross-chain rate. 0% added.`;

// Extra sections for the most searched pairs (Ahrefs: btc to xmr, xmr to btc, eth to btc, btc to eth, btc to usdt).
// Verified information only: update this if route support or behaviour changes.
const EXTRA = {
  "btc-to-eth": [
    { h: "Which routes handle BTC to ETH", p: [
      "BTC ↔ ETH is one of the deepest cross-chain pairs, so it's where comparing routes pays off most. THORChain, Maya, NEAR Intents, Chainflip and Relay can all quote it, and the best one changes from minute to minute with each route's liquidity and fees.",
      "For a large swap, THORChain can spread the trade over time (a streaming swap), which lowers price impact. Merit offers this as an option when THORChain is the route.",
    ] },
    { h: "Before you send", p: [
      "You only need an Ethereum address to receive ETH; no ETH is needed in that wallet to get paid. Send the BTC from a wallet you control: THORChain and Maya refund to the address the BTC came from, so an exchange withdrawal can make a refund slow to recover.",
    ] },
  ],
  "eth-to-btc": [
    { h: "Which routes handle ETH to BTC", p: [
      "ETH ↔ BTC is one of the deepest cross-chain pairs. THORChain, Maya, NEAR Intents, Chainflip and Relay can all quote it, so Merit compares them for your exact amount and highlights the best payout.",
      "You'll pay a small Ethereum network fee in ETH when you send, so keep a little extra ETH in the wallet. The BTC payout lands on your Bitcoin address once the route settles; Bitcoin then needs its usual confirmations before most wallets show the coins as final.",
    ] },
    { h: "Bitcoin address types", p: [
      "Native SegWit (bc1q…) and Taproot (bc1p…) addresses work on every route and keep the payout fee low. Older addresses starting with 1 or 3 work too. Merit checks the address format before you continue.",
    ] },
  ],
  "btc-to-usdt": [
    { h: "Which USDT you receive", p: [
      "This page pays out USDT on Ethereum (ERC-20). In the swap you can pick another network for USDT instead, such as Tron, BNB Chain or Solana; transfers on those networks usually cost far less to move later. Make sure your receiving address matches the network you choose.",
      "Routes that quote BTC → USDT include THORChain, NEAR Intents, Chainflip, Relay and BOB Gateway, depending on the network. Merit compares whichever ones support your choice.",
    ] },
  ],
  "btc-to-xmr": [
    { h: "How Merit's private BTC to XMR route works", p: [
      "Every XMR swap on Merit runs through Private mode, powered by Houdini: your BTC goes to one exchange, the value moves through a second one, and XMR is paid to your Monero address. Neither exchange sees both ends, so the BTC you sent and the XMR you receive aren't linked on-chain.",
      "Use a fresh Monero subaddress (starting with 8) for each swap. Newly received XMR is locked for 10 blocks, about 20 minutes, before you can spend it; that's normal.",
      "THORChain has announced native Monero swaps, but there's no live XMR pool on it yet. Merit will compare it as a second route once there is.",
    ] },
  ],
  "xmr-to-btc": [
    { h: "How Merit's private XMR to BTC route works", p: [
      "Every XMR swap on Merit runs through Private mode, powered by Houdini: your XMR goes to one exchange, the value moves through a second one, and BTC is paid to your Bitcoin address. Neither exchange sees both ends.",
      "Your refund address has to be a Monero address, because that's where unswapped XMR goes back. Monero deposits need 10 confirmations, about 20 minutes, before the swap starts.",
      "THORChain has announced native Monero swaps, but there's no live XMR pool on it yet. Merit will compare it as a second route once there is.",
    ] },
  ],
};

// Page content: headings, paragraphs, FAQ and related pairs (both prerendered into HTML and shown in React)
export function pairContent(p) {
  const A = p.from, B = p.to;
  const related = PAIRS.filter((s) => s !== p.slug && (s.startsWith(`${p.a}-to-`) || s.endsWith(`-to-${p.b}`) || s === `${p.b}-to-${p.a}`)).slice(0, 12);
  if (p.priv) return { ...privContent(p, A, B, related), extra: EXTRA[p.slug] || [] };
  return {
    extra: EXTRA[p.slug] || [],
    h1: `Swap ${A.name} (${A.sym}) to ${B.name} (${B.sym})`,
    lead: `Get the best ${A.sym} → ${B.sym} rate in one place. Merit asks every major cross-chain route for a live price, shows them side by side and lets you swap through the best one — with 0% added on top. Native ${A.sym} in, native ${B.sym} out.`,
    sections: [
      { h: `How to swap ${A.sym} to ${B.sym}`, list: [
        `Enter how much ${A.sym} you want to swap. Merit instantly compares the routes and picks the best price — you can also choose another route yourself.`,
        `Paste ${B.addr} where you want to receive ${B.sym}. For routes that need one, add your ${A.sym} refund address too.`,
        `Send the exact ${A.sym} amount shown to the one-time deposit address from any self-custody wallet, or connect a wallet if the route asks for it. Your ${B.sym} is paid out to your address automatically.`,
      ] },
      { h: `About ${A.name} and ${B.name}`, p: [A.about, B.about] },
      { h: "Time and fees", p: [
        `Deposits on ${A.net} usually confirm in ${A.conf}; payouts on ${B.net} then take ${B.conf}. Merit shows the estimated time for every route before you swap.`,
        `Merit adds no fee. Each route's own liquidity, solver and network fees are already included in the amount you see, and every swap has a minimum payout — if the price moves past it, you are refunded instead.`,
      ] },
    ],
    faq: [
      [`Is there a fee to swap ${A.sym} to ${B.sym} on Merit?`, `Merit itself charges 0%. The route you pick (Merit shows its name next to each quote) and the blockchains charge their usual fees, which are already included in the amount you see.`],
      [`Do I need an account to swap ${A.sym} to ${B.sym}?`, `No. There is no sign-up, email or KYC on Merit. You only need ${B.addr} to receive ${B.sym} and a self-custody wallet holding ${A.sym}.`],
      [`Which route gives the best ${A.sym} to ${B.sym} rate?`, `It changes all the time. Merit checks every available route for your exact amount in real time and highlights the best price at that moment.`],
      [`Is it a native swap?`, `Yes. You send native ${A.sym} on ${A.net} and receive native ${B.sym} on ${B.net} — no wrapped tokens to unwind.`],
      [`What happens if the swap can't complete?`, `The route refunds your ${A.sym}: THORChain and Maya return it to the address you sent from, while NEAR Intents, Relay, Chainflip, BOB Gateway and Layerswap return it to the refund address you entered.`],
      ...(B.sym === "ZEC" ? [[`Can I receive shielded ZEC?`, `Yes. Paste a shielded Zcash address (starting with u1) and Merit routes the swap through NEAR Intents, which pays out straight into the shielded pool. Your ${A.sym} deposit is still public on ${A.net}, and the payout amount and timing can be matched with it, so for extra privacy wait a while before spending from that address.`]] : []),
      ...(A.sym === "ZEC" ? [[`Can I send from a shielded wallet?`, `Yes, on the NEAR Intents route: send to the one-time deposit address from your shielded wallet and enter a refund address (a shielded u1 address works). THORChain and Maya refund to the address you sent from, which a shielded sender doesn't have, so use NEAR Intents for shielded deposits.`]] : []),
    ],
    related: related.map((s) => { const r = parsePair(s); return { slug: s, label: `${r.from.sym} to ${r.to.sym}` }; }),
  };
}

// Monero pairs: Private mode (Houdini) copy. No fee claims: the route's fees are shown included in the quote.
function privContent(p, A, B, related) {
  // The Private route (Houdini) only accepts a transparent (t1) address for Zcash
  const ad = (x) => (x.sym === "ZEC" ? "a transparent Zcash address (starting with t1)" : x.addr);
  const ab = (x) => (x.sym === "ZEC" ? "Zcash is a privacy-focused cryptocurrency with optional shielded transactions. Private swaps pay out to and refund to transparent (t1) addresses; you can shield the ZEC in your wallet afterwards." : x.about);
  const zFaq = A.sym === "ZEC"
    ? [[`Can I send from a shielded Zcash wallet?`, `Yes. Send to the one-time deposit address from your shielded wallet as usual. The refund address has to be a transparent (t1) address, because that's the only kind the private route can pay back to.`]]
    : B.sym === "ZEC"
      ? [[`Can I receive shielded ZEC?`, `Not directly: the private route pays out to a transparent (t1) address. Once the ZEC arrives, shield it in your wallet (Zashi and other Zcash wallets do this in one tap). For a direct payout to a shielded u1 address from BTC, ETH or other coins, use the normal Swap tab, where NEAR Intents supports it.`]]
      : [];
  return {
    h1: `Swap ${A.name} (${A.sym}) to ${B.name} (${B.sym}) privately`,
    lead: `Swap ${A.sym} to ${B.sym} without an account or KYC. Merit's Private mode, powered by Houdini, sends your swap through two separate exchanges, so the coins you receive aren't linked on-chain to the ones you sent.`,
    sections: [
      { h: `How to swap ${A.sym} to ${B.sym}`, list: [
        `Open the Private tab (this page already does), pick ${A.sym} and ${B.sym}, and enter the amount. Press Get private quote to see the best private rate.`,
        `Paste ${ad(B)} where you want to receive ${B.sym}. Add a ${A.sym} refund address too, in case the swap can't complete.`,
        `Send the exact ${A.sym} amount to the one-time deposit address from any wallet. Your ${B.sym} arrives at your address once both exchange hops are done.`,
      ] },
      { h: `About ${A.name} and ${B.name}`, p: [ab(A), ab(B)] },
      { h: "Time and fees", p: [
        `A private swap takes longer than a direct one: usually ${A.sym === "XMR" || B.sym === "XMR" ? "30–60 minutes" : "20–40 minutes"}, because it goes through two exchanges and ${A.net} deposits need ${A.conf} to confirm. Merit shows the estimated time before you swap.`,
        `The private route's fees and spreads are already included in the amount you see. Every quote is valid for a short time; if it expires, simply ask for a new one.`,
      ] },
    ],
    faq: [
      [`Can I swap ${A.sym} to ${B.sym} without KYC?`, `Yes. Merit has no sign-up, email or KYC. You only need ${ad(B)} to receive ${B.sym} and a wallet holding ${A.sym}.`],
      [`How does the private swap work?`, `Houdini routes your swap through two separate exchanges. The exchange that receives your ${A.sym} never sees where your ${B.sym} goes, and the one that pays out never sees where it came from.`],
      [`How long does a ${A.sym} to ${B.sym} swap take?`, `Usually under an hour. ${A.name} deposits need ${A.conf}, and the two exchange hops add some time on top.`],
      [`What is the minimum amount?`, `It depends on the route and changes with the market. Merit shows the current minimum as soon as you enter an amount.`],
      [`What happens if the swap can't complete?`, `Your ${A.sym} is returned to the refund address you entered.`],
      ...zFaq,
    ],
    related: related.map((s) => { const r = parsePair(s); return { slug: s, label: `${r.from.sym} to ${r.to.sym}` }; }),
  };
}

// The version written into the root of index.html at build time, readable without JavaScript
export function pairStaticHtml(p) {
  const c = pairContent(p);
  const e = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return `<main class="pair-static"><h1>${e(c.h1)}</h1><p>${e(c.lead)}</p><!--pair-live-->${[...c.sections, ...c.extra].map((s) => `<h2>${e(s.h)}</h2>${s.list ? `<ol>${s.list.map((x) => `<li>${e(x)}</li>`).join("")}</ol>` : ""}${(s.p || []).map((x) => `<p>${e(x)}</p>`).join("")}`).join("")}<h2>FAQ</h2>${c.faq.map(([q, a]) => `<h3>${e(q)}</h3><p>${e(a)}</p>`).join("")}<h2>Related swaps</h2><ul>${c.related.map((r) => `<li><a href="/swap/${r.slug}">Swap ${e(r.label)}</a></li>`).join("")}</ul></main>`;
}

// Structured data for the FAQ (can appear as Q&A in Google)
export function pairJsonLd(p) {
  const c = pairContent(p);
  return JSON.stringify({ "@context": "https://schema.org", "@type": "FAQPage", mainEntity: c.faq.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) });
}

// Table values from the server's price summary (functions/_shared/pairquote.js): best route, 1-unit rate, conversion table
export const niceAmount = (x) => { const p = 10 ** Math.floor(Math.log10(x)), m = x / p; return Number(((m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p).toPrecision(6)); };
const fix = (x) => Number(x.toPrecision(6));
export function snapView(s) {
  const best = s.routes[0], rate = best.out / s.amt;
  // Round amounts: the power of 10 where 1 unit is around $2,000 (BTC: 0.01–1, ETH: 0.1–10, USDT: 100–10,000)
  const u = 10 ** Math.round(Math.log10(2000 / s.pa));
  const rows = [10, 5, 1, 0.5, 0.1].map((k) => { const a = fix(k * u); return { a, b: fix(a * rate), u: a * s.pa }; });
  return { best, rate, rows };
}

// All pairs page (/pairs): grouped by the coin you sell
export function pairGroups() {
  // Order: Monero before XRP (right after Solana)
  const order = Object.keys(COINS).filter((k) => k !== "xmr");
  order.splice(order.indexOf("xrp"), 0, "xmr");
  return order.map((k) => ({ key: k, coin: COINS[k], pairs: PAIRS.filter((s) => s.startsWith(`${k}-to-`)).map(parsePair) })).filter((g) => g.pairs.length);
}
export function pairsStaticHtml() {
  const e = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return `<main class="pair-static"><h1>Crypto swap pairs</h1><p>Swap native coins across chains. Every pair compares THORChain, Maya, NEAR Intents, Chainflip, Relay, BOB Gateway and Layerswap live, with 0% added fee. Monero (XMR) pairs use Private mode, powered by Houdini.</p>`
    + pairGroups().map((g) => `<h2>Swap ${e(g.coin.name)} (${e(g.coin.sym)})</h2><ul>${g.pairs.map((p) => `<li><a href="/swap/${p.slug}">Swap ${e(p.from.sym)} to ${e(p.to.sym)}</a></li>`).join("")}</ul>`).join("") + `</main>`;
}
