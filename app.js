"use strict";

// ProofOfLaunch core logic. Pure functions are exported for Node tests;
// browser wiring only runs when a document exists.
//
// Security notes:
// - All user input is rendered with textContent (never innerHTML).
// - Addresses must match the EVM address format; links must be https URLs.
// - Chain access is read-only JSON-RPC (eth_getCode / eth_call) only.
// - No eval, no dynamic code execution, no secrets in this file.

const SELECTORS = {
  name: "0x06fdde03",
  symbol: "0x95d89b41",
  decimals: "0x313ce567",
  totalSupply: "0x18160ddd",
  balanceOf: "0x70a08231",
  token0: "0x0dfe1681",
  token1: "0xd21220a7",
  getReserves: "0x0902f1ac",
  beneficiary: "0x38af3eed",
  start: "0xbe9a6555",
  duration: "0x0fb5a6b4",
  released: "0x96132521",
};

const RPC_PRESETS = {
  ethereum: "https://ethereum-rpc.publicnode.com",
  base: "https://base-rpc.publicnode.com",
  arbitrum: "https://arbitrum-one-rpc.publicnode.com",
  bnb: "https://bsc-rpc.publicnode.com",
};

// Verification levels, strongest first.
const LEVELS = { VERIFIED: "verified", PARTIAL: "partial", DECLARED: "declared", MISSING: "missing" };

function validateEvmAddress(address) {
  return typeof address === "string" && /^0x[0-9a-fA-F]{40}$/.test(address.trim());
}

function validateHttpsUrl(url) {
  if (typeof url !== "string" || !url.trim()) return false;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === "https:";
  } catch (e) {
    return false;
  }
}

function escapeHtml(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function clamp(n, min, max) {
  const v = Number(n);
  if (!Number.isFinite(v)) return min;
  return Math.min(max, Math.max(min, v));
}

function liquidityScore(months) {
  const m = clamp(months, 0, 60);
  if (m >= 24) return 25;
  if (m >= 12) return 21;
  if (m >= 6) return 15;
  if (m >= 3) return 9;
  if (m >= 1) return 4;
  return 0;
}

function teamScore(pct) {
  const p = clamp(pct, 0, 100);
  if (p <= 5) return 20;
  if (p <= 10) return 17;
  if (p <= 15) return 13;
  if (p <= 20) return 9;
  if (p <= 30) return 4;
  return 0;
}

function vestingScore(months) {
  const m = clamp(months, 0, 60);
  if (m >= 24) return 15;
  if (m >= 12) return 12;
  if (m >= 6) return 8;
  if (m >= 3) return 4;
  return 0;
}

function auditScore(status) {
  if (status === "audited") return 15;
  if (status === "in-progress") return 7;
  return 0;
}

// Caps by verification level: on-chain verified evidence earns the full
// declared score; partial evidence earns less; a bare declaration earns
// the least. This keeps unverified claims from scoring like proven facts.
function applyLevelCap(base, level, caps) {
  if (level === LEVELS.VERIFIED) return base;
  if (level === LEVELS.PARTIAL) return Math.min(base, caps.partial);
  if (level === LEVELS.DECLARED) return Math.min(base, caps.declared);
  return 0;
}

function gradeFor(score) {
  if (score >= 85) return "A";
  if (score >= 70) return "B";
  if (score >= 50) return "C";
  return "D";
}

function levelOf(verification, key) {
  const v = verification && verification[key];
  return v && v.level ? v.level : LEVELS.DECLARED;
}

function computeScore(input, verification) {
  const liqLevel = levelOf(verification, "liquidity");
  const vestLevel = levelOf(verification, "vesting");
  const auditLevel = levelOf(verification, "audit");
  const contractLevel = levelOf(verification, "contract");

  const parts = {
    liquidity: applyLevelCap(liquidityScore(input.liquidityLockMonths), liqLevel, { partial: 15, declared: 10 }),
    team: teamScore(input.teamAllocationPct),
    vesting: applyLevelCap(vestingScore(input.vestingMonths), vestLevel, { partial: 10, declared: 6 }),
    multisig: input.multisig ? 10 : 0,
    audit: auditLevel === LEVELS.VERIFIED
      ? 15
      : auditLevel === LEVELS.PARTIAL
        ? (input.auditStatus === "audited" ? 10 : 4)
        : (input.auditStatus === "audited" ? 7 : input.auditStatus === "in-progress" ? 4 : 0),
    links: (validateHttpsUrl(input.docsUrl) ? 5 : 0) + (validateHttpsUrl(input.socialUrl) ? 5 : 0),
    contract: contractLevel === LEVELS.VERIFIED ? 5 : validateEvmAddress(input.contractAddress) ? 2 : 0,
  };
  const score = Object.values(parts).reduce((a, b) => a + b, 0);
  const flags = [];
  if (parts.liquidity < 15) flags.push("Liquidity lock is short or missing.");
  if (liqLevel === LEVELS.DECLARED && liquidityScore(input.liquidityLockMonths) > 0) flags.push("Liquidity lock is creator-reported, not verified on-chain.");
  if (liqLevel === LEVELS.PARTIAL) flags.push("Liquidity pair found on-chain, but LP tokens in a lock contract were not confirmed.");
  if (parts.team < 13) flags.push("Team allocation is high.");
  if (parts.vesting < 8) flags.push("Vesting period is short or missing.");
  if (vestLevel === LEVELS.DECLARED && vestingScore(input.vestingMonths) > 0) flags.push("Vesting is creator-reported, not verified on-chain.");
  if (vestLevel === LEVELS.PARTIAL) flags.push("Vesting contract holds tokens, but its schedule could not be read on-chain.");
  if (!input.multisig) flags.push("No multisig declared.");
  if (input.auditStatus !== "audited") flags.push("No completed audit declared.");
  if (input.auditStatus === "audited" && auditLevel === LEVELS.DECLARED) flags.push("Audit is creator-reported; the audit link was not verified.");
  if (auditLevel === LEVELS.PARTIAL) flags.push("Audit link is reachable, but the contract address was not found on the page.");
  if (!validateHttpsUrl(input.docsUrl)) flags.push("No valid https docs link.");
  if (!validateHttpsUrl(input.socialUrl)) flags.push("No valid https social link.");
  if (!validateEvmAddress(input.contractAddress)) flags.push("Contract address is missing or invalid.");
  if (input.pairAddress && !validateEvmAddress(input.pairAddress)) flags.push("Pair address is invalid.");
  if (input.lockAddress && !validateEvmAddress(input.lockAddress)) flags.push("Lock address is invalid.");
  if (input.vestingAddress && !validateEvmAddress(input.vestingAddress)) flags.push("Vesting address is invalid.");
  if (input.auditUrl && !validateHttpsUrl(input.auditUrl)) flags.push("Audit link must be a valid https URL.");
  return { score, grade: gradeFor(score), parts, flags };
}

function deriveVerification(input, checks) {
  const c = checks || {};
  const contract = c.contract || { status: "not-checked" };
  const liquidity = c.liquidity || { status: "not-checked" };
  const vesting = c.vesting || { status: "not-checked" };
  const audit = c.audit || { status: "not-checked" };
  return {
    contract: {
      level: contract.status === "checked" && contract.hasCode ? LEVELS.VERIFIED : LEVELS.DECLARED,
      detail: contract,
    },
    liquidity: { level: liquidity.level || LEVELS.DECLARED, detail: liquidity },
    vesting: { level: vesting.level || LEVELS.DECLARED, detail: vesting },
    audit: { level: audit.level || LEVELS.DECLARED, detail: audit },
  };
}

function buildProof(input, checks) {
  // Back-compat: a bare contract-check result is accepted as checks.contract.
  const normalized = checks && checks.status ? { contract: checks } : checks;
  const verification = deriveVerification(input, normalized);
  const result = computeScore(input, verification);
  return {
    project: String(input.projectName || "").trim(),
    ticker: String(input.ticker || "").trim().toUpperCase(),
    chain: String(input.chain || "").trim(),
    contractAddress: String(input.contractAddress || "").trim(),
    disclosures: {
      liquidityLockMonths: clamp(input.liquidityLockMonths, 0, 60),
      teamAllocationPct: clamp(input.teamAllocationPct, 0, 100),
      vestingMonths: clamp(input.vestingMonths, 0, 60),
      multisig: Boolean(input.multisig),
      auditStatus: String(input.auditStatus || "none"),
      docsUrl: validateHttpsUrl(input.docsUrl) ? String(input.docsUrl).trim() : "",
      socialUrl: validateHttpsUrl(input.socialUrl) ? String(input.socialUrl).trim() : "",
      milestone: String(input.milestone || "").trim(),
      pairAddress: validateEvmAddress(input.pairAddress) ? String(input.pairAddress).trim() : "",
      lockAddress: validateEvmAddress(input.lockAddress) ? String(input.lockAddress).trim() : "",
      vestingAddress: validateEvmAddress(input.vestingAddress) ? String(input.vestingAddress).trim() : "",
      auditUrl: validateHttpsUrl(input.auditUrl) ? String(input.auditUrl).trim() : "",
    },
    verification: {
      contract: verification.contract.level,
      liquidity: verification.liquidity.level,
      vesting: verification.vesting.level,
      audit: verification.audit.level,
    },
    trustScore: result.score,
    grade: result.grade,
    scoreParts: result.parts,
    flags: result.flags,
    checks: {
      contract: verification.contract.detail,
      liquidity: verification.liquidity.detail,
      vesting: verification.vesting.detail,
      audit: verification.audit.detail,
    },
    note: "Disclosures are creator-reported unless marked verified. Verified items were confirmed with read-only RPC or link checks; partial items have some on-chain evidence but are not fully proven.",
  };
}

function decodeUint(hex) {
  if (!hex || hex === "0x") return null;
  return BigInt(hex).toString(10);
}

function decodeString(hex) {
  if (!hex || hex === "0x") return "";
  const clean = hex.slice(2);
  if (clean.length < 128) return "";
  const len = Number(BigInt("0x" + clean.slice(64, 128)));
  const bytes = clean.slice(128, 128 + len * 2);
  let out = "";
  for (let i = 0; i < bytes.length; i += 2) {
    out += String.fromCharCode(parseInt(bytes.slice(i, i + 2), 16));
  }
  return out;
}

function encodeAddressParam(address) {
  return String(address).trim().toLowerCase().replace(/^0x/, "").padStart(64, "0");
}

function decodeAddress(hex) {
  if (!hex || hex === "0x" || hex.length < 42) return "";
  return "0x" + hex.slice(-40).toLowerCase();
}

function decodeReserves(hex) {
  if (!hex || hex === "0x") return null;
  const clean = hex.slice(2);
  if (clean.length < 192) return null;
  return {
    reserve0: BigInt("0x" + clean.slice(0, 64)).toString(10),
    reserve1: BigInt("0x" + clean.slice(64, 128)).toString(10),
    blockTimestampLast: Number(BigInt("0x" + clean.slice(128, 192))),
  };
}

function sameAddress(a, b) {
  return validateEvmAddress(a) && validateEvmAddress(b) && a.trim().toLowerCase() === b.trim().toLowerCase();
}

async function rpcCall(rpcUrl, method, params, fetchFn) {
  const doFetch = fetchFn || (typeof fetch !== "undefined" ? fetch : null);
  if (!doFetch) throw new Error("fetch unavailable");
  const res = await doFetch(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const json = await res.json();
  if (json.error) throw new Error(json.error.message || "RPC error");
  return json.result;
}

async function ethCall(rpcUrl, to, data, fetchFn) {
  return rpcCall(rpcUrl, "eth_call", [{ to, data }, "latest"], fetchFn);
}

async function hasCodeAt(rpcUrl, address, fetchFn) {
  const code = await rpcCall(rpcUrl, "eth_getCode", [address, "latest"], fetchFn);
  return Boolean(code && code !== "0x");
}

async function checkContract(rpcUrl, address, fetchFn) {
  if (!validateEvmAddress(address)) return { status: "invalid-address" };
  const hasCode = await hasCodeAt(rpcUrl, address, fetchFn);
  const out = { status: "checked", hasCode, name: "", symbol: "", decimals: null, totalSupply: null };
  if (!hasCode) return out;
  try { out.name = decodeString(await ethCall(rpcUrl, address, SELECTORS.name, fetchFn)); } catch (e) { /* optional */ }
  try { out.symbol = decodeString(await ethCall(rpcUrl, address, SELECTORS.symbol, fetchFn)); } catch (e) { /* optional */ }
  try { out.decimals = Number(decodeUint(await ethCall(rpcUrl, address, SELECTORS.decimals, fetchFn))); } catch (e) { /* optional */ }
  try { out.totalSupply = decodeUint(await ethCall(rpcUrl, address, SELECTORS.totalSupply, fetchFn)); } catch (e) { /* optional */ }
  return out;
}

// Liquidity check: pair existence, token match, reserves, and (when a lock
// address is given) the LP-token balance held by the lock contract. A lock
// balance proves LP tokens sit in that contract now; it does not prove an
// unlock date, so the unlock schedule stays creator-reported.
async function checkLiquidity(rpcUrl, input, fetchFn) {
  const pairAddress = String((input && input.pairAddress) || "").trim();
  if (!pairAddress) return { status: "not-provided", level: LEVELS.DECLARED };
  if (!validateEvmAddress(pairAddress)) return { status: "invalid-address", level: LEVELS.DECLARED };
  const out = {
    status: "checked", level: LEVELS.DECLARED, pairHasCode: false,
    token0: "", token1: "", matchesToken: false, reserves: null, hasReserves: false,
    lockAddress: "", lockBalance: null, lpTotalSupply: null, lockedSharePct: null,
  };
  out.pairHasCode = await hasCodeAt(rpcUrl, pairAddress, fetchFn);
  if (!out.pairHasCode) return out;
  try { out.token0 = decodeAddress(await ethCall(rpcUrl, pairAddress, SELECTORS.token0, fetchFn)); } catch (e) { /* optional */ }
  try { out.token1 = decodeAddress(await ethCall(rpcUrl, pairAddress, SELECTORS.token1, fetchFn)); } catch (e) { /* optional */ }
  out.matchesToken = sameAddress(out.token0, input.contractAddress) || sameAddress(out.token1, input.contractAddress);
  try {
    out.reserves = decodeReserves(await ethCall(rpcUrl, pairAddress, SELECTORS.getReserves, fetchFn));
    out.hasReserves = Boolean(out.reserves && BigInt(out.reserves.reserve0) > 0n && BigInt(out.reserves.reserve1) > 0n);
  } catch (e) { /* optional */ }
  const lockAddress = String((input && input.lockAddress) || "").trim();
  if (validateEvmAddress(lockAddress)) {
    out.lockAddress = lockAddress;
    try {
      out.lockBalance = decodeUint(await ethCall(rpcUrl, pairAddress, SELECTORS.balanceOf + encodeAddressParam(lockAddress), fetchFn));
    } catch (e) { /* optional */ }
    try { out.lpTotalSupply = decodeUint(await ethCall(rpcUrl, pairAddress, SELECTORS.totalSupply, fetchFn)); } catch (e) { /* optional */ }
    if (out.lockBalance != null && out.lpTotalSupply && BigInt(out.lpTotalSupply) > 0n) {
      out.lockedSharePct = Number((BigInt(out.lockBalance) * 10000n) / BigInt(out.lpTotalSupply)) / 100;
    }
  }
  const lockConfirmed = out.lockBalance != null && BigInt(out.lockBalance) > 0n;
  if (out.matchesToken && out.hasReserves && lockConfirmed) out.level = LEVELS.VERIFIED;
  else if (out.matchesToken || out.hasReserves) out.level = LEVELS.PARTIAL;
  return out;
}

// Vesting check: contract presence, token balance held by the vesting
// contract, and common schedule getters when the contract exposes them.
async function checkVesting(rpcUrl, input, fetchFn) {
  const vestingAddress = String((input && input.vestingAddress) || "").trim();
  if (!vestingAddress) return { status: "not-provided", level: LEVELS.DECLARED };
  if (!validateEvmAddress(vestingAddress)) return { status: "invalid-address", level: LEVELS.DECLARED };
  const out = {
    status: "checked", level: LEVELS.DECLARED, hasCode: false, tokenBalance: null,
    beneficiary: "", start: null, duration: null, released: null, scheduleReadable: false,
  };
  out.hasCode = await hasCodeAt(rpcUrl, vestingAddress, fetchFn);
  if (!out.hasCode) return out;
  if (validateEvmAddress(input.contractAddress)) {
    try {
      out.tokenBalance = decodeUint(await ethCall(rpcUrl, input.contractAddress, SELECTORS.balanceOf + encodeAddressParam(vestingAddress), fetchFn));
    } catch (e) { /* optional */ }
  }
  try { out.beneficiary = decodeAddress(await ethCall(rpcUrl, vestingAddress, SELECTORS.beneficiary, fetchFn)); } catch (e) { /* optional */ }
  try { out.start = decodeUint(await ethCall(rpcUrl, vestingAddress, SELECTORS.start, fetchFn)); } catch (e) { /* optional */ }
  try { out.duration = decodeUint(await ethCall(rpcUrl, vestingAddress, SELECTORS.duration, fetchFn)); } catch (e) { /* optional */ }
  try { out.released = decodeUint(await ethCall(rpcUrl, vestingAddress, SELECTORS.released, fetchFn)); } catch (e) { /* optional */ }
  out.scheduleReadable = validateEvmAddress(out.beneficiary) || (out.start != null && BigInt(out.start) > 0n);
  const holdsTokens = out.tokenBalance != null && BigInt(out.tokenBalance) > 0n;
  if (holdsTokens && out.scheduleReadable) out.level = LEVELS.VERIFIED;
  else if (holdsTokens) out.level = LEVELS.PARTIAL;
  return out;
}

// Audit link check: https only. Fetches the page and looks for the contract
// address. Browser CORS or network failures are reported as "could not be
// checked" and keep the audit at declared level; nothing is assumed.
async function checkAuditLink(auditUrl, contractAddress, fetchFn) {
  const url = String(auditUrl || "").trim();
  if (!url) return { status: "not-provided", level: LEVELS.DECLARED };
  if (!validateHttpsUrl(url)) return { status: "invalid-url", level: LEVELS.DECLARED };
  const doFetch = fetchFn || (typeof fetch !== "undefined" ? fetch : null);
  if (!doFetch) return { status: "unreachable", level: LEVELS.DECLARED, note: "fetch unavailable" };
  let res;
  try {
    res = await doFetch(url, { method: "GET" });
  } catch (e) {
    return { status: "unreachable", level: LEVELS.DECLARED, note: "link could not be checked (network or CORS)" };
  }
  const httpStatus = typeof res.status === "number" ? res.status : null;
  if (res.ok === false) return { status: "unreachable", level: LEVELS.DECLARED, httpStatus };
  let text = "";
  try { text = await res.text(); } catch (e) { /* body unreadable */ }
  const haystack = String(text || "").slice(0, 500000).toLowerCase();
  const needle = validateEvmAddress(contractAddress) ? String(contractAddress).trim().toLowerCase() : "";
  const addressFound = Boolean(needle && haystack.includes(needle));
  return {
    status: "checked",
    level: addressFound ? LEVELS.VERIFIED : LEVELS.PARTIAL,
    httpStatus,
    addressFound,
  };
}

async function runAllChecks(rpcUrl, input, fetchFn) {
  const checks = { contract: { status: "not-checked" }, liquidity: { status: "not-checked" }, vesting: { status: "not-checked" }, audit: { status: "not-checked" } };
  checks.contract = await checkContract(rpcUrl, input.contractAddress, fetchFn);
  checks.liquidity = await checkLiquidity(rpcUrl, input, fetchFn);
  checks.vesting = await checkVesting(rpcUrl, input, fetchFn);
  checks.audit = await checkAuditLink(input.auditUrl, input.contractAddress, fetchFn);
  return checks;
}

const PRESETS = {
  strong: {
    projectName: "Sample Strong Launch", ticker: "STRONG", chain: "Base",
    contractAddress: "0x0000000000000000000000000000000000000001",
    liquidityLockMonths: 24, teamAllocationPct: 5, vestingMonths: 24,
    multisig: true, auditStatus: "audited",
    docsUrl: "https://example.org/docs", socialUrl: "https://example.org/social",
    milestone: "Public dashboard in 30 days",
    pairAddress: "0x0000000000000000000000000000000000000002",
    lockAddress: "0x0000000000000000000000000000000000000003",
    vestingAddress: "0x0000000000000000000000000000000000000004",
    auditUrl: "https://example.org/audit",
  },
  risky: {
    projectName: "Sample Risky Launch", ticker: "RISK", chain: "Base",
    contractAddress: "", liquidityLockMonths: 0, teamAllocationPct: 35,
    vestingMonths: 0, multisig: false, auditStatus: "none",
    docsUrl: "", socialUrl: "", milestone: "",
    pairAddress: "", lockAddress: "", vestingAddress: "", auditUrl: "",
  },
};

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    SELECTORS, RPC_PRESETS, PRESETS, LEVELS,
    validateEvmAddress, validateHttpsUrl, escapeHtml,
    liquidityScore, teamScore, vestingScore, auditScore, gradeFor,
    computeScore, deriveVerification, buildProof,
    decodeUint, decodeString, encodeAddressParam, decodeAddress, decodeReserves, sameAddress,
    checkContract, checkLiquidity, checkVesting, checkAuditLink, runAllChecks,
  };
}

// Browser wiring
if (typeof document !== "undefined") {
  const $ = (id) => document.getElementById(id);
  let checks = null;

  function readInput() {
    return {
      projectName: $("projectName").value, ticker: $("ticker").value,
      chain: $("chain").value, contractAddress: $("contractAddress").value,
      liquidityLockMonths: $("liquidityLockMonths").value,
      teamAllocationPct: $("teamAllocationPct").value,
      vestingMonths: $("vestingMonths").value,
      multisig: $("multisig").checked, auditStatus: $("auditStatus").value,
      docsUrl: $("docsUrl").value, socialUrl: $("socialUrl").value,
      milestone: $("milestone").value,
      pairAddress: $("pairAddress").value, lockAddress: $("lockAddress").value,
      vestingAddress: $("vestingAddress").value, auditUrl: $("auditUrl").value,
    };
  }

  function setList(el, items) {
    el.textContent = "";
    items.forEach((text) => {
      const li = document.createElement("li");
      li.textContent = text;
      el.appendChild(li);
    });
  }

  function verificationLines(proof) {
    const v = proof.verification;
    const lines = [
      "Contract: " + v.contract,
      "Liquidity lock: " + v.liquidity,
      "Vesting: " + v.vesting,
      "Audit: " + v.audit,
    ];
    const c = proof.checks.contract;
    if (c && c.status === "checked") {
      lines.push(c.hasCode
        ? "Contract found on-chain" + (c.symbol ? ": " + c.symbol : "") + (c.name ? " (" + c.name + ")" : "")
        : "No contract code at this address on the selected RPC.");
    }
    const l = proof.checks.liquidity;
    if (l && l.status === "checked" && l.lockedSharePct != null) {
      lines.push("LP tokens held by lock contract: " + l.lockedSharePct + "% of LP supply.");
    }
    const a = proof.checks.audit;
    if (a && a.status === "unreachable") lines.push("Audit link could not be checked (network or CORS).");
    return lines;
  }

  function render() {
    const proof = buildProof(readInput(), checks);
    $("scoreValue").textContent = proof.trustScore;
    $("gradeValue").textContent = proof.grade;
    $("scoreBar").style.width = proof.trustScore + "%";
    $("stamp").textContent = proof.grade;
    $("cardName").textContent = proof.project || "Untitled launch";
    $("cardTicker").textContent = proof.ticker ? "$" + proof.ticker : "";
    $("cardChain").textContent = proof.chain || "";
    setList($("flags"), proof.flags.length ? proof.flags : ["No disclosure flags."]);
    setList($("verification"), verificationLines(proof));
    $("proofJson").textContent = JSON.stringify(proof, null, 2);
  }

  function fill(preset) {
    $("projectName").value = preset.projectName; $("ticker").value = preset.ticker;
    $("chain").value = preset.chain; $("contractAddress").value = preset.contractAddress;
    $("liquidityLockMonths").value = preset.liquidityLockMonths;
    $("teamAllocationPct").value = preset.teamAllocationPct;
    $("vestingMonths").value = preset.vestingMonths;
    $("multisig").checked = preset.multisig; $("auditStatus").value = preset.auditStatus;
    $("docsUrl").value = preset.docsUrl; $("socialUrl").value = preset.socialUrl;
    $("milestone").value = preset.milestone;
    $("pairAddress").value = preset.pairAddress || ""; $("lockAddress").value = preset.lockAddress || "";
    $("vestingAddress").value = preset.vestingAddress || ""; $("auditUrl").value = preset.auditUrl || "";
    checks = null;
    $("onchainLine").textContent = "";
    render();
  }

  document.addEventListener("DOMContentLoaded", () => {
    document.querySelectorAll("input,select").forEach((el) => el.addEventListener("input", render));
    $("presetStrong").addEventListener("click", () => fill(PRESETS.strong));
    $("presetRisky").addEventListener("click", () => fill(PRESETS.risky));
    $("checkBtn").addEventListener("click", async () => {
      const customRpc = $("rpcUrl").value.trim();
      if (customRpc && !validateHttpsUrl(customRpc)) {
        $("onchainLine").textContent = "Custom RPC URL must be a valid https URL.";
        return;
      }
      const rpc = customRpc || RPC_PRESETS[$("rpcPreset").value];
      $("onchainLine").textContent = "Running read-only checks...";
      try {
        checks = await runAllChecks(rpc, readInput());
        $("onchainLine").textContent = "Checks finished. Verification levels updated.";
      } catch (e) {
        checks = null;
        $("onchainLine").textContent = "RPC check failed: " + String(e && e.message || e);
      }
      render();
    });
    $("copyBtn").addEventListener("click", async () => {
      await navigator.clipboard.writeText($("proofJson").textContent);
      $("copyBtn").textContent = "Copied";
      setTimeout(() => { $("copyBtn").textContent = "Copy proof JSON"; }, 1500);
    });
    fill(PRESETS.strong);
  });
}
