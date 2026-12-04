// Smoke test for web/app.js: initializes the UI against a stubbed DOM to catch
// runtime errors without a browser.
const fs = require("fs");
const vm = require("vm");
const path = require("path");
const web3 = require("@solana/web3.js");
const PF = require("../web/perpfund.js");

const elements = new Map();
function makeEl(id) {
  return {
    id,
    textContent: "",
    className: "",
    value: id === "fundId" ? "0" : "",
    scrollTop: 0,
    addEventListener() {},
    appendChild() {},
  };
}
const document = {
  getElementById(id) {
    if (!elements.has(id)) elements.set(id, makeEl(id));
    return elements.get(id);
  },
  createElement() {
    return { className: "", textContent: "", style: {} };
  },
};
const window = { solanaWeb3: web3, PerpFundClient: PF, solana: null };
const sandbox = { window, document, console, Buffer, Uint8Array, Date, BigInt, Math, JSON, String, Number };
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
try {
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "web", "app.js"), "utf8"), sandbox);
  console.log("PASS: app.js initialized against stub DOM");
  console.log("fundStatus:", elements.get("fundStatus").textContent);
  console.log("programId:", elements.get("programId").textContent);
  const logLines = elements.get("log") ? "ok" : "missing";
  console.log("log element:", logLines);
} catch (e) {
  console.error("FAIL:", e.message);
  process.exit(1);
}
