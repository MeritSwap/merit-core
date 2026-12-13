# Merit core

[![tests](https://github.com/meritswap/merit-core/actions/workflows/test.yml/badge.svg)](https://github.com/meritswap/merit-core/actions/workflows/test.yml)

The open-source core of [Merit](https://meritswap.com): the code that decides **where your money goes**
when you swap on meritswap.com.

Merit compares cross-chain swap routes (THORChain, Maya, NEAR Intents, Chainflip, Relay, BOB Gateway,
Layerswap, Rift, Houdini), shows them side by side and opens the swap through the route you pick. Merit adds
0% on top, needs no account and never holds funds: you send to the route's own deposit address or sign
in your own wallet.

This repository lets you check the part that matters for your safety: how deposit addresses are
obtained, which checks they must pass before you see them, and what the server does with your requests.

## What is here

| Path | What it does |
|---|---|
| `src/lib/guard.js` | The safety rules. Every deposit address and wallet transaction must pass them. |
| `src/lib/open.js` | Opens a swap on each route after you confirm, and runs the rules on every path. |
| `src/lib/verify.js` | Checks THORChain and Maya vault addresses against two independent node operators. |
| `src/lib/address.js` | Address format validation per chain. |
| `src/lib/thor.js`, `maya.js`, `near.js`, `relay.js`, `chainflip.js`, `bob.js`, `layerswap.js`, `rift.js`, `houdini.js`, `limit.js` | One client per route: quotes, deposit channels, status. |
| `src/config.js` | Fees and affiliate settings. `AFFILIATE_BPS: 0` is the "0% added" promise. |
| `functions/` | Server (Cloudflare Pages Functions): API proxy with per-route allowlists and rate limits, emergency pause, tracking links, execution receipts. |
| `api/` | The same proxy for Vercel and local development. |
| `scripts/verify-site.mjs` | Checks that the live site matches a release signed by Merit (see below). |
| `test/` | Tests that attack the safety checks with tampered answers. |
| `FILES.sha256` | SHA-256 of every file in this release. |

## Safety model

Before a deposit address is shown, or a transaction is sent to your wallet, all of these must hold.
If any one fails, nothing is shown and nothing is sent. Every check fails closed: if a route's answer
leaves out a field the check needs, that counts as a failure, not a pass.

1. **The address is real.** It must be a valid address for the chain you are sending from, including
   its checksum where the format has one: bech32/bech32m, base58check, CashAddr, XRP and EIP-55
   (`address.js`, `guard.js → saneDeposit`). Chains without a rule are rejected.
2. **The address is not yours.** A deposit address equal to your recipient or refund address is
   rejected (`guard.js → saneDeposit`).
3. **The instructions pay you.** For THORChain and Maya, the destination field of the swap memo must be
   exactly the recipient address you typed. Your address appearing elsewhere in the memo (for example
   as an affiliate) does not count (`guard.js → memoHasDest`). For every other route, the recipient,
   refund address and assets the route echoes back must match what was requested (`near.js`,
   `relay.js`, `chainflip.js`, `layerswap.js`, `rift.js`, `bob.js`, `houdini.js`, `limit.js`).
4. **The vault is the real vault.** THORChain deposit addresses and routers must appear as active
   vaults at two different node operators, and the two answers must come from two different hosts
   (`verify.js`; the second one is fetched through Merit's server, which reports the upstream host).
   Maya addresses are checked against MAYANode's vault list and Maya Midgard.
5. **The price did not move against you.** The fresh quote fetched when the address is opened must
   not fall below the minimum payout you confirmed (`guard.js → notWorse`, `minOutNotWorse`).
   On THORChain and Maya the minimum is also written into the memo, so the protocol refunds you
   instead of paying less.
6. **The quote is not absurd.** Quotes more than 25% below independent market prices are blocked for
   swaps above $50 (`guard.js → valueLoss`, `lossBlocks`).
7. **Paused means paused.** A route can be switched off in about a minute without a deploy; open
   deposit screens then hide the address (`functions/api/status.js`, `src/lib/pause.js`).

API keys for the routes exist only as server secrets and never reach the browser. The site stores no
accounts, emails or IP addresses. Admin pages compare their key in constant time and lock an IP out
after 10 wrong attempts (`functions/_shared/admin.js`).

### Known limits

- Monero addresses are checked for format only, not checksum.
- An all-lowercase EVM address carries no checksum, so a typo in one can't be detected by anyone.
- Maya's two sources (MAYANode and Maya Midgard) are run by the same team.
- The code in `src/lib` imports `@noble/hashes` (SHA-256, Keccak-256) for address checksums.

## Verify the live site

Every deploy of meritswap.com publishes a release file, `/.well-known/merit-release.json`, signed with
Merit's Ed25519 key. The public key is in [`release-public-key.txt`](release-public-key.txt), in this
repository and not on the site, so someone who took over the site couldn't replace it.

```bash
npm run verify-site
```

The script checks the signature, then compares the live site with the signed release: every code file
byte for byte (SHA-256), the scripts on every page and the Content-Security-Policy header. If anything was
changed without being signed, it fails. It has no dependencies (Node.js 20+), so you can read all of it in
a few minutes before running it.

## Tests

```bash
npm ci
npm test
```

The tests attack the checks above with tampered answers: memos that mention your address but pay someone
else, route answers with the recipient missing or changed, two "independent" sources that are really the
same node, and one-character typos of addresses generated by independent libraries. They run on every
push (see the badge above).

## What is not here

The user interface, design and branding of meritswap.com are not part of this repository. The swap
screen imports the functions above and calls them; it does not contain its own copies of these checks.

Note that the live site is built and minified, so this repository is not a byte-for-byte proof of what
your browser runs. It is the logic the site is built from, published so it can be read, reviewed and
challenged. `FILES.sha256` identifies each release.

## Reporting a problem

If you find a way these checks can be bypassed, please report it privately first:
Telegram **@meritswap_support** (the only official support account), subject "Security".
See [meritswap.com/security](https://meritswap.com/security) for scope.

The only official site is **https://meritswap.com**. Any other domain using this code is not Merit.

## License

GNU AGPL v3 with additional terms (see `LICENSE` and `ADDITIONAL-TERMS.md`).
If you run this code for users over a network, you must publish your source code and keep a visible
**"Powered by Merit"** link to https://meritswap.com. The Merit name, logo and THORName are not licensed
for your own service.
