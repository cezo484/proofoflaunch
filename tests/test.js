"use strict";
const assert = require("node:assert");
const app = require("../app.js");

let passed = 0;
function t(name, fn) { fn(); passed++; console.log("ok - " + name); }

const TOKEN = "0x" + "a".repeat(40);
const PAIR = "0x" + "b".repeat(40);
const LOCK = "0x" + "c".repeat(40);
const VESTING = "0x" + "d".repeat(40);
const BENEFICIARY = "0x" + "e".repeat(40);

const word = (hex) => hex.padStart(64, "0");
const addrWord = (addr) => word(addr.slice(2).toLowerCase());
const strResult = (s) => {
  const hex = Buffer.from(s, "utf8").toString("hex");
  return "0x" + word("20") + word(s.length.toString(16)) + hex.padEnd(64, "0");
};

t("validates EVM addresses", () => {
  assert.equal(app.validateEvmAddress("0x" + "a".repeat(40)), true);
  assert.equal(app.validateEvmAddress("0x123"), false);
  assert.equal(app.validateEvmAddress(""), false);
});

t("accepts only https URLs", () => {
  assert.equal(app.validateHttpsUrl("https://example.org/audit"), true);
  assert.equal(app.validateHttpsUrl("http://example.org/audit"), false);
  assert.equal(app.validateHttpsUrl("javascript:alert(1)"), false);
  assert.equal(app.validateHttpsUrl("not a url"), false);
  assert.equal(app.validateHttpsUrl(""), false);
});

t("escapes HTML in user text", () => {
  assert.equal(app.escapeHtml('<img src=x onerror="alert(1)">'), "&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
  assert.equal(app.escapeHtml("a & b's"), "a &amp; b&#39;s");
  assert.equal(app.escapeHtml(null), "");
});

t("declared-only strong sample scores below fully verified", () => {
  const declared = app.computeScore(app.PRESETS.strong);
  assert.ok(declared.score < 100, "declared-only must not reach 100, got " + declared.score);
  assert.equal(declared.parts.liquidity, 10);
  assert.equal(declared.parts.vesting, 6);
  assert.equal(declared.parts.audit, 7);
  assert.equal(declared.parts.contract, 2);
  const verification = {
    contract: { level: "verified" }, liquidity: { level: "verified" },
    vesting: { level: "verified" }, audit: { level: "verified" },
  };
  const verified = app.computeScore(app.PRESETS.strong, verification);
  assert.equal(verified.score, 100);
  assert.equal(verified.grade, "A");
  assert.equal(verified.flags.length, 0);
});

t("partial verification scores between declared and verified", () => {
  const verification = {
    contract: { level: "verified" }, liquidity: { level: "partial" },
    vesting: { level: "partial" }, audit: { level: "partial" },
  };
  const r = app.computeScore(app.PRESETS.strong, verification);
  assert.equal(r.parts.liquidity, 15);
  assert.equal(r.parts.vesting, 10);
  assert.equal(r.parts.audit, 10);
  assert.ok(r.score > app.computeScore(app.PRESETS.strong).score);
  assert.ok(r.score < 100);
});

t("risky sample scores low with flags", () => {
  const r = app.computeScore(app.PRESETS.risky);
  assert.equal(r.score, 0);
  assert.equal(r.grade, "D");
  assert.ok(r.flags.length >= 6);
});

t("score parts respect boundaries", () => {
  assert.equal(app.liquidityScore(24), 25);
  assert.equal(app.liquidityScore(0), 0);
  assert.equal(app.teamScore(5), 20);
  assert.equal(app.teamScore(31), 0);
  assert.equal(app.vestingScore(12), 12);
  assert.equal(app.auditScore("audited"), 15);
  assert.equal(app.gradeFor(85), "A");
  assert.equal(app.gradeFor(49), "D");
});

t("buildProof shapes JSON, clamps values and drops unsafe links", () => {
  const p = app.buildProof({ ...app.PRESETS.strong, teamAllocationPct: 250, ticker: "abc", docsUrl: "http://insecure.example", auditUrl: "javascript:alert(1)" });
  assert.equal(p.ticker, "ABC");
  assert.equal(p.disclosures.teamAllocationPct, 100);
  assert.equal(p.disclosures.docsUrl, "");
  assert.equal(p.disclosures.auditUrl, "");
  assert.equal(p.checks.contract.status, "not-checked");
  assert.equal(p.verification.liquidity, "declared");
  assert.ok(p.note.includes("creator-reported"));
});

t("invalid verification addresses are flagged and dropped", () => {
  const p = app.buildProof({ ...app.PRESETS.strong, pairAddress: "0x123", vestingAddress: "nope" });
  assert.equal(p.disclosures.pairAddress, "");
  assert.equal(p.disclosures.vestingAddress, "");
  assert.ok(p.flags.some((f) => f.includes("Pair address is invalid")));
  assert.ok(p.flags.some((f) => f.includes("Vesting address is invalid")));
});

t("decodes uint, string, address and reserves ABI values", () => {
  assert.equal(app.decodeUint("0x" + "0".repeat(63) + "1"), "1");
  assert.equal(app.decodeString(strResult("ABC")), "ABC");
  assert.equal(app.decodeAddress("0x" + addrWord(TOKEN)), TOKEN);
  const reserves = app.decodeReserves("0x" + word("64") + word("c8") + word("10"));
  assert.equal(reserves.reserve0, "100");
  assert.equal(reserves.reserve1, "200");
  assert.equal(reserves.blockTimestampLast, 16);
  assert.equal(app.encodeAddressParam(LOCK), "0".repeat(24) + "c".repeat(40));
  assert.equal(app.sameAddress(TOKEN.toUpperCase().replace("0X", "0x"), TOKEN), true);
});

function rpcMock(handlers) {
  return async (url, opts) => {
    const body = JSON.parse(opts.body);
    let result = "0x";
    if (body.method === "eth_getCode") result = handlers.code ? handlers.code(body.params[0]) : "0x6000";
    if (body.method === "eth_call") {
      const { to, data } = body.params[0];
      result = handlers.call(to, data);
    }
    return { json: async () => ({ result }) };
  };
}

async function asyncTests() {
  const contractFetch = rpcMock({
    call: (to, data) => {
      if (data === app.SELECTORS.symbol) return strResult("POL");
      if (data === app.SELECTORS.decimals) return "0x" + word("12");
      if (data === app.SELECTORS.totalSupply) return "0x" + word("3e8");
      return strResult("");
    },
  });
  const out = await app.checkContract("https://rpc.example", TOKEN, contractFetch);
  assert.equal(out.status, "checked");
  assert.equal(out.hasCode, true);
  assert.equal(out.symbol, "POL");
  assert.equal(out.decimals, 18);
  assert.equal(out.totalSupply, "1000");
  passed++; console.log("ok - checkContract reads mocked RPC metadata");

  const bad = await app.checkContract("https://rpc.example", "nope", contractFetch);
  assert.equal(bad.status, "invalid-address");
  passed++; console.log("ok - checkContract rejects invalid address");

  const liqFetch = rpcMock({
    call: (to, data) => {
      if (data === app.SELECTORS.token0) return "0x" + addrWord(TOKEN);
      if (data === app.SELECTORS.token1) return "0x" + addrWord("0x" + "f".repeat(40));
      if (data === app.SELECTORS.getReserves) return "0x" + word("64") + word("c8") + word("10");
      if (data === app.SELECTORS.balanceOf + app.encodeAddressParam(LOCK)) return "0x" + word("32");
      if (data === app.SELECTORS.totalSupply) return "0x" + word("64");
      return "0x";
    },
  });
  const liq = await app.checkLiquidity("https://rpc.example", { contractAddress: TOKEN, pairAddress: PAIR, lockAddress: LOCK }, liqFetch);
  assert.equal(liq.level, "verified");
  assert.equal(liq.matchesToken, true);
  assert.equal(liq.hasReserves, true);
  assert.equal(liq.lockedSharePct, 50);
  passed++; console.log("ok - checkLiquidity verifies LP balance in lock contract");

  const liqNoLock = await app.checkLiquidity("https://rpc.example", { contractAddress: TOKEN, pairAddress: PAIR, lockAddress: "" }, liqFetch);
  assert.equal(liqNoLock.level, "partial");
  passed++; console.log("ok - checkLiquidity without lock address stays partial");

  const liqMissing = await app.checkLiquidity("https://rpc.example", { contractAddress: TOKEN, pairAddress: "", lockAddress: "" }, liqFetch);
  assert.equal(liqMissing.status, "not-provided");
  assert.equal(liqMissing.level, "declared");
  passed++; console.log("ok - checkLiquidity without pair stays declared");

  const vestFetch = rpcMock({
    call: (to, data) => {
      if (data === app.SELECTORS.balanceOf + app.encodeAddressParam(VESTING)) return "0x" + word("3e8");
      if (data === app.SELECTORS.beneficiary) return "0x" + addrWord(BENEFICIARY);
      if (data === app.SELECTORS.start) return "0x" + word("65f00000");
      if (data === app.SELECTORS.duration) return "0x" + word("2dc6c00");
      if (data === app.SELECTORS.released) return "0x" + word("0");
      return "0x";
    },
  });
  const vest = await app.checkVesting("https://rpc.example", { contractAddress: TOKEN, vestingAddress: VESTING }, vestFetch);
  assert.equal(vest.level, "verified");
  assert.equal(vest.tokenBalance, "1000");
  assert.equal(vest.beneficiary, BENEFICIARY);
  assert.equal(vest.scheduleReadable, true);
  passed++; console.log("ok - checkVesting verifies balance and readable schedule");

  const vestBareFetch = rpcMock({
    call: (to, data) => {
      if (data === app.SELECTORS.balanceOf + app.encodeAddressParam(VESTING)) return "0x" + word("3e8");
      throw new Error("execution reverted");
    },
  });
  const vestBare = await app.checkVesting("https://rpc.example", { contractAddress: TOKEN, vestingAddress: VESTING }, vestBareFetch);
  assert.equal(vestBare.level, "partial");
  passed++; console.log("ok - checkVesting without readable schedule stays partial");

  const auditOk = async () => ({ ok: true, status: 200, text: async () => "Audit report for contract " + TOKEN });
  const audit = await app.checkAuditLink("https://example.org/audit", TOKEN, auditOk);
  assert.equal(audit.level, "verified");
  assert.equal(audit.addressFound, true);
  passed++; console.log("ok - checkAuditLink verifies address on audit page");

  const auditNoAddr = async () => ({ ok: true, status: 200, text: async () => "Audit report, no address here" });
  const auditPartial = await app.checkAuditLink("https://example.org/audit", TOKEN, auditNoAddr);
  assert.equal(auditPartial.level, "partial");
  passed++; console.log("ok - checkAuditLink without address stays partial");

  const auditCors = async () => { throw new Error("CORS blocked"); };
  const auditUnreachable = await app.checkAuditLink("https://example.org/audit", TOKEN, auditCors);
  assert.equal(auditUnreachable.status, "unreachable");
  assert.equal(auditUnreachable.level, "declared");
  passed++; console.log("ok - checkAuditLink reports CORS failure as unchecked, not verified");

  const auditBad = await app.checkAuditLink("http://example.org/audit", TOKEN, auditOk);
  assert.equal(auditBad.status, "invalid-url");
  passed++; console.log("ok - checkAuditLink rejects non-https links");

  const all = await app.runAllChecks("https://rpc.example", {
    contractAddress: TOKEN, pairAddress: PAIR, lockAddress: LOCK,
    vestingAddress: VESTING, auditUrl: "https://example.org/audit",
  }, async (url, opts) => {
    if (!opts || !opts.body) return auditOk();
    const body = JSON.parse(opts.body);
    if (body.method === "eth_getCode") return { json: async () => ({ result: "0x6000" }) };
    const { data } = body.params[0];
    const map = {
      [app.SELECTORS.symbol]: strResult("POL"),
      [app.SELECTORS.token0]: "0x" + addrWord(TOKEN),
      [app.SELECTORS.token1]: "0x" + addrWord("0x" + "f".repeat(40)),
      [app.SELECTORS.getReserves]: "0x" + word("64") + word("c8") + word("10"),
      [app.SELECTORS.balanceOf + app.encodeAddressParam(LOCK)]: "0x" + word("32"),
      [app.SELECTORS.balanceOf + app.encodeAddressParam(VESTING)]: "0x" + word("3e8"),
      [app.SELECTORS.beneficiary]: "0x" + addrWord(BENEFICIARY),
      [app.SELECTORS.totalSupply]: "0x" + word("64"),
    };
    return { json: async () => ({ result: map[data] || "0x" }) };
  });
  assert.equal(all.contract.hasCode, true);
  assert.equal(all.liquidity.level, "verified");
  assert.equal(all.vesting.level, "verified");
  assert.equal(all.audit.level, "verified");
  passed++; console.log("ok - runAllChecks verifies every item with mocked sources");
}

asyncTests().then(() => {
  console.log(passed + " tests passed");
}).catch((e) => { console.error(e); process.exit(1); });
