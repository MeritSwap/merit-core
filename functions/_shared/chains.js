// Merit chain codes → DefiLlama chain names (used by /api/volume and /api/ledger), and block explorer links.
// A chain with no DefiLlama name is reported as "other", so a consumer can refuse the day instead of dropping that volume.
export const CHAIN = {
  BTC: 'bitcoin', ETH: 'ethereum', BSC: 'bsc', AVAX: 'avax', BASE: 'base', ARB: 'arbitrum', SOL: 'solana', TRON: 'tron',
  LTC: 'litecoin', DOGE: 'doge', BCH: 'bitcoincash', ZEC: 'zcash', XMR: 'monero', XRP: 'ripple', GAIA: 'cosmos',
  THOR: 'thorchain', DASH: 'dash', ADA: 'cardano', HOOD: 'robinhood', HYPE: 'hyperliquid', MAYA: 'mayachain',
  POL: 'polygon', OP: 'optimism', MON: 'monad', UNI: 'unichain', SONIC: 'sonic', BERA: 'berachain', LINEA: 'linea',
  ZKS: 'era', MEGA: 'megaeth', SCR: 'scroll', MNT: 'mantle', CELO: 'celo', CRO: 'cronos', WLD: 'wc', ABS: 'abstract',
  INK: 'ink', KAT: 'katana', SONE: 'soneium', XPL: 'plasma', ARC: 'arc', ELYS: 'elysium', FLOW: 'flow',
}

// Transaction page on a public explorer, by Merit chain code. EVM hashes get their 0x prefix back (THORChain reports them without it).
const EXPLORER = {
  BTC: 'https://mempool.space/tx/', ETH: 'https://etherscan.io/tx/', BSC: 'https://bscscan.com/tx/',
  AVAX: 'https://snowtrace.io/tx/', BASE: 'https://basescan.org/tx/', ARB: 'https://arbiscan.io/tx/',
  SOL: 'https://solscan.io/tx/', TRON: 'https://tronscan.org/#/transaction/', LTC: 'https://litecoinspace.org/tx/',
  DOGE: 'https://blockchair.com/dogecoin/transaction/', BCH: 'https://blockchair.com/bitcoin-cash/transaction/',
  ZEC: 'https://blockchair.com/zcash/transaction/', XRP: 'https://livenet.xrpl.org/transactions/',
  GAIA: 'https://www.mintscan.io/cosmos/tx/', THOR: 'https://runescan.io/tx/', DASH: 'https://blockchair.com/dash/transaction/',
  HYPE: 'https://hyperevmscan.io/tx/', POL: 'https://polygonscan.com/tx/', OP: 'https://optimistic.etherscan.io/tx/',
}
const EVM = new Set(['ETH', 'BSC', 'AVAX', 'BASE', 'ARB', 'HYPE', 'POL', 'OP'])
// Explorers of these chains expect lowercase hex ids (THORChain reports them in uppercase)
const LOWER = new Set(['BTC', 'LTC', 'DOGE', 'BCH', 'ZEC', 'DASH', 'TRON'])

export function txUrl(chain, hash) {
  const base = EXPLORER[chain]
  if (!base || typeof hash !== 'string' || !hash) return undefined
  const hex = /^[0-9a-fA-F]{64}$/.test(hash)
  const h = EVM.has(chain) && hex ? `0x${hash.toLowerCase()}` : LOWER.has(chain) && hex ? hash.toLowerCase() : hash
  return base + encodeURIComponent(h)
}
