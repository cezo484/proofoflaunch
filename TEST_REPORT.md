# Test report

## Unit tests (offline, mocked sources)

Command: `node tests/test.js`

Result: 22 tests passed.

Coverage: EVM address validation, https-only URL validation, HTML escaping, declared vs partial vs verified scoring, risky sample scoring, score boundaries, proof JSON shape with clamping and unsafe-link dropping, invalid verification-address flagging, ABI uint/string/address/reserves decoding, mocked contract check, liquidity lock verification (verified/partial/declared), vesting verification (verified/partial), audit link verification (verified/partial/CORS-unreachable/non-https rejection), and a combined runAllChecks pass.

## Live RPC test (read-only, public endpoint)

Command: `node tests/live-rpc.js`

Result: passed on 2026-12-06 against `https://ethereum-rpc.publicnode.com`.

- Contract check on USDC (`0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48`): code present, name "USD Coin", symbol "USDC", decimals 6, totalSupply read live.
- Liquidity check on the USDC/WETH pair (`0xB4e16d0168e52d35CaCD2c6185b44281Ec28C9Dc`): pair code present, token0 matches USDC, live reserves read. Level stayed "partial" because no lock address was supplied, which is the honest result.

The live test sends no transactions; it uses `eth_getCode` and `eth_call` only.

## Security checks

- User input is rendered with `textContent` only; no `innerHTML` writes of user data, no `eval`, no dynamic code execution.
- Addresses must match the EVM format; links and custom RPC URLs must be valid https URLs. Invalid values are flagged and dropped from the proof JSON.
- A Content-Security-Policy meta tag restricts scripts, styles and images to the same origin; network connections are limited to https (RPC endpoints and the audit link check).
- No secrets, keys or tokens in the source. Tests cover HTML escaping, https-only validation and unsafe-link dropping.

## Not covered

Browser rendering was not screenshot-tested in this run. Live vesting and live lock-balance reads were verified with mocked RPC responses, not against a live vesting/lock contract. Audit-page reading in a browser can still be blocked by the target site's CORS policy; the app reports that as "could not be checked" instead of assuming verification.
