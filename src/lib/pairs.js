// Coin pair pages (/swap/btc-to-eth): used both in the browser and at build time (vite.config.js).
// Nothing browser- or React-specific belongs in this file.

// def: the amount a pair page starts with (a few thousand dollars or more, above every route's minimum)
export const COINS = {
  btc: { def: "0.3", cg: "bitcoin", sym: "BTC", name: "Bitcoin", id: "BTC.BTC", net: "the Bitcoin network", conf: "10–30 minutes (1–2 block confirmations)", addr: "a Bitcoin address (starting with bc1, 1 or 3)",
    about: "Bitcoin is the original cryptocurrency and the largest by market value. MeritSwap swaps native BTC on the Bitcoin network — not a wrapped token on another chain." },
  eth: { def: "5", cg: "ethereum", sym: "ETH", name: "Ethereum", id: "ETH.ETH", net: "Ethereum mainnet", conf: "about 1–3 minutes", addr: "an Ethereum address (starting with 0x)",
    about: "Ether is the native asset of Ethereum, the largest smart-contract network. Swaps to ETH are paid out on Ethereum mainnet to any 0x address you control." },
  sol: { def: "100", cg: "solana", sym: "SOL", name: "Solana", id: "SOL.SOL", net: "Solana", conf: "a few seconds", addr: "a Solana address",
    about: "SOL is the native token of Solana, a fast, low-fee blockchain. MeritSwap delivers native SOL directly to your Solana wallet address." },
  xrp: { def: "5000", cg: "ripple", sym: "XRP", name: "XRP", id: "XRP.XRP", net: "the XRP Ledger", conf: "a few seconds", addr: "an XRP Ledger address (starting with r)",
    about: "XRP is the native asset of the XRP Ledger, known for settling payments in seconds. Some exchanges require a destination tag; self-custody wallets usually don't." },
  doge: { def: "50000", cg: "dogecoin", sym: "DOGE", name: "Dogecoin", id: "DOGE.DOGE", net: "the Dogecoin network", conf: "about 5–15 minutes", addr: "a Dogecoin address (starting with D)",
    about: "Dogecoin is one of the oldest and most traded proof-of-work coins. MeritSwap swaps native DOGE on its own chain, with no wrapping." },
  ltc: { def: "100", cg: "litecoin", sym: "LTC", name: "Litecoin", id: "LTC.LTC", net: "the Litecoin network", conf: "about 5–15 minutes", addr: "a Litecoin address (starting with ltc1, L or M)",
    about: "Litecoin is a long-running Bitcoin-style network with faster blocks and low fees, often used to move value quickly between wallets." },
  bch: { def: "20", cg: "bitcoin-cash", sym: "BCH", name: "Bitcoin Cash", id: "BCH.BCH", net: "the Bitcoin Cash network", conf: "about 10–30 minutes", addr: "a Bitcoin Cash address (bitcoincash: or q…)",
    about: "Bitcoin Cash is a Bitcoin fork with larger blocks and low fees. MeritSwap swaps native BCH on its own chain." },
  bnb: { def: "10", cg: "binancecoin", sym: "BNB", name: "BNB", id: "BSC.BNB", net: "BNB Chain", conf: "under a minute", addr: "a BNB Chain address (starting with 0x)",
    about: "BNB is the native asset of BNB Chain, an EVM network with low fees. Swaps to BNB are paid out on BNB Chain to any 0x address." },
  avax: { def: "500", cg: "avalanche-2", sym: "AVAX", name: "Avalanche", id: "AVAX.AVAX", net: "the Avalanche C-Chain", conf: "a few seconds", addr: "an Avalanche C-Chain address (starting with 0x)",
    about: "AVAX is the native token of Avalanche's C-Chain, an EVM network with fast finality." },
  trx: { def: "30000", cg: "tron", sym: "TRX", name: "Tron", id: "TRON.TRX", net: "the Tron network", conf: "about a minute", addr: "a Tron address (starting with T)",
    about: "TRX is the native token of Tron, a network widely used for low-cost stablecoin transfers." },
  atom: { def: "2000", cg: "cosmos", sym: "ATOM", name: "Cosmos", id: "GAIA.ATOM", net: "the Cosmos Hub", conf: "under a minute", addr: "a Cosmos address (starting with cosmos1)",
    about: "ATOM is the native token of the Cosmos Hub, the center of the interchain ecosystem." },
  zec: { def: "20", cg: "zcash", sym: "ZEC", name: "Zcash", id: "ZEC.ZEC", net: "the Zcash network", conf: "about 10–20 minutes", addr: "a Zcash address (shielded u1 or transparent t1)",
    about: "Zcash is a privacy-focused cryptocurrency. MeritSwap can pay out to a shielded (u1) address through NEAR Intents, so the ZEC you receive lands straight in the shielded pool. Transparent (t1) addresses work on every route." },
  usdt: { def: "10000", cg: "tether", sym: "USDT", name: "Tether", id: "ETH.USDT-0XDAC17F958D2EE523A2206206994597C13D831EC7", net: "Ethereum (ERC-20)", conf: "about 1–3 minutes", addr: "an Ethereum address (starting with 0x)",
    about: "USDT is the largest US-dollar stablecoin. This page swaps the ERC-20 version on Ethereum; other networks can be picked in the swap." },
  usdc: { def: "10000", cg: "usd-coin", sym: "USDC", name: "USD Coin", id: "ETH.USDC-0XA0B86991C6218B36C1D19D4A2E9EB0CE3606EB48", net: "Ethereum (ERC-20)", conf: "about 1–3 minutes", addr: "an Ethereum address (starting with 0x)",
    about: "USDC is a fully reserved US-dollar stablecoin issued by Circle. This page swaps the ERC-20 version on Ethereum." },
  // Monero is Private mode only (Houdini): pages with this coin open the swap screen on the Private tab
  xmr: { def: "20", cg: "monero", sym: "XMR", name: "Monero", id: "XMR.XMR", priv: true, net: "the Monero network", conf: "about 20 minutes (10 confirmations)", addr: "a Monero address (starting with 4 or 8)",
    about: "Monero is the leading privacy coin: amounts, senders and receivers are hidden on its blockchain by default. MeritSwap swaps native XMR through its Private mode, powered by Houdini." },
};

const both = (a, list) => list.flatMap((b) => [[a, b], [b, a]]);
export const PAIRS = [
  ...both("btc", ["eth", "sol", "xrp", "doge", "ltc", "bnb", "usdt", "usdc", "bch", "avax", "trx", "zec", "atom"]),
  ...both("eth", ["sol", "xrp", "doge", "ltc", "bnb", "usdt", "usdc", "avax", "trx"]),
  ...both("sol", ["usdt", "usdc", "xrp", "doge"]),
  ["xrp", "usdt"], ["doge", "usdt"], ["ltc", "usdt"], ["usdt", "xrp"], ["usdt", "doge"], ["usdt", "ltc"],
  ...both("zec", ["eth", "usdt", "sol"]),
  ...both("xmr", ["btc", "eth", "usdt", "usdc", "sol", "ltc", "zec", "trx", "doge"]),
].map(([a, b]) => `${a}-to-${b}`);

export function parsePair(slug) {
  if (!PAIRS.includes(slug)) return null;
  const [a, b] = slug.split("-to-");
  return { slug, a, b, from: COINS[a], to: COINS[b], priv: !!(COINS[a].priv || COINS[b].priv) };
}

// If longer than 60 characters, the short form is used so it isn't cut off in search results
const fit = (long, short) => (long.length <= 60 ? long : short);
export const pairTitle = (p) => p.priv
  ? fit(`Swap ${p.from.sym} to ${p.to.sym} — Private ${p.from.name} to ${p.to.name}, No KYC | MeritSwap`, `Swap ${p.from.sym} to ${p.to.sym} Privately, No KYC | MeritSwap`)
  : p.to.sym === "ZEC" ? fit(`Swap ${p.from.sym} to ZEC — Shielded u1 Payouts, 0% Added Fee | MeritSwap`, `Swap ${p.from.sym} to ZEC — Shielded Payouts, 0% Added | MeritSwap`)
  : fit(`Swap ${p.from.sym} to ${p.to.sym} — Best ${p.from.sym}/${p.to.sym} Rate, 0% Added Fee | MeritSwap`, `Swap ${p.from.sym} to ${p.to.sym} — Best Rate, 0% Added Fee | MeritSwap`);
export const pairDesc = (p) => p.priv
  ? `Swap ${p.from.name} (${p.from.sym}) to ${p.to.name} (${p.to.sym}) privately: Houdini routes it through two separate exchanges. No sign-up, no KYC.`
  : p.to.sym === "ZEC" ? `Swap native ${p.from.name} (${p.from.sym}) to Zcash (ZEC) at the best rate, paid to a shielded u1 or transparent t1 address. 0% added, no account.`
  : p.from.sym === "ZEC" ? `Swap Zcash (ZEC) to native ${p.to.name} (${p.to.sym}) at the best rate. Send from a shielded or transparent wallet. 0% added, no account.`
  : `Swap native ${p.from.name} (${p.from.sym}) to ${p.to.name} (${p.to.sym}) at the best rate from THORChain, NEAR Intents, RIFT and more. 0% added.`;
// With the live price on the server (functions/swap/[slug].js): short, so it isn't cut off in search results
// The date shows searchers the rate is current ("1 BTC ≈ 122.4 XMR (16 Dec 2026)")
const today = () => new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
export const pairDescLive = (p, rate) => `1 ${p.from.sym} ≈ ${rate} ${p.to.sym} (${today()}). ` + (p.priv
  ? `Swap ${p.from.name} to ${p.to.name} privately through two separate exchanges. No sign-up, no KYC.`
  : p.to.sym === "ZEC"
  ? `Swap native ${p.from.name} to Zcash, paid to a shielded u1 or transparent t1 address. 0% added.`
  : `Swap native ${p.from.name} to ${p.to.name} at the best live cross-chain rate. 0% added.`);

// Extra sections for the most searched pairs (Ahrefs: btc to xmr, xmr to btc, eth to btc, btc to eth, btc to usdt).
// Verified information only: update this if route support or behaviour changes.
const EXTRA = {
  "btc-to-eth": [
    { h: "Which routes handle BTC to ETH", p: [
      "BTC ↔ ETH is one of the deepest cross-chain pairs, so it's where comparing routes pays off most. THORChain, Maya, NEAR Intents, RIFT and Relay can all quote it, and the best one changes from minute to minute with each route's liquidity and fees.",
      "For a large swap, THORChain can spread the trade over time (a streaming swap), which lowers price impact. MeritSwap offers this as an option when THORChain is the route.",
    ] },
    { h: "Before you send", p: [
      "You only need an Ethereum address to receive ETH; no ETH is needed in that wallet to get paid. Send the BTC from a wallet you control: THORChain and Maya refund to the address the BTC came from, so an exchange withdrawal can make a refund slow to recover.",
    ] },
    { h: "Receiving ETH on Base or Arbitrum", p: [
      "If you plan to use the ETH on Base or Arbitrum, pick ETH on that network in the swap instead of Ethereum mainnet. It arrives there directly, and moving it later costs a fraction of mainnet fees. Most wallets use the same 0x address on all three networks.",
    ] },
    { h: "Swapping a large amount of BTC", p: [
      "Price impact grows with the size of a swap. For large amounts THORChain can stream the swap in smaller parts over a few minutes to get a better average price, and MeritSwap can split a swap across two routes when that pays more. The quote shows the expected payout and time for each option before you confirm.",
    ] },
    { h: "How long BTC to ETH takes", p: [
      "Bitcoin deposits need 1–2 block confirmations, usually 10–30 minutes, before the route swaps. The ETH payout then lands within a few minutes. MeritSwap gives each swap a tracking link, so you can close the tab and check back later.",
    ] },
  ],
  "eth-to-btc": [
    { h: "Which routes handle ETH to BTC", p: [
      "ETH ↔ BTC is one of the deepest cross-chain pairs. THORChain, Maya, NEAR Intents, RIFT and Relay can all quote it, so MeritSwap compares them for your exact amount and highlights the best payout.",
      "You'll pay a small Ethereum network fee in ETH when you send, so keep a little extra ETH in the wallet. The BTC payout lands on your Bitcoin address once the route settles; Bitcoin then needs its usual confirmations before most wallets show the coins as final.",
    ] },
    { h: "Bitcoin address types", p: [
      "Native SegWit (bc1q…) and Taproot (bc1p…) addresses work on every route and keep the payout fee low. Older addresses starting with 1 or 3 work too. MeritSwap checks the address format before you continue.",
    ] },
    { h: "Sending ETH from an exchange or a wallet", p: [
      "Send from a wallet you control when you can. THORChain and Maya refund to the address the ETH came from, which for an exchange withdrawal is the exchange's wallet, not yours. NEAR Intents, Relay and RIFT refund to the address you enter instead, so if you have to send from an exchange, pick one of those routes in the quote list.",
    ] },
    { h: "Swapping a large amount of ETH", p: [
      "Price impact grows with the size of a swap. For large amounts THORChain can stream the swap in smaller parts over a few minutes to get a better average price, and MeritSwap can split a swap across two routes when that pays more. The quote shows the expected payout and time for each option before you confirm.",
    ] },
    { h: "How long ETH to BTC takes", p: [
      "Ethereum deposits confirm in about 1–3 minutes, then the route sends the BTC. Most swaps finish within 10–30 minutes, depending on the route and on Bitcoin's block times; streaming swaps take a little longer. MeritSwap gives each swap a tracking link, so you can close the tab and check back later.",
    ] },
  ],
  "btc-to-usdt": [
    { h: "Which USDT you receive", p: [
      "This page pays out USDT on Ethereum (ERC-20). In the swap you can pick another network for USDT instead, such as Tron, BNB Chain or Solana; transfers on those networks usually cost far less to move later. Make sure your receiving address matches the network you choose.",
      "Routes that quote BTC → USDT include THORChain, NEAR Intents, RIFT, Relay and BOB Gateway, depending on the network. MeritSwap compares whichever ones support your choice.",
    ] },
    { h: "Picking the USDT network", p: [
      "USDT on Tron is cheap to move and widely accepted by exchanges and payment apps. USDT on Ethereum is the most widely supported in DeFi, but sending it later costs more in network fees. BNB Chain and Solana sit in between. Pick the network where you'll use the USDT, and paste an address from that same network.",
    ] },
    { h: "Sending your BTC", p: [
      "Send the BTC from a wallet you control. THORChain and Maya refund to the address the BTC came from, so a withdrawal straight from an exchange can make a refund hard to recover. Bitcoin deposits need 1–2 confirmations before the swap runs; the USDT then arrives within minutes.",
    ] },
    { h: "Swapping a large amount of BTC", p: [
      "Price impact grows with the size of a swap. For large amounts THORChain can stream the swap in smaller parts over a few minutes to get a better average price, and MeritSwap can split a swap across two routes when that pays more. The quote shows the expected payout and time for each option before you confirm.",
    ] },
  ],
  "btc-to-xmr": [
    { h: "How MeritSwap's private BTC to XMR route works", p: [
      "Every XMR swap on MeritSwap runs through Private mode, powered by Houdini: your BTC goes to one exchange, the value moves through a second one, and XMR is paid to your Monero address. Neither exchange sees both ends, so the BTC you sent and the XMR you receive aren't linked on-chain.",
      "Use a fresh Monero subaddress (starting with 8) for each swap. Newly received XMR is locked for 10 blocks, about 20 minutes, before you can spend it; that's normal.",
      "THORChain has announced native Monero swaps, but there's no live XMR pool on it yet. MeritSwap will compare it as a second route once there is.",
    ] },
    { h: "Why swap BTC to XMR", p: [
      "Every Bitcoin transaction is public: anyone can see the amounts and follow coins from one address to the next. Monero hides the sender, the receiver and the amount of every transaction by default. Swapping BTC to XMR is how many people get that privacy for funds that started on a public chain.",
    ] },
    { h: "What stays visible after a private swap", p: [
      "Your BTC deposit is an ordinary Bitcoin transaction, so it stays public on the Bitcoin chain like any other payment. What Private mode breaks is the link: the XMR you receive isn't tied on-chain to that deposit.",
      "To keep it that way, avoid sending the XMR straight back to an exchange account in your name, and don't move the same unusual amount onward right after the swap.",
    ] },
    { h: "Choosing a Monero wallet", p: [
      "Use a wallet that holds your own keys, such as Feather Wallet, Cake Wallet or the official Monero GUI wallet. A fresh subaddress for each swap keeps separate swaps from being grouped by address, and your coins are under your control the moment they arrive.",
      "MeritSwap adds 0% to the swap. The private route's spread for its two exchange hops and the network fees are already included in the amount the quote shows.",
    ] },
  ],
  "xmr-to-btc": [
    { h: "How MeritSwap's private XMR to BTC route works", p: [
      "Every XMR swap on MeritSwap runs through Private mode, powered by Houdini: your XMR goes to one exchange, the value moves through a second one, and BTC is paid to your Bitcoin address. Neither exchange sees both ends.",
      "Your refund address has to be a Monero address, because that's where unswapped XMR goes back. Monero deposits need 10 confirmations, about 20 minutes, before the swap starts.",
      "THORChain has announced native Monero swaps, but there's no live XMR pool on it yet. MeritSwap will compare it as a second route once there is.",
    ] },
    { h: "Why swap XMR to BTC", p: [
      "Bitcoin is accepted in far more places than Monero, and several large exchanges have stopped offering XMR in some regions. MeritSwap turns XMR into native BTC without an exchange account, sign-up or KYC.",
    ] },
    { h: "Sending your XMR", p: [
      "Send the exact amount the quote shows in one transfer, from a wallet you control. Monero wallets add the network fee on top, so keep a little extra XMR in the wallet.",
      "Avoid sending from an exchange: if the swap has to be refunded, the XMR goes back to the refund address you entered, so that address must be a Monero wallet of your own.",
    ] },
    { h: "After the BTC arrives", p: [
      "The BTC payout is a normal Bitcoin transaction and is public from then on, but no direct on-chain transfer links it back to the Monero you sent. Use a fresh Bitcoin address for each swap so separate payouts can't be grouped by address.",
      "MeritSwap adds 0% to the swap. The private route's spread for its two exchange hops and the network fees are already included in the amount the quote shows.",
    ] },
  ],
  "usdt-to-xmr": [
    { h: "Why swap USDT to XMR", p: [
      "USDT is a token its issuer controls: Tether can freeze the USDT held at any address, and every transfer is public on Ethereum. Monero has no issuer who can freeze it, and its blockchain hides the sender, the receiver and the amount by default.",
      "The trade-off is price: USDT holds a dollar value, XMR moves with the market. Many people swap only part of their stablecoins, or swap back to USDT later on the same page in reverse.",
    ] },
    { h: "Before you send USDT", p: [
      "This page swaps USDT on Ethereum (ERC-20). Sending it needs a small Ethereum network fee paid in ETH, so keep a little ETH in the same wallet. Send the exact USDT amount the quote shows, in one transfer, from a wallet you control.",
    ] },
  ],
  "usdc-to-xmr": [
    { h: "Why swap USDC to XMR", p: [
      "USDC is issued by Circle, which can block the USDC held at an address, and every transfer is public on Ethereum. Monero has no issuer and hides the sender, the receiver and the amount of every transaction by default.",
      "This page swaps USDC on Ethereum (ERC-20). Sending it needs a small network fee paid in ETH, so keep a little ETH in the same wallet.",
    ] },
  ],
  "eth-to-xmr": [
    { h: "Why swap ETH to XMR", p: [
      "Everything on Ethereum is public: anyone who knows your address can see its balance, every token it holds and every transfer it ever made. Monero hides the sender, the receiver and the amount of each transaction by default, so XMR is where many people keep the part of their funds they don't want on display.",
      "The private route also breaks the link between the two ends: the ETH you send and the XMR you receive aren't tied together on-chain.",
    ] },
    { h: "Before you send ETH", p: [
      "This page swaps native ETH on Ethereum mainnet. Send the exact ETH amount the quote shows, in one transfer, from a wallet you control, and keep a little extra ETH in the wallet for the network fee.",
    ] },
  ],
  "sol-to-xmr": [
    { h: "Why swap SOL to XMR", p: [
      "Solana is fast and cheap, but it's also fully public: explorers show every balance and transfer of an address in real time. Swapping SOL to XMR moves the value to a chain that hides the sender, the receiver and the amount by default.",
      "Solana itself confirms in seconds, so almost all of the waiting is the two exchange hops and Monero's own 10-block lock on the XMR you receive.",
    ] },
    { h: "Before you send SOL", p: [
      "Send from a Solana wallet you control, such as Phantom, Solflare or Backpack, and keep a little SOL (0.01 is plenty) for the network fee. Send the exact amount the quote shows in one transfer.",
    ] },
  ],
  "ltc-to-xmr": [
    { h: "Why swap LTC to XMR", p: [
      "Litecoin works like Bitcoin: every regular transaction is public and can be followed from address to address. Monero hides the sender, the receiver and the amount by default. LTC's low fees and 2.5-minute blocks make it one of the cheaper coins to start a private swap from.",
    ] },
    { h: "Before you send LTC", p: [
      "Send from a regular Litecoin address (ltc1, L or M) in a wallet you control, in one transfer, for the exact amount the quote shows. The swap starts once the deposit has the confirmations the exchange needs, usually a few blocks.",
    ] },
  ],
  "xmr-to-usdt": [
    { h: "Why swap XMR to USDT", p: [
      "USDT holds a dollar value, so swapping XMR to USDT locks in a price without selling through an exchange account. MeritSwap pays USDT on Ethereum (ERC-20) straight to your own address.",
      "Once it arrives, the USDT is public on Ethereum like any token. To move it later you'll need a little ETH in the same wallet for the network fee.",
    ] },
  ],
  "xmr-to-eth": [
    { h: "Why swap XMR to ETH", p: [
      "ETH is what you need for anything on Ethereum: paying network fees, using apps or holding the chain's main asset. The private route pays native ETH to your 0x address, and no direct on-chain transfer links that payout to the XMR you sent.",
      "From the moment it arrives, the ETH is public like every Ethereum balance. Use a fresh address if you don't want it grouped with your other activity.",
    ] },
  ],
  "xmr-to-sol": [
    { h: "Why swap XMR to SOL", p: [
      "SOL pays for everything on Solana and moves in seconds for a fraction of a cent. The private route pays native SOL to your Solana address, with no on-chain link back to the XMR you sent.",
      "The SOL is public from the moment it arrives. A fresh address keeps it apart from your other Solana activity.",
    ] },
  ],
  "xmr-to-ltc": [
    { h: "Why swap XMR to LTC", p: [
      "Litecoin is widely accepted by payment processors and cheap to send, which makes it a practical way to spend value held in Monero. The private route pays native LTC to your address, with no on-chain link back to the XMR you sent.",
    ] },
  ],
};

// Longer sections for the most searched pairs. Their translations live in ui-strings; a section flagged
// en: true is left out of translated pages until it is translated.
const EXTRA_EN = {
 "btc-to-xmr": [
  {
   "h": "How much XMR do I get for 1 BTC?",
   "p": [
    "The live rate at the top of this page is what the private route quotes right now for your amount. It already includes the route's costs: Houdini says its partners' fees for private swaps average about 2%, plus the Bitcoin and Monero network fees. MeritSwap adds nothing on top, so the XMR amount in the quote is what you should receive.",
    "The rate moves with the market, so a quote is only valid for a short time. If it expires before you send, ask for a new one rather than paying an old deposit address."
   ]
  },
  {
   "h": "Before you send: Bitcoin confirmations and the network fee",
   "p": [
    "The private route starts the swap once your Bitcoin deposit is confirmed. A Bitcoin block comes about every 10 minutes, so pick a normal or priority fee in your wallet: a deposit with a very low fee can wait in the mempool for hours.",
    "Send the exact BTC amount shown, in one transaction, from a wallet you control. Your wallet adds the network fee on top of that amount; don't subtract it from the amount you send."
   ]
  },
  {
   "h": "Your Monero address: 4, 8 and subaddresses",
   "p": [
    "A Monero primary address starts with 4; a subaddress starts with 8. Both work for receiving. A fresh subaddress for each swap is the better choice, because separate payments to different subaddresses can't be grouped together by address.",
    "Copy the address from your wallet rather than typing it, and check the first and last few characters in the confirm screen. A payout to a wrong address can't be reversed by anyone."
   ]
  },
  {
   "h": "If a swap cannot complete: how refunds work",
   "p": [
    "If the private route can't complete the swap, for example because the deposit arrives after the quote has expired or doesn't match it, it returns the BTC to the Bitcoin refund address you entered. That's why the refund address has to be a Bitcoin address in a wallet you control, not an exchange deposit address.",
    "Keep the tracking link MeritSwap gives you. It shows each stage of the swap, and if you lose it, Where's my swap finds the swap from your deposit transaction."
   ]
  },
  {
   "h": "Swap, P2P or atomic swap: three ways to turn BTC into XMR",
   "p": [
    "An instant swap like this one is the fastest and simplest: one deposit, one payout, usually done in under an hour. Peer-to-peer markets let you trade with another person directly, but you have to find a counterparty and trust an escrow. BTC–XMR atomic swaps use open-source software so neither side can cheat, with no middleman at all, but they are slower and need both wallets online during the swap.",
    "If you want no third party involved, atomic swaps are worth a look. If you want XMR in your wallet quickly, an instant private swap is the practical choice."
   ]
  },
  {
   "h": "BTC to XMR for larger amounts",
   "p": [
    "The private route sets a minimum and a maximum per swap, and both move with its partners' liquidity. MeritSwap shows the current minimum as soon as you enter an amount, and the quote tells you if an amount is above what the route can take right now.",
    "For a large amount, the price you get per BTC can be a little lower than for a small swap, because the exchanges have to fill more of the order. Compare the quote with the market rate before you send, and if you plan to swap a large sum over time, check the rate for each swap rather than assuming it stays the same.",
    "Larger swaps are also more likely to be reviewed under the exchange partners' anti-money-laundering rules, which can delay a swap or lead to a request for verification. That applies to any amount that their screening flags, not only large ones."
   ]
  },
  {
   "h": "What Monero hides, and why it matters",
   "p": [
    "Monero uses stealth addresses, ring signatures and confidential amounts, so the chain doesn't show who paid whom or how much. On Bitcoin, anyone who knows one of your addresses can see your balance and connect your payments to each other.",
    "Because no transaction history is visible, every XMR is interchangeable with every other: no coin carries a traceable past that could get it refused. People use it to keep their balance and spending out of public view, and to pay or get paid without exposing their whole history.",
    "Privacy isn't a way around the law. Rules on privacy coins differ by country, and swaps can be taxable. MeritSwap doesn't give legal or tax advice; check what applies where you live."
   ]
  },
  {
   "h": "Common mistakes with BTC to XMR",
   "p": [
    "Sending from an exchange: some exchanges batch or delay withdrawals, which can push your deposit past the quote's validity. Send from your own wallet.",
    "Pasting an exchange's Monero deposit address: the XMR then lands in an account tied to your identity, which undoes the point of a private swap. Receive into your own Monero wallet.",
    "Spending the XMR straight away: incoming Monero stays locked for 10 blocks, about 20 minutes. That's normal and not a problem with the swap."
   ]
  }
 ],
 "xmr-to-btc": [
  {
   "h": "How much BTC do I get for my XMR?",
   "p": [
    "The live rate on this page is the private route's current quote for your amount, with its costs already included: Houdini says its partners' fees for private swaps average about 2%, plus the Monero and Bitcoin network fees. MeritSwap adds 0%, so the BTC amount in the quote is what you should receive.",
    "Quotes are valid for a short time. Monero deposits need about 20 minutes to confirm, so start the swap when you're ready to send."
   ]
  },
  {
   "h": "Sending XMR: unlocked balance and the network fee",
   "p": [
    "Your Monero wallet can only send unlocked XMR. Coins you received in the last 10 blocks, about 20 minutes, are still locked, so wait for them to unlock before you start the swap.",
    "Send the exact XMR amount shown, in one transaction. The Monero network fee is added by your wallet on top of that amount and is usually a fraction of a cent to a few cents."
   ]
  },
  {
   "h": "Your Bitcoin address",
   "p": [
    "Any standard Bitcoin address works for the payout: native SegWit (bc1q…), Taproot (bc1p…), or older addresses starting with 3 or 1. A fresh address from your own wallet is best, so the BTC you receive isn't grouped with your other coins by address.",
    "The BTC payout is a normal, public Bitcoin transaction. What the private route breaks is the link between that payout and the XMR you sent."
   ]
  },
  {
   "h": "If a swap cannot complete: how refunds work",
   "p": [
    "If the private route can't complete the swap, it sends the XMR back to the Monero refund address you entered. Use a subaddress from the same wallet you send from.",
    "The tracking link shows every stage. If you lose it, Where's my swap finds the swap from its details."
   ]
  },
  {
   "h": "Common mistakes with XMR to BTC",
   "p": [
    "Sending from an exchange: exchanges often batch Monero withdrawals, which can delay the deposit past the quote. Send from your own wallet.",
    "Receiving to an exchange: a BTC payout to an exchange deposit address links the swap to your account there. Receive into your own Bitcoin wallet.",
    "Splitting the deposit: send the whole amount in one transaction. Two smaller transfers don't match the quote."
   ]
  }
 ],
 "eth-to-xmr": [
  {
   "h": "How much XMR do I get for ETH?",
   "p": [
    "The live rate on this page is the private route's current quote, with its costs already included: Houdini says its partners' fees for private swaps average about 2%, plus network fees. MeritSwap adds 0%.",
    "You also pay a small Ethereum network fee (gas) when you send, in ETH. Keep a little ETH in the wallet beyond the amount you swap."
   ]
  },
  {
   "h": "Sending ETH: network and gas",
   "p": [
    "Send ETH on the network the deposit screen names, usually Ethereum mainnet. ETH on Base or Arbitrum is a different deposit to the route, so don't send from a layer-2 network unless the screen says so.",
    "Ethereum deposits confirm in a minute or two, so most ETH to XMR swaps finish within 30–60 minutes, most of it in the two exchange hops and Monero's 10-block unlock."
   ]
  },
  {
   "h": "Common mistakes with ETH to XMR",
   "p": [
    "Sending from an exchange that pays through a smart contract can delay or split the deposit. Send from your own wallet when you can.",
    "Pasting an exchange's Monero deposit address ties the XMR to your account there. Receive into your own Monero wallet, ideally a fresh subaddress starting with 8."
   ]
  }
 ],
 "usdt-to-xmr": [
  {
   "h": "Which USDT can I send?",
   "p": [
    "USDT exists on several networks, and each is a different coin to a route. Pick the USDT network your wallet holds in the swap form, and send on exactly the network the deposit screen names. USDT sent on the wrong network can't be swapped and may be hard to recover.",
    "On Ethereum you pay the network fee in ETH, and on Tron in TRX, so keep a little of that coin in the wallet too."
   ]
  },
  {
   "h": "Common mistakes with USDT to XMR",
   "p": [
    "Sending from an exchange: some exchanges send USDT through a smart contract or batch withdrawals. Send from your own wallet when you can.",
    "Receiving to an exchange: a Monero payout to an exchange account links it to your identity there. Use a fresh subaddress in your own Monero wallet."
   ]
  }
 ],
 "ltc-to-xmr": [
  {
   "h": "Sending Litecoin",
   "p": [
    "A Litecoin block comes about every 2.5 minutes, so LTC deposits confirm faster than Bitcoin. Send the exact amount shown in one transaction from a wallet you control, and use a normal fee so the deposit confirms quickly.",
    "Send regular LTC, not a token or a wrapped version on another network. If your wallet offers a private (MWEB) Litecoin balance, move the coins to a regular address first unless the deposit screen says otherwise."
   ]
  },
  {
   "h": "Common mistakes with LTC to XMR",
   "p": [
    "Pasting an exchange's Monero address ties the XMR to your account there. Receive into your own Monero wallet.",
    "Spending the XMR right away: incoming Monero stays locked for 10 blocks, about 20 minutes. That's normal."
   ]
  }
 ],
 "btc-to-zec": [
  {
   "h": "Shielded or transparent: which ZEC address to use",
   "p": [
    "Zcash has two kinds of addresses. A unified address starting with u1 receives into the shielded pool, where the amount and the parties aren't visible on-chain. A transparent address starting with t1 works like a Bitcoin address: everything is public.",
    "Paste a u1 address and MeritSwap routes the swap through NEAR Intents, which pays straight into the shielded pool. Paste a t1 address and every route that supports BTC to ZEC is compared, including THORChain and Maya."
   ]
  },
  {
   "h": "How much ZEC do I get for 1 BTC?",
   "p": [
    "The live rate at the top of this page is the best payout among the routes right now, for your amount. Each route's fees are already included, and MeritSwap adds 0%. With a u1 recipient the comparison narrows to the routes that pay shielded addresses.",
    "Almost every route sets a minimum payout: if the price moves past it before the swap runs, you're refunded instead of swapped."
   ]
  },
  {
   "h": "Timing",
   "p": [
    "Bitcoin deposits need 1–2 confirmations, usually 10–30 minutes. Zcash blocks come about every 75 seconds, so the ZEC payout lands within minutes once the route swaps."
   ]
  },
  {
   "h": "Privacy after the swap",
   "p": [
    "Your BTC deposit is still a public Bitcoin transaction, and the payout amount and timing can be matched with it. For more privacy, wait a while before spending from the shielded address, and spend in amounts that don't match the swap. Shielded wallets such as Zashi keep ZEC in the shielded pool by default."
   ]
  },
  {
   "h": "Common mistakes with BTC to ZEC",
   "p": [
    "Pasting an exchange's ZEC address: many exchanges only accept transparent deposits and tie them to your account. Receive into your own Zcash wallet.",
    "Sending from an exchange on THORChain or Maya: those routes refund to the address the BTC came from. Send from your own wallet, or pick NEAR Intents, which refunds to the address you enter."
   ]
  }
 ],
 "btc-to-sol": [
  {
   "h": "Which routes handle BTC to SOL",
   "p": [
    "THORChain, NEAR Intents, RIFT and Relay can quote BTC to SOL, depending on the amount and the market. MeritSwap asks each of them for your exact amount and highlights the best payout. You receive native SOL on Solana, not a wrapped token."
   ]
  },
  {
   "h": "Your Solana address",
   "p": [
    "A Solana address is 32 to 44 characters of letters and numbers, for example from Phantom, Solflare or Backpack. You don't need any SOL in the wallet to receive the payout.",
    "Copy the address from your wallet and check the first and last characters in the confirm screen. A payout to a wrong address can't be reversed."
   ]
  },
  {
   "h": "Timing",
   "p": [
    "Bitcoin deposits need 1–2 confirmations, usually 10–30 minutes. Solana settles in seconds, so the SOL arrives shortly after the route swaps."
   ]
  },
  {
   "h": "Common mistakes with BTC to SOL",
   "p": [
    "Sending from an exchange on THORChain: it refunds to the address the BTC came from, which is the exchange's wallet. Send from your own wallet, or pick a route that asks for a refund address.",
    "Using a low Bitcoin fee: a deposit that sits unconfirmed can outlast the quote. Use a normal or priority fee."
   ]
  }
 ],
 "xrp-to-btc": [
  {
   "h": "Which routes handle XRP to BTC",
   "p": [
    "THORChain and NEAR Intents can quote XRP to BTC, depending on the amount. MeritSwap compares them for your exact amount and highlights the best payout, in native BTC on Bitcoin."
   ]
  },
  {
   "h": "The XRP reserve",
   "p": [
    "Every XRP Ledger account keeps a small reserve that can't be sent. If you try to swap your whole balance, your wallet won't send it. Leave the reserve in place and swap what's above it.",
    "On THORChain's wallet-free route the deposit amount carries a reference in its last digits, so send exactly the amount shown, for example 100.0008 XRP. Many exchanges can't send an amount like that, so use your own wallet."
   ]
  },
  {
   "h": "Destination tags and memos",
   "p": [
    "If the deposit screen shows a memo or destination tag, include it exactly as shown. Without it, the route can't match your deposit to your swap. If the screen shows no memo, don't add one."
   ]
  },
  {
   "h": "Common mistakes with XRP to BTC",
   "p": [
    "Sending from an exchange on THORChain: refunds go back to the address the XRP came from, which is the exchange's account. Send from your own wallet, or pick NEAR Intents, which refunds to the address you enter.",
    "Sending a rounded amount: on the wallet-free route, 100 XRP is not the same as 100.0008 XRP. Send exactly what the screen shows."
   ]
  }
 ],
 "btc-to-eth": [
  {
   "h": "How much ETH do I get for 1 BTC?",
   "p": [
    "The live rate on this page is the best payout among the routes for your amount, with each route's fees already included. MeritSwap adds 0%. For larger amounts, price impact grows, so the rate per BTC can be slightly lower than for a small swap."
   ]
  },
  {
   "h": "Common mistakes with BTC to ETH",
   "p": [
    "Pasting an exchange's ETH deposit address that needs a memo or works only for ERC-20 tokens: use your own Ethereum wallet address.",
    "Choosing the wrong network: ETH on Ethereum, Base and Arbitrum are different payouts. Pick the network where you want to use the ETH.",
    "Using a low Bitcoin fee: a deposit that sits unconfirmed can outlast the quote. Use a normal or priority fee."
   ]
  }
 ],
 "eth-to-btc": [
  {
   "h": "How much BTC do I get for ETH?",
   "p": [
    "The live rate on this page is the best payout among the routes for your amount, with each route's fees already included. MeritSwap adds 0%. The Ethereum gas for your deposit is paid separately, in ETH, by your wallet."
   ]
  },
  {
   "h": "Your Bitcoin address",
   "p": [
    "Any standard Bitcoin address works: native SegWit (bc1q…), Taproot (bc1p…) or older addresses starting with 3 or 1. A fresh address from your own wallet is best.",
    "Bitcoin payouts need their usual confirmations before your wallet shows them as final, usually 10–30 minutes."
   ]
  },
  {
   "h": "Common mistakes with ETH to BTC",
   "p": [
    "Sending ETH from a layer-2 network when the deposit screen names Ethereum mainnet, or the other way round. Send on exactly the network shown.",
    "Sending from an exchange on THORChain or Maya: refunds go back to the exchange's wallet. Send from your own wallet, or pick a route that asks for a refund address."
   ]
  }
 ],
 "btc-to-usdt": [
  {
   "h": "Which USDT will I receive?",
   "p": [
    "USDT exists on several networks: Ethereum, Tron, BNB Chain, Solana, Arbitrum and more. Each is a different payout. Pick the network your wallet or the place you'll use the USDT supports, and paste an address on that network.",
    "Fees and routes differ by network. MeritSwap compares the routes that support your choice for your exact amount."
   ]
  },
  {
   "h": "Common mistakes with BTC to USDT",
   "p": [
    "Pasting an address from a different network: a Tron address for USDT on Ethereum, for example, won't work. MeritSwap checks the format before you continue.",
    "Using a low Bitcoin fee: a deposit that sits unconfirmed can outlast the quote. Use a normal or priority fee."
   ]
  }
 ]
};
for (const [k, v] of Object.entries(EXTRA_EN)) EXTRA[k] = [...(EXTRA[k] || []), ...v];

// Page content: headings, paragraphs, FAQ and related pairs (both prerendered into HTML and shown in React)
export function pairContent(p) {
  const A = p.from, B = p.to;
  const related = PAIRS.filter((s) => s !== p.slug && (s.startsWith(`${p.a}-to-`) || s.endsWith(`-to-${p.b}`) || s === `${p.b}-to-${p.a}`)).slice(0, 12);
  if (p.priv) { const { more, ...c } = privContent(p, A, B, related); return { ...c, extra: [...(EXTRA[p.slug] || []), ...more] }; }
  return {
    extra: EXTRA[p.slug] || [],
    h1: `Swap ${A.name} (${A.sym}) to ${B.name} (${B.sym})`,
    lead: `Get the best ${A.sym} → ${B.sym} rate in one place. MeritSwap asks every major cross-chain route for a live price, shows them side by side and lets you swap through the best one — with 0% added on top. Native ${A.sym} in, native ${B.sym} out.`,
    sections: [
      { h: `How to swap ${A.sym} to ${B.sym}`, list: [
        `Enter how much ${A.sym} you want to swap. MeritSwap instantly compares the routes and picks the best price — you can also choose another route yourself.`,
        `Paste ${B.addr} where you want to receive ${B.sym}. For routes that need one, add your ${A.sym} refund address too.`,
        `Send the exact ${A.sym} amount shown to the one-time deposit address from any self-custody wallet, or connect a wallet if the route asks for it. Your ${B.sym} is paid out to your address automatically.`,
      ] },
      { h: `About ${A.name} and ${B.name}`, p: [A.about, B.about] },
      { h: "Time and fees", p: [
        `Deposits on ${A.net} usually confirm in ${A.conf}; payouts on ${B.net} then take ${B.conf}. MeritSwap shows the estimated time for every route before you swap.`,
        `MeritSwap adds no fee. Each route's own liquidity, solver and network fees are already included in the amount you see, and almost every route sets a minimum payout — if the price moves past it, you are refunded instead. RIFT fills at the market price when your deposit arrives.`,
      ] },
    ],
    faq: [
      [`Is there a fee to swap ${A.sym} to ${B.sym} on MeritSwap?`, `MeritSwap itself charges 0%. The route you pick (MeritSwap shows its name next to each quote) and the blockchains charge their usual fees, which are already included in the amount you see.`],
      [`Do I need an account to swap ${A.sym} to ${B.sym}?`, `No. There is no sign-up, email or KYC on MeritSwap. You only need ${B.addr} to receive ${B.sym} and a self-custody wallet holding ${A.sym}.`],
      [`Which route gives the best ${A.sym} to ${B.sym} rate?`, `It changes all the time. MeritSwap checks every available route for your exact amount in real time and highlights the best price at that moment.`],
      [`Is it a native swap?`, `Yes. You send native ${A.sym} on ${A.net} and receive native ${B.sym} on ${B.net} — no wrapped tokens to unwind.`],
      [`What happens if the swap can't complete?`, `The route refunds your ${A.sym}: THORChain and Maya return it to the address you sent from, while NEAR Intents, Relay, BOB Gateway, Layerswap and RIFT return it to the refund address you entered.`],
      ...(B.sym === "ZEC" ? [[`Can I receive shielded ZEC?`, `Yes. Paste a shielded Zcash address (starting with u1) and MeritSwap routes the swap through NEAR Intents, which pays out straight into the shielded pool. Your ${A.sym} deposit is still public on ${A.net}, and the payout amount and timing can be matched with it, so for extra privacy wait a while before spending from that address.`]] : []),
      ...(A.sym === "ZEC" ? [[`Can I send from a shielded wallet?`, `Yes, on the NEAR Intents route: send to the one-time deposit address from your shielded wallet and enter a refund address (a shielded u1 address works). THORChain and Maya refund to the address you sent from, which a shielded sender doesn't have, so use NEAR Intents for shielded deposits.`]] : []),
    ],
    related: related.map((s) => { const r = parsePair(s); return { slug: s, label: `${r.from.sym} to ${r.to.sym}` }; }),
  };
}

// Monero pairs: Private mode (Houdini) copy. No fee claims beyond Houdini's own published average.
// "an ETH", "an XMR", "a BTC": the article follows how the ticker is read out loud
const an = (sym) => (/^(ETH|XMR|LTC|XRP|ATOM|AVAX)$/.test(sym) ? "an" : "a");
function privContent(p, A, B, related) {
  // The Private route (Houdini) only accepts a transparent (t1) address for Zcash
  const ad = (x) => (x.sym === "ZEC" ? "a transparent Zcash address (starting with t1)" : x.addr);
  const ab = (x) => (x.sym === "ZEC" ? "Zcash is a privacy-focused cryptocurrency with optional shielded transactions. Private swaps pay out to and refund to transparent (t1) addresses; you can shield the ZEC in your wallet afterwards." : x.about);
  const toX = B.sym === "XMR", other = toX ? A : B;
  const zFaq = A.sym === "ZEC"
    ? [[`Can I send from a shielded Zcash wallet?`, `Yes. Send to the one-time deposit address from your shielded wallet as usual. The refund address has to be a transparent (t1) address, because that's the only kind the private route can pay back to.`]]
    : B.sym === "ZEC"
      ? [[`Can I receive shielded ZEC?`, `Not directly: the private route pays out to a transparent (t1) address. Once the ZEC arrives, shield it in your wallet (Zashi and other Zcash wallets do this in one tap). For a direct payout to a shielded u1 address from BTC, ETH or other coins, use the normal Swap tab, where NEAR Intents supports it.`]]
      : [];
  const xFaq = toX
    ? [[`When can I spend the XMR I receive?`, `Monero locks every incoming payment for 10 blocks, about 20 minutes. Your wallet shows the XMR right away as "locked" or "pending", and it becomes spendable once those 10 blocks have passed.`],
       [`Can I use a Monero subaddress?`, `Yes, and it's the better choice. Subaddresses start with 8; your wallet can make a new one for every swap, so separate payments can't be linked to each other by the address.`]]
    : [[`How many confirmations does my XMR deposit need?`, `Usually 10, about 20 minutes, because Monero only lets a payment be spent after 10 blocks. The private route starts the swap once the deposit is confirmed, so plan for that wait on top of the swap itself.`],
       [`Can I send XMR from an exchange account?`, `It works if the exchange sends the exact amount to the deposit address in one transaction, but some exchanges batch or delay withdrawals, which can push the deposit past the quote's validity. Sending from your own Monero wallet is more reliable.`]];
  return {
    h1: `Swap ${A.name} (${A.sym}) to ${B.name} (${B.sym}) privately`,
    lead: `Swap ${A.sym} to ${B.sym} without an account or KYC. MeritSwap's Private mode, powered by Houdini, sends your swap through two separate exchanges, so the coins you receive aren't linked on-chain to the ones you sent. MeritSwap adds 0% to the rate.`,
    sections: [
      { h: `How to swap ${A.sym} to ${B.sym}`, list: [
        `Open the Private tab (this page already does), pick ${A.sym} and ${B.sym}, and enter the amount. The best private rate appears as you type.`,
        `Paste ${ad(B)} where you want to receive ${B.sym}. Add ${an(A.sym)} ${A.sym} refund address too, in case the swap can't complete.`,
        `Send the exact ${A.sym} amount to the one-time deposit address from any wallet. Your ${B.sym} arrives at your address once both exchange hops are done.`,
      ] },
      { h: `About ${A.name} and ${B.name}`, p: [ab(A), ab(B)] },
      { h: "Time and fees", p: [
        `A private swap takes longer than a direct one: usually 30–60 minutes, because it goes through two exchanges, ${A.net} deposits need ${A.conf} to confirm, and ${B.net} payouts take ${B.conf}. MeritSwap shows the estimated time before you swap.`,
        `MeritSwap adds 0%. The rate you see already includes the private route's costs: Houdini says its partners' fees for private swaps average about 2%, plus network fees. So expect to receive somewhat less than the market rate shown above, and compare the exact amount in the swap box before you confirm.`,
      ] },
    ],
    more: p.slug === "btc-to-xmr" || p.slug === "xmr-to-btc" ? [] : [toX
        ? { h: "Before you receive XMR", p: [
            `Use a fresh subaddress (starting with 8) from a Monero wallet you control: Feather Wallet on desktop, Cake Wallet on iOS and Android, or the official Monero GUI from getmonero.org.`,
            `Send to your own wallet, not an exchange account. Several large exchanges have delisted Monero in some regions, and a deposit to an exchange ties the XMR to your identity there.`,
            `Incoming XMR stays locked for 10 blocks (about 20 minutes) before you can spend it. That's normal Monero behavior, not a delay in the swap.`,
          ] }
        : { h: "Before you send XMR", p: [
            `Send from your own Monero wallet (Feather, Cake Wallet or the Monero GUI) and keep a little extra XMR for the network fee, which is usually a few cents at most.`,
            `Your wallet can only send unlocked XMR. Coins you received in the last 10 blocks (about 20 minutes) are still locked and can't be used for the deposit yet.`,
            `Paste ${ad(other)} for the payout and double-check it: a payout to a wrong address can't be reversed by anyone.`,
          ] }],
    faq: [
      [`Can I swap ${A.sym} to ${B.sym} without KYC?`, `MeritSwap has no sign-up, email or KYC. You only need ${ad(B)} to receive ${B.sym} and a wallet holding ${A.sym}. Houdini's exchange partners screen transactions under their own AML rules and can ask for verification if a deposit is flagged.`],
      [`How does the private swap work?`, `Houdini routes your swap through two separate exchanges. The exchange that receives your ${A.sym} never sees where your ${B.sym} goes, and the one that pays out never sees where it came from.`],
      [`Why do I get less than the market rate?`, `Your coins are swapped twice, at two exchanges, and each step has a cost. Houdini says its partners' fees for private swaps average about 2%, already included in the quote. MeritSwap adds nothing on top.`],
      [`How long does ${an(A.sym)} ${A.sym} to ${B.sym} swap take?`, `Usually 30–60 minutes. ${A.name} deposits need ${A.conf}, and the two exchange hops add some time on top.`],
      [`What is the minimum amount?`, `It depends on the route and changes with the market. MeritSwap shows the current minimum as soon as you enter an amount.`],
      [`What happens if the swap can't complete?`, `Your ${A.sym} is returned to the refund address you entered.`],
      ...xFaq,
      ...zFaq,
    ],
    related: related.map((s) => { const r = parsePair(s); return { slug: s, label: `${r.from.sym} to ${r.to.sym}` }; }),
  };
}

// The version written into the root of index.html at build time, readable without JavaScript
export function pairStaticHtml(p) {
  const c = pairContent(p);
  const e = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return `<main class="pair-static"><h1>${e(c.h1)}</h1><p>${e(c.lead)}</p><!--pair-live-->${[...c.sections, ...c.extra].map((s) => `<h2>${e(s.h)}</h2>${s.list ? `<ol>${s.list.map((x) => `<li>${e(x)}</li>`).join("")}</ol>` : ""}${(s.p || []).map((x) => `<p>${e(x)}</p>`).join("")}`).join("")}<h2>FAQ</h2>${c.faq.map(([q, a]) => `<h3>${e(q)}</h3><p>${e(a)}</p>`).join("")}<h2>Related swaps</h2><ul>${c.related.map((r) => `<li><a href="/swap/${r.slug}">Swap ${e(r.label)}</a></li>`).join("")}</ul>${pairHub(p) ? `<p><a href="/${pairHub(p)[0]}">All ${pairHub(p)[1]} swaps</a></p>` : ""}</main>`;
}

// The coin hub a pair belongs to (/monero for every XMR pair, /zcash for ZEC pairs): [slug, name] or null
export const pairHub = (p) => (p.a === "xmr" || p.b === "xmr" ? ["monero", "Monero"] : p.a === "zec" || p.b === "zec" ? ["zcash", "Zcash"] : null);

// Structured data for the FAQ (can appear as Q&A in Google)
// The pair's step-by-step section as schema.org HowTo (search engines can show the steps); tr translates each string
export function howTo(c, tr) {
  const s = [...(c.sections || []), ...(c.extra || [])].find((x) => Array.isArray(x.list) && x.list.length >= 2);
  if (!s) return [];
  return [{ "@type": "HowTo", name: tr(s.h), step: s.list.map((t, i) => ({ "@type": "HowToStep", position: i + 1, text: tr(t) })) }];
}

export function pairJsonLd(p) {
  const c = pairContent(p);
  const site = "https://meritswap.com", hb = pairHub(p);
  const crumbs = [["MeritSwap", site], ["Swap pairs", `${site}/pairs`], ...(hb ? [[hb[1], `${site}/${hb[0]}`]] : []), [`${p.from.sym} to ${p.to.sym}`, `${site}/swap/${p.slug}`]];
  return JSON.stringify({ "@context": "https://schema.org", "@graph": [
    { "@type": "FAQPage", mainEntity: c.faq.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) },
    { "@type": "BreadcrumbList", itemListElement: crumbs.map(([name, item], i) => ({ "@type": "ListItem", position: i + 1, name, item })) },
    ...howTo(c, (x) => x),
  ] });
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
  return `<main class="pair-static"><h1>Crypto swap pairs</h1><p>Swap native coins across chains. Every pair compares THORChain, Maya, NEAR Intents, RIFT, Relay, BOB Gateway and Layerswap live, with 0% added fee. Monero (XMR) pairs use Private mode, powered by Houdini.</p><p>Guides by coin: <a href="/monero">Monero (XMR) swaps</a> · <a href="/zcash">Zcash (ZEC) swaps</a></p>`
    + pairGroups().map((g) => `<h2>Swap ${e(g.coin.name)} (${e(g.coin.sym)})</h2><ul>${g.pairs.map((p) => `<li><a href="/swap/${p.slug}">Swap ${e(p.from.sym)} to ${e(p.to.sym)}</a></li>`).join("")}</ul>`).join("") + `</main>`;
}
