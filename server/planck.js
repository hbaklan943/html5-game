// Loads the exact same vendored planck build the browser uses, so client
// prediction and the server run identical physics code.
// The file is a UMD bundle; since this package is "type": "module", a plain
// require() would treat it as ESM, so evaluate it with a CommonJS wrapper.
import { readFileSync } from "node:fs";
import vm from "node:vm";

const file = new URL("../assets/planck.js", import.meta.url);
const source = readFileSync(file, "utf8");
const module = { exports: {} };
vm.runInThisContext(`(function (module, exports) {${source}\n})`, {
  filename: file.pathname,
})(module, module.exports);

export const planck = module.exports;
