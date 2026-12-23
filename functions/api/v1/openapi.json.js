// GET /api/v1/openapi.json — OpenAPI 3.1 description of MeritSwap's public API.
import { preflight } from '../../_shared/apiv1.js'

const assetId = { type: 'string', description: 'Asset ID in THORChain notation: CHAIN.SYMBOL, plus -CONTRACT for tokens.', examples: ['BTC.BTC', 'ETH.USDC-0XA0B86991C6218B36C1D19D4A2E9EB0CE3606EB48'] }
const decimal = { type: 'string', pattern: '^[0-9]+(\\.[0-9]+)?$', description: 'Decimal amount in whole units of the asset.' }
const route = { type: 'string', enum: ['thorchain', 'near', 'relay', 'bob', 'layerswap', 'rift', 'chainflip'] }
const error = {
  type: 'object', required: ['error'],
  properties: { error: { type: 'object', required: ['code', 'message'], properties: { code: { type: 'string' }, message: { type: 'string' } } } },
}
const errorRef = (description) => ({ description, content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } })

export const SPEC = {
  openapi: '3.1.0',
  info: {
    title: 'MeritSwap API',
    version: '1.0.0',
    summary: 'Cross-chain swap prices and deposit addresses. No key, no account, no fee added by MeritSwap.',
    description: 'MeritSwap compares THORChain, NEAR Intents, Relay, BOB Gateway, Layerswap, RIFT and Chainflip and opens the swap on the route you pick. '
      + 'Funds never pass through MeritSwap: the user sends to the route\'s own deposit address and receives on their own address. '
      + 'Every deposit address is checked before it is returned (recipient, refund address, asset, amount and minimum payout). '
      + 'Limits per IP address: 30 quotes, 10 swap requests and 60 status reads per minute, and 16 open swaps per hour.',
    contact: { url: 'https://meritswap.com/support' },
    license: { name: 'AGPL-3.0-only', url: 'https://github.com/MeritSwap/merit-core/blob/main/LICENSE' },
  },
  servers: [{ url: 'https://meritswap.com/api/v1' }],
  paths: {
    '/assets': {
      get: {
        operationId: 'listAssets',
        summary: 'List supported assets',
        description: 'Every asset the API can swap, with the routes that can send it and receive it. Cached for 10 minutes.',
        responses: {
          200: { description: 'Assets', content: { 'application/json': { schema: { type: 'object', properties: { assets: { type: 'array', items: { $ref: '#/components/schemas/Asset' } } } } } } },
          429: errorRef('Rate limited'),
          503: errorRef('Temporarily unavailable: the routes could not be reached. Retry shortly.'),
        },
      },
    },
    '/quote': {
      get: {
        operationId: 'getQuote',
        summary: 'Get prices from every route',
        description: 'Asks every route that can carry the swap and returns their prices, best first. Each price has a quote_id that POST /swaps accepts for 2 minutes. Network and route fees are included in amount_out.',
        parameters: [
          { name: 'from', in: 'query', required: true, schema: assetId, description: 'Asset the user sends.' },
          { name: 'to', in: 'query', required: true, schema: assetId, description: 'Asset the user receives.' },
          { name: 'amount', in: 'query', required: true, schema: decimal, description: 'Amount of from, in whole units.' },
          { name: 'slippage_bps', in: 'query', required: false, schema: { type: 'integer', minimum: 10, maximum: 500, default: 100 }, description: 'Maximum slippage in basis points. min_amount_out is amount_out minus this.' },
          { name: 'fee_bps', in: 'query', required: false, schema: { type: 'integer', minimum: 0, maximum: 100, default: 0 }, description: 'Your own fee in basis points (100 = 1%), taken from the amount sent. The route pays it to your address; MeritSwap takes 0% of it. With a fee, only routes whose recipient you give are priced.' },
          { name: 'fee_address', in: 'query', required: false, schema: { type: 'string', pattern: '^0x[0-9a-fA-F]{40}$' }, description: 'One EVM address you control, paid by NEAR Intents (as a NEAR Intents balance of this 0x account), Relay (in USDC, claimed through Relay), BOB Gateway (in USDT on Ethereum), Layerswap (on Base), RIFT (in the coin the user receives, on swaps to EVM chains) and Chainflip (in USDC, once the address is registered as the payout address at chainflip-broker.io, which is free). Use a wallet address, not a contract. fee_near_account and fee_evm_address override it for their routes.' },
          { name: 'fee_near_account', in: 'query', required: false, schema: { type: 'string' }, description: 'NEAR account that NEAR Intents pays the fee to. 1Click splits app fees 50/50; your share is in integrator_fee.your_share_bps.' },
          { name: 'fee_evm_address', in: 'query', required: false, schema: { type: 'string', pattern: '^0x[0-9a-fA-F]{40}$' }, description: 'EVM address that Relay (in USDC, claimed through Relay), BOB Gateway (in USDT on Ethereum), Layerswap (on Base), RIFT (in the coin received, on swaps to EVM chains) and Chainflip (in USDC, see fee_address) pay the fee to.' },
          { name: 'fee_btc_address', in: 'query', required: false, schema: { type: 'string' }, description: 'Bitcoin address that RIFT pays the fee to on swaps to BTC. Fees below about 300 to 550 sats cannot be paid, so very small swaps are not quoted on RIFT with a fee.' },
          { name: 'fee_thorname', in: 'query', required: false, schema: { type: 'string', pattern: '^[a-zA-Z0-9+_-]{1,30}$' }, description: 'Registered THORName that THORChain pays the full fee to (in RUNE, or the THORName preferred asset). It must not expire within a day.' },
        ],
        responses: {
          200: { description: 'Quotes', content: { 'application/json': { schema: { $ref: '#/components/schemas/QuoteResponse' } } } },
          400: errorRef('Invalid input'),
          429: errorRef('Rate limited'),
          503: errorRef('Temporarily unavailable: the routes could not be reached. Retry shortly.'),
        },
      },
    },
    '/swaps': {
      post: {
        operationId: 'createSwap',
        summary: 'Open a swap and get its deposit address',
        description: 'Opens the swap priced by quote_id. The route is asked again with your addresses; if the new price is below min_amount_out, or any check fails, no address is returned. Send exactly deposit.amount of deposit.asset to deposit.address before deposit.expires_at, and include deposit.memo when it is not null. Usually answers within a few seconds.',
        requestBody: {
          required: true,
          content: { 'application/json': { schema: {
            type: 'object', required: ['quote_id', 'destination'],
            properties: {
              quote_id: { type: 'string', description: 'From GET /quote. Valid for 2 minutes.' },
              destination: { type: 'string', description: 'Address that receives the swapped asset.' },
              refund_address: { type: 'string', description: 'Address on the sending chain for refunds. Required for every route except thorchain, which refunds to the address the deposit came from (leave it empty).' },
            },
          } } },
        },
        responses: {
          201: { description: 'Swap opened', content: { 'application/json': { schema: { $ref: '#/components/schemas/Swap' } } } },
          400: errorRef('Invalid input or quote_id'),
          403: errorRef('This route is not available in your region'),
          409: errorRef('The price moved past slippage, or the route can no longer carry the pair. Get a new quote.'),
          410: errorRef('quote_id expired'),
          413: errorRef('Body larger than 4 KB'),
          422: errorRef('The route refused the request or a safety check did not pass. Nothing was sent.'),
          429: errorRef('Rate limited, or too many open swaps from this connection'),
          503: errorRef('Paused, or temporarily unavailable'),
        },
      },
    },
    '/swaps/{swap_id}': {
      get: {
        operationId: 'getSwap',
        summary: 'Get the status of a swap',
        parameters: [{ name: 'swap_id', in: 'path', required: true, schema: { type: 'string', pattern: '^[0-9A-Za-z]{16}([0-9A-Za-z]{8})?$' } }],
        responses: {
          200: { description: 'Status', content: { 'application/json': { schema: { $ref: '#/components/schemas/SwapStatus' } } } },
          400: errorRef('Invalid swap_id'),
          404: errorRef('Unknown swap_id'),
          429: errorRef('Rate limited'),
          503: errorRef('Temporarily unavailable: the routes could not be reached. Retry shortly.'),
        },
      },
    },
  },
  components: {
    schemas: {
      Error: error,
      Asset: {
        type: 'object', required: ['id', 'chain', 'symbol', 'send', 'receive'],
        properties: {
          id: assetId, chain: { type: 'string' }, symbol: { type: 'string' }, contract: { type: ['string', 'null'] },
          send: { type: 'array', items: route, description: 'Routes that accept this asset as the one sent.' },
          receive: { type: 'array', items: route, description: 'Routes that can pay out this asset.' },
        },
      },
      Quote: {
        type: 'object', required: ['route', 'amount_out', 'min_amount_out', 'quote_id'],
        properties: {
          route, route_name: { type: 'string' }, amount_out: decimal,
          min_amount_out: { ...decimal, description: 'amount_out minus slippage_bps. The swap is refunded rather than paying less, except where rate_locked is false.' },
          est_seconds: { type: ['integer', 'null'] },
          rate_locked: { type: 'boolean', description: 'False for rift: RIFT fills the swap at the best price it finds when the deposit arrives, so the payout can be a little above or below amount_out. min_amount_out is checked only when the swap is opened. If RIFT cannot fill it, the deposit is refunded to refund_address.' },
          integrator_fee: { $ref: '#/components/schemas/IntegratorFee' },
          quote_id: { type: ['string', 'null'], description: 'Pass to POST /swaps. Null if opening swaps is unavailable.' },
        },
      },
      IntegratorFee: {
        type: 'object', description: 'Present only when fee_bps was given. amount_out is already net of it.',
        properties: {
          bps: { type: 'integer' }, amount: { ...decimal, description: 'The fee in asset (an estimate on routes that take it during the swap).' }, asset: { ...assetId, description: 'The asset sent, or the asset received on rift.' },
          recipient: { type: 'string' }, paid_by: route,
          your_share_bps: { type: 'integer', description: 'The part of bps the route pays you (NEAR Intents keeps half; the other routes pay all of it).' },
          merit_share_bps: { type: 'integer', const: 0 },
        },
      },
      QuoteResponse: {
        type: 'object', required: ['from', 'to', 'amount', 'slippage_bps', 'quotes', 'unavailable'],
        properties: {
          from: assetId, to: assetId, amount: decimal, slippage_bps: { type: 'integer' }, merit_fee_bps: { type: 'integer', const: 0 },
          integrator_fee_bps: { type: 'integer', minimum: 0, maximum: 100 },
          expires_at: { type: 'string', format: 'date-time' },
          quotes: { type: 'array', items: { $ref: '#/components/schemas/Quote' } },
          unavailable: { type: 'array', items: { type: 'object', properties: { route, reason: { type: 'string' } } } },
        },
      },
      Swap: {
        type: 'object', required: ['swap_id', 'route', 'deposit', 'min_amount_out', 'destination', 'status_url', 'track_url'],
        properties: {
          swap_id: { type: 'string' }, route, route_name: { type: 'string' }, from: assetId, to: assetId,
          deposit: {
            type: 'object', required: ['address', 'amount', 'asset', 'memo', 'exact_amount_required', 'expires_at'],
            properties: {
              address: { type: 'string' }, amount: decimal, asset: assetId,
              memo: { type: ['string', 'null'], description: 'Memo or destination tag to include with the deposit. Null when none is needed.' },
              exact_amount_required: { type: 'boolean', description: 'True for thorchain: the swap is recognised from the exact amount, so send exactly deposit.amount.' },
              expires_at: { type: ['string', 'null'], format: 'date-time' },
            },
          },
          amount_out: decimal, min_amount_out: decimal, rate_locked: { type: 'boolean', description: 'See Quote.rate_locked.' }, destination: { type: 'string' }, refund_address: { type: ['string', 'null'] },
          integrator_fee: { type: ['object', 'null'], properties: { bps: { type: 'integer' }, recipient: { type: 'string' }, paid_by: route, merit_share_bps: { type: 'integer', const: 0 } } },
          status_url: { type: 'string', format: 'uri' }, track_url: { type: 'string', format: 'uri', description: 'A page the user can open to follow the swap.' },
        },
      },
      SwapStatus: {
        type: 'object', required: ['swap_id', 'route', 'state'],
        properties: {
          swap_id: { type: 'string' }, route: { type: 'string' }, route_name: { type: 'string' }, from: assetId, to: assetId,
          amount_in: decimal, destination: { type: 'string' },
          state: { type: 'string', enum: ['awaiting_deposit', 'processing', 'under_review', 'completed', 'refunding', 'refunded', 'expired'], description: 'under_review: RIFT paused the swap for a manual review. The funds are not lost; contact support@meritswap.com with the swap_id.' },
          deposit_tx: { type: ['string', 'null'] }, payout_tx: { type: ['string', 'null'] },
          amount_out: { type: ['string', 'null'], description: 'Amount actually received, once the route reports it.' },
          explorer: { type: ['string', 'null'], format: 'uri' }, track_url: { type: 'string', format: 'uri' },
        },
      },
    },
  },
}

export const onRequestOptions = preflight

export function onRequestGet() {
  return new Response(JSON.stringify(SPEC, null, 2), {
    headers: { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=3600' },
  })
}
