// MeritSwap — general settings
export const CONFIG = {
  SITE_NAME: "MeritSwap",
  // THORName registered on THORChain (registered 2026-12-02, owned by MeritSwap's thor1fe03…ay9z8 address; 1 year, then it must be renewed).
  // Swaps are tagged "merit" with a 0% fee: the user pays nothing, the volume is attributed to MeritSwap.
  MAYANAME: "merit",    // Same tag on Maya, always at 0% (src/lib/maya.js)
  THORNAME: "merit",
  AFFILIATE_BPS: 0,    // Extra fee charged to the user: 0 = none (MeritSwap's promise). Do not change.
  // The browser calls these paths; Vercel (vercel.json) and Vite (vite.config.js) forward them to THORChain.
  THORNODE: "/api/thornode",
  MIDGARD: "/api/midgard",
  MAYANODE: "/api/mayanode",
  MAYA_MIDGARD: "/api/mayamidgard",
  MEMOLESS: "/api/memoless",
  PRICES: "/api/prices",       // CoinGecko (forwarded by vercel.json / vite.config.js)
  CF_BACKEND: "/api/cf",       // Chainflip swap service (forwarded by vercel.json / vite.config.js)
  CF_RPC: "/api/cfrpc",        // Chainflip mainnet RPC
  // Chainflip Broker as a Service (chainflip-broker.io): opens deposit channels under MeritSwap's own broker account.
  // The key lives only in the proxy (CF_BROKER_KEY). MeritSwap's commission is 0; BaaS charges an operating fee,
  // which is included in every Chainflip quote so the amount shown is the amount received.
  CF_BROKER: "/api/cfbroker",
  CF_BROKER_FEE_BPS: 5,
  NEAR_API: "/api/1click",     // NEAR Intents 1Click (key added in the proxy)
  RELAY_API: "/api/relay",     // Relay (key added in the proxy)
  BOB_API: "/api/bob",         // BOB Gateway (key added in the proxy if set)
  LAYERSWAP_API: "/api/layerswap", // Layerswap (key added in the proxy: LAYERSWAP_API_KEY)
  RIFT_API: "/api/rift", // Rift (key added in the proxy: RIFT_API_KEY)
  SEAL_API: "/api/seal", // Checks a tracking link's seal (functions/api/seal.js)
  CLIENT_ID: "meritswap",
  // WalletConnect (Reown) project id: a public value, not a secret.
  // At cloud.reown.com, remember to add the site's domain (and localhost for development) to the project.
  WC_PROJECT_ID: "459fc1b7dbc94cc0670d65482bedd6b5",
  DEFAULT_SLIPPAGE_BPS: 100, // 1%
};

// Chains MeritSwap can send transactions on
export const EVM_CHAINS = {
  ETH:  { chainId: 1,     name: "Ethereum",  native: "ETH",  explorer: "https://etherscan.io/tx/" },
  BSC:  { chainId: 56,    name: "BNB Chain", native: "BNB",  explorer: "https://bscscan.com/tx/" },
  AVAX: { chainId: 43114, name: "Avalanche", native: "AVAX", explorer: "https://snowtrace.io/tx/" },
  BASE: { chainId: 8453,  name: "Base",      native: "ETH",  explorer: "https://basescan.org/tx/" },
  ARB:  { chainId: 42161, name: "Arbitrum",  native: "ETH",  explorer: "https://arbiscan.io/tx/" },
};

// Chains that can be sent from with multi-chain wallets such as CTRL / Vultisig
export const UTXO_CHAINS = {
  BTC:  { name: "Bitcoin",      provider: "bitcoin" },
  LTC:  { name: "Litecoin",     provider: "litecoin" },
  BCH:  { name: "Bitcoin Cash", provider: "bitcoincash" },
  DOGE: { name: "Dogecoin",     provider: "dogecoin" },
};

export const CHAIN_NAMES = {
  ...Object.fromEntries(Object.entries(EVM_CHAINS).map(([k, v]) => [k, v.name])),
  ...Object.fromEntries(Object.entries(UTXO_CHAINS).map(([k, v]) => [k, v.name])),
  THOR: "THORChain", GAIA: "Cosmos", XRP: "XRP Ledger", TRON: "Tron", SOL: "Solana",
  ZEC: "Zcash", XMR: "Monero", DASH: "Dash", ADA: "Cardano",
  HOOD: "Robinhood Chain", HYPE: "HyperEVM",
};

// New chains not on THORChain/Maya, received and sent with a deposit address through Relay (and NEAR).
// No sending from a wallet (not added to EVM_CHAINS): the user sends to the deposit address from their own wallet.
export const EXTRA_CHAINS = {
  HOOD: { chainId: 4663, name: "Robinhood Chain", native: "ETH", icon: "https://assets.relay.link/icons/4663/light.png" },
  HYPE: { chainId: 999,  name: "HyperEVM",        native: "HYPE", icon: "https://assets.relay.link/icons/999/light.png" },
};
// Small tokens only (legacy "Any token" networks): bought through Relay, paid with a wallet. All EVM.
const TOKEN_ONLY = [
  ["POL", 137, "Polygon"], ["OP", 10, "Optimism"], ["MON", 143, "Monad"], ["UNI", 130, "Unichain"], ["MEGA", 4326, "MegaETH"],
  ["SONIC", 146, "Sonic"], ["BERA", 80094, "Berachain"], ["LINEA", 59144, "Linea"], ["ZKS", 324, "zkSync"], ["SCR", 534352, "Scroll"],
  ["MNT", 5000, "Mantle"], ["CELO", 42220, "Celo"], ["CRO", 25, "Cronos"], ["WLD", 480, "World Chain"], ["ABS", 2741, "Abstract"],
  ["INK", 57073, "Ink"], ["KAT", 747474, "Katana"], ["SONE", 1868, "Soneium"], ["XPL", 9745, "Plasma"], ["ARC", 5042, "Arc"],
  ["ELYS", 99901, "Elysium"], ["FLOW", 747, "Flow EVM"],
];
for (const [code, chainId, name] of TOKEN_ONLY) {
  EXTRA_CHAINS[code] = { chainId, name, icon: `https://assets.relay.link/icons/${chainId}/light.png`, tokenOnly: true };
  CHAIN_NAMES[code] = name;
}
export const TOKEN_ONLY_CODES = TOKEN_ONLY.map(([code]) => code);
// Relay chain id → MeritSwap chain code (for small tokens)
export const CODE_BY_CHAIN_ID = { 1: "ETH", 56: "BSC", 8453: "BASE", 42161: "ARB", 43114: "AVAX", 4663: "HOOD", 999: "HYPE", 792703809: "SOL",
  ...Object.fromEntries(TOKEN_ONLY.map(([code, id]) => [id, code])) };
// Network order in the coin list: most popular first
export const CHAIN_ORDER = ["BTC", "ETH", "XRP", "ZEC", "BSC", "SOL", "BASE", "HOOD", "XMR", "ARB", "TRON", "DOGE", "AVAX", "LTC", "HYPE", "POL", "OP",
  "BCH", "GAIA", "THOR", "DASH", "ADA", "MON", "UNI", "SONIC", "BERA", "LINEA", "ZKS", "MEGA", "SCR", "MNT", "CELO", "CRO", "WLD", "ABS", "INK", "KAT", "SONE", "XPL", "ARC", "ELYS", "FLOW"];
// Contracts from Relay's verified list (2026-12-03). Logos are CoinGecko images.
export const EXTRA_ASSETS = [
  { id: "HOOD.ETH", logo: "/networks/eth.svg" },
  { id: "HOOD.USDG-0X5FC5360D0400A0FD4F2AF552ADD042D716F1D168", logo: "https://assets.coingecko.com/coins/images/51281/standard/GDN_USDG_Token_200x200.png" },
  { id: "HYPE.HYPE", logo: "https://assets.coingecko.com/coins/images/50882/standard/hyperliquid.jpg" },
  { id: "HYPE.USDC-0XB88339CB7199B77E23DB6E890353E22632BA630F", logo: "https://coin-images.coingecko.com/coins/images/6319/large/usdc.png" },
  { id: "HYPE.USDT0-0XB8CE59FC3717ADA4C02EADF9682A9E934F625EBB", logo: "https://coin-images.coingecko.com/coins/images/53705/large/usdt0.jpg" },
];
