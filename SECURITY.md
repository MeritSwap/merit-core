# Security policy

Merit never holds user funds, so the most serious bugs are the ones that could show a user a wrong
deposit address or pay a swap to someone else. Reports of those are what we want most.

## Reporting

Please report privately first and give us time to fix before publishing:

- Telegram: **@meritswap_support** (the only official support account)
- Email: the address on https://meritswap.com/security, subject "Security"

Include the steps to reproduce and what an attacker would gain. We reply within 72 hours.
Qualifying reports are eligible for the bug bounty described on https://meritswap.com/security.

## In scope

- Anything that makes the site show a deposit address that doesn't belong to the route, or that pays
  someone other than the recipient the user typed (`src/lib/guard.js`, `open.js`, `verify.js`,
  `address.js`, the route clients in `src/lib/`).
- A way around a safety check that fails closed (a missing field, an unexpected answer) without being blocked.
- The server functions in `functions/`: leaking an API key, using the proxy for endpoints outside its
  allowlist, reading other users' data, bypassing the emergency pause.
- A way to get a forged release accepted by `scripts/verify-site.mjs`.

## Out of scope

- Bugs in the routes themselves (THORChain, Maya, NEAR Intents, Chainflip, Relay, BOB Gateway,
  Layerswap, Houdini): please report those to their teams.
- Rate limits, missing headers without a working exploit, and social engineering.

## Official addresses

The only official site is **https://meritswap.com**. Merit will never send you a direct message first,
ask for a seed phrase, or ask you to install anything other than the browser extension linked from the site.
