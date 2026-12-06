"use strict";
// Live read-only RPC test. Network-dependent; run manually:
//   node tests/live-rpc.js
// Reads public chain data only (eth_getCode / eth_call). Sends no transactions.
const app = require("../app.js");

const RPC = "https://ethereum-rpc.publicnode.com";
const USDC = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
const USDC_WETH_PAIR = "0xB4e16d0168e52d35CaCD2c6185b44281Ec28C9Dc";

async function main() {
  const contract = await app.checkContract(RPC, USDC);
  console.log("contract:", JSON.stringify(contract));
  if (!(contract.status === "checked" && contract.hasCode && contract.symbol && contract.decimals != null && contract.totalSupply)) {
    throw new Error("live contract metadata check failed");
  }
  const liquidity = await app.checkLiquidity(RPC, { contractAddress: USDC, pairAddress: USDC_WETH_PAIR, lockAddress: "" });
  console.log("liquidity:", JSON.stringify(liquidity));
  if (!(liquidity.pairHasCode && liquidity.matchesToken && liquidity.hasReserves)) {
    throw new Error("live liquidity pair check failed");
  }
  console.log("live RPC test passed");
}

main().catch((e) => { console.error("live RPC test failed:", e && e.message || e); process.exit(1); });
