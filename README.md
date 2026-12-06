# ProofOfLaunch

![ProofOfLaunch cover](assets/cover.svg)

<img src="assets/logo.svg" alt="ProofOfLaunch logo" width="96">

ProofOfLaunch turns token launch claims into a public proof card with a trust score. Creators disclose liquidity lock, team allocation, vesting, multisig, audit status and public links. Holders see the score, the missing pieces and a copyable proof JSON in seconds.

Repository: https://github.com/cezo484/proofoflaunch

## Run

Open `index.html` in a browser. No build step and no dependencies.

## Test

```bash
node tests/test.js        # 22 offline tests with mocked sources
node tests/live-rpc.js    # live read-only RPC test (network required)
```

## Verification levels

Every scored claim carries a level, and the score respects it: on-chain verified evidence earns full points, partial evidence earns less, and a bare declaration earns the least.

- **Contract** — verified when contract code is found at the address through a read-only RPC check, with ERC-20 name, symbol, decimals and total supply read when available.
- **Liquidity lock** — verified when the LP pair exists, matches the token, holds reserves, and LP tokens are confirmed in the lock contract (with the locked share of LP supply). A real pair without a confirmed lock balance is partial.
- **Vesting** — verified when the vesting contract holds the token and exposes a readable schedule (beneficiary/start). A contract that only holds tokens is partial.
- **Audit** — verified when the https audit link is reachable and the contract address appears on the page. A reachable page without the address is partial. If the link cannot be checked (network or CORS), it stays declared and the card says so.

## Honest limits

A lock balance proves LP tokens sit in the lock contract now; it does not prove an unlock date, so lock duration stays creator-reported. Vesting contracts that expose no readable schedule getters can only reach partial. Audit verification confirms the address appears on the linked page; it does not judge audit quality. Sample presets are labelled sample data. Nothing here is a safety guarantee.

## Security

User input is rendered with `textContent` only (no `innerHTML` writes of user data). Addresses must match the EVM format and links must be valid https URLs; invalid values are flagged and dropped. Chain access is read-only (`eth_getCode` / `eth_call`). A Content-Security-Policy meta tag keeps scripts, styles and images same-origin and limits network connections to https. No secrets in the source.

## Files

- `index.html`, `styles.css`, `app.js` — the app.
- `tests/test.js` — 22 Node tests for scoring levels, ABI decoding, verification checks and security validation with mocked sources.
- `tests/live-rpc.js` — live read-only RPC test against a public endpoint.
- `TEST_REPORT.md` — test results, including the live RPC run.
- `ideas.md` — 30-idea elimination and scoring.
- `techfun-form.md` — tech.fun submission draft fields.
- `assets/logo.svg`, `assets/cover.svg` — repository-rendered visuals matching the selected logo and cover.
- `assets/logo.webp`, `assets/cover.webp` — selected upload visuals kept with the project files.
- `LICENSE` — MIT license.

## License

MIT. See `LICENSE`.
