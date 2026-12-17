// Chequeo de las reglas del Banco de Flyers en los dos países:
//   node scripts/check-banco-flyers.cjs
// Transpila lib/banco-imagenes/tiposFlyer.ts con TypeScript (no usa la base).
const fs = require("fs");
const path = require("path");
const ts = require("typescript");
const assert = require("assert");

const fuente = fs.readFileSync(path.join(__dirname, "..", "lib/banco-imagenes/tiposFlyer.ts"), "utf8");
const js = ts.transpileModule(fuente, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
const m = { exports: {} };
new Function("require", "module", "exports", js)(require, m, m.exports);
const { paisDeCids, errorPromo, promoVencida, visibleEnPais, pesoFlyer } = m.exports;

assert.strictEqual(paisDeCids(7), "PA");
assert.strictEqual(paisDeCids(9), "VE");
assert.strictEqual(paisDeCids("10"), "VE");
assert.strictEqual(paisDeCids(null), "VE");

const ok = { precio: "$99", desde: "2026-12-01", hasta: "2026-12-31", condiciones: "" };
assert.strictEqual(errorPromo(ok), null);
assert.strictEqual(errorPromo({ ...ok, desde: null }), null);
assert.ok(errorPromo({ ...ok, precio: " " }));
assert.ok(errorPromo({ ...ok, hasta: null }));
assert.ok(errorPromo({ ...ok, desde: "2027-01-01" }));
assert.ok(errorPromo(null));

assert.strictEqual(promoVencida("2026-11-30", "2026-12-01"), true);
assert.strictEqual(promoVencida("2026-12-01", "2026-12-01"), false);
assert.strictEqual(promoVencida(null, "2026-12-01"), false);

assert.strictEqual(visibleEnPais("AMBOS", "PA"), true);
assert.strictEqual(visibleEnPais("VE", "PA"), false);
assert.strictEqual(visibleEnPais("PA", "PA"), true);
assert.strictEqual(visibleEnPais(null, "VE"), true);

// Orden de Diseño: existencia primero, pero el precio influye.
assert.ok(pesoFlyer(2, 800) > pesoFlyer(100, 1), "2 unidades caras van antes que 100 de casi nada");
assert.ok(pesoFlyer(100, 20) > pesoFlyer(2, 20), "a igual precio, más existencia va antes");
assert.ok(pesoFlyer(50, 10) > pesoFlyer(5, 60), "la existencia pesa más que el precio");
assert.strictEqual(pesoFlyer(0, 0), 1);

console.log("check-banco-flyers: ok");
