# WalletReceipt

> **Live Demo:** https://receipt.sidecoo.com  
> **Demo Video (87s MP4):** https://github.com/boowenchen/walletreceipt-solana/releases/download/v1.0.0/walletreceipt-demo.mp4

**What could this wallet sell for in USDC?** Open a public Solana wallet as a thermal receipt. Compare its paper value with estimated proceeds, tap a holding to read its token nutrition label, and take the receipt home as a PNG.

The bundled **Meme basket** receipt shows **$8,971.42** on paper and **$7,868.93** in modeled proceeds. Three of its five token mints still allow their issuer to freeze balances. Powered by CoinGecko. [Watch the 87-second demo](docs/demo.mp4)

![Desktop wallet receipt with paper value, estimated cash-out and itemized holdings](docs/screenshots/receipt-desktop.png)

## Run the app

Use Node.js 24 or later and npm. A fresh installation needs internet access to download the pinned development tools. The three captured examples run locally after installation.

```sh
npm ci
npm run dev
```

Open **http://127.0.0.1:8794**. The first public wallet opens with a dated snapshot. Select a second wallet, scan a public address, connect a Solana wallet, or select a holding to open its label. **Save PNG** exports the current receipt or label. The eye button opens a preview.

The USDC label shows its on-chain freeze authority alongside its liquidity grade. [Open the USDC label](http://127.0.0.1:8794/label/EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v?mode=snapshot)

## What the receipt measures

**Paper value** is the observed USD price multiplied by the wallet quantity. **Estimated cash-out** is the modeled dollar value of the USDC a sale could return. WalletReceipt reads public holdings and market data. Connecting a wallet shares its public address for a read-only scan.

| Step | Calculation |
| --- | --- |
| Count the wallet | Read native SOL and each nonzero SPL Token and Token-2022 account. Sum balances in base units for each mint. Frozen quantities contribute to paper value and are excluded from proceeds. |
| Identify a path | Inspect GeckoTerminal's returned top pools for a direct USDC pair or a pair with wrapped SOL that connects to a SOL/USDC pool. Match mint addresses and token sides. Compare candidate paths with the same $1,000 sale. |
| Estimate a sale | Model each pool as two equal reserves in dollars. For input value `x` and total pool liquidity `L`, apply a 1% allowance, then compute `(0.99 × x) / (1 + (0.99 × x) / (L/2))`. A lower pool-side mark reduces the input further. Holdings using the same final pool share its available depth. Existing USDC requires no swap. |
| Read the gap | The difference includes modeled price impact, the per-hop allowance and holdings with no eligible exit. Incomplete inputs are identified next to the figures. |

This is a pool-depth estimate. Pool prices can move. Concentrated liquidity, fees and actual routing can change execution. A missing price or unreadable pool gets an unknown value. A successful search with no supported route gets `NO_ROUTE` within the returned pool set. Neither result establishes what every exchange can offer. Custody and staking positions outside native SOL and token-account balances are outside this receipt.

## Read the nutrition label

The single-mint label models sales of **$100, $1,000 and $5,000** independently of any wallet balance. Factor percentages show progress toward WalletReceipt's published benchmarks. The exit table rounds dollar amounts to cents and impact percentages to at most two decimal places.

| Factor | Weight | Full benchmark |
| --- | ---: | --- |
| Pool liquidity | 35% | $250,000 of total liquidity |
| Pool age | 15% | 90 days, measured at the observation time |
| 24-hour volume | 20% | $100,000 traded |
| Buy/sell activity | 15% | Equal buy and sell counts, with at least 20 trades |
| Authority safety | 15% | Mint authority revoked (40 points) and freeze authority revoked (60 points) |

Each factor is capped at 100. For trading activity, multiply the balanced share `2 × min(buys, sells) / (buys + sells)` by `min(trades / 20, 1)`. The weighted score is rounded to an integer. Grade cutoffs are A ≥ 85, B ≥ 70, C ≥ 55, D ≥ 40 and F below 40. A confirmed lack of a modeled exit earns F. Missing required evidence leaves the grade open. An active freeze authority has a plain-language warning even on a heavily traded token.

![Token nutrition label with the five benchmarks and three sale sizes](docs/screenshots/nutrition-desktop.png)

## Sources and provenance

**Powered by CoinGecko.** GeckoTerminal provides prices, pair identities, USD reserves, pool creation times, 24-hour traded USD and buy/sell counts. The default uses the public Solana `/tokens/multi/{mints}` and `/tokens/{mint}/pools` endpoints. An optional CoinGecko API key selects the equivalent Onchain endpoints. [Token data](https://docs.coingecko.com/reference/tokens-data-contract-addresses) · [Top pools by token](https://docs.coingecko.com/reference/top-pools-contract-address)

Solana mainnet supplies lamports, token-account balances and states, and mint/freeze authority. The Worker calls `getBalance`, `getTokenAccountsByOwner` for both token programs, and `getMultipleAccounts` with confirmed commitment. [SOL balances](https://solana.com/docs/rpc/http/getbalance) · [Token accounts by owner](https://solana.com/docs/rpc/http/gettokenaccountsbyowner) · [Multiple accounts](https://solana.com/docs/rpc/http/getmultipleaccounts)

The keyless Worker tries the Solana public RPC and, on failure, Quicknode's documented public demo endpoint. Wallet scan JSON includes a provider label, UTC time and slot for each inventory call. Setting `SOLANA_RPC_URL` sends all Solana requests to your dedicated endpoint. [Solana public endpoints](https://solana.com/developers/docs/rpc) · [Quicknode's working RPC examples](https://www.quicknode.com/docs/solana/getTokenAccountsByOwner)

| Source badge | What the reader is seeing |
| --- | --- |
| `LIVE` | The inputs used were obtained on this scan. |
| `VERIFIED_SNAPSHOT` | Stored observations of the same wallet or mint, with their original UTC retrieval times. |
| `MIXED` | Live and captured inputs contributed. The receipt exposes source dates. |
| `UNAVAILABLE` or an incomplete result | Required inputs were missing. A subtotal only covers the available observations. Source details identify the affected price or pool lookup. |

The three example names describe public addresses observed in on-chain trades. They make no claim about the owners' identities. Each address and its original public trade signature is in [the sample list](data/examples.json). The [capture](data/snapshot.json) includes response data, pool URLs, UTC timestamps, RPC slots and token-program identities. The [SHA-256 receipt](data/snapshot.sha256) identifies the bundled capture.

Large wallets retain all decoded nonzero holding rows. A live request checks up to 300 mint records and 20 pool lists, prioritizing higher-value positions for pool reads. Each additional position uses available captured evidence or is marked unresolved.

```sh
npm run verify:snapshot
npm test
```

To collect a **new** observation, run `npm run capture`. This explicitly replaces the bundled snapshot on success. If the provider limits requests, `npm run capture -- --resume` reuses successful public responses collected within the last hour and preserves their original timestamps. For the exact numbers shown in the demo, use the bundled snapshot.

## Architecture and Blinks

The browser serves self-hosted HTML, typefaces, JavaScript and a Canvas exporter from `public/`. `worker/index.ts` dispatches to the market reader, Solana decoder, valuation model and Actions handler. The Worker keeps credentials server-side. A local Wrangler process runs the same entry point used by Cloudflare Workers.

| Request | Result |
| --- | --- |
| `GET /api/examples` | Three public wallet examples |
| `GET /api/scan?address={address}` | A wallet receipt or a token label, detected from the on-chain account |
| `GET /api/scan?address={address}&mode=snapshot` | Deterministic replay of a captured wallet or mint |
| `GET /label/{mint}` | Shareable token page mapped to an Action |
| `GET /actions.json` | Blink discovery rules |
| `GET /api/actions/nutrition?mint={mint}` | Action metadata including the grade, source, a modeled sale and a link |
| `POST /api/actions/nutrition?mint={mint}` | An `external-link` Action response which opens the label |

Action endpoints handle browser preflight and advertise the Solana mainnet blockchain ID and Action version. The public HTTPS origin and Blink client determine whether a link unfurls on X. [Solana Actions and Blinks](https://solana.com/developers/docs/tools/actions)

## Cloudflare package

The default setup uses public endpoints and requires no keys. For local overrides, copy [.env.example](.env.example) to `.dev.vars` and set only the values you use. `SOLANA_RPC_URL` selects a mainnet provider. `COINGECKO_API_KEY` uses Pro by default and `COINGECKO_API_PLAN=demo` selects the Demo host. Keep deployed credentials in Worker secrets.

```sh
npx wrangler deploy --dry-run
```

The deployment contains the Worker, bundled captured data and the assets under `public/`. `wrangler.jsonc` defines the `ASSETS` binding and routing. Screenshots, voice files, the demo video and development tools are outside the deployed asset directory. For a public release, deploy the same configuration to the chosen Cloudflare account and verify the Action using its public HTTPS URL. [Cloudflare static asset binding](https://developers.cloudflare.com/workers/static-assets/binding/)

## Mobile and share card

![Mobile wallet receipt at a 390 by 844 CSS pixel viewport](docs/screenshots/receipt-mobile.png)

![PNG share-card preview](docs/screenshots/share-preview.png)

The build report records the test run, browser checks, video metadata and deployment dry run. The demo script includes the commands for rebuilding the narrated video. [Build report](BUILD_REPORT.md) · [Demo script](DEMO-SCRIPT.md)

Application code uses the MIT License. The bundled typefaces have separate licenses. [MIT License](LICENSE) · [Font licenses](public/fonts/)
