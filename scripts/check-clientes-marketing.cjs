// Chequeo de las reglas de Clientes de Marketing (segmentos y acciones):
//   node scripts/check-clientes-marketing.cjs
// Transpila lib/marketing/clientesTipos.ts con TypeScript (no usa la base).
const fs = require("fs");
const path = require("path");
const ts = require("typescript");
const assert = require("assert");

const fuente = fs.readFileSync(path.join(__dirname, "..", "lib/marketing/clientesTipos.ts"), "utf8");
const js = ts.transpileModule(fuente, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
const m = { exports: {} };
new Function("require", "module", "exports", js)(require, m, m.exports);
const { segmento, variacion, ultimos12Meses, accionesDe, aQuienAtacar, limpiarRedes, tieneRedes, paisValido } = m.exports;

const hoy = "2026-12-01";
const base = { venta12: 4000, primeraCompra: "2025-06-01", diasSinComprar: 10, frecuencia: 15 };
const seg = (venta90, extra = {}) => segmento({ ...base, venta90, ...extra }, hoy);

// Trimestre promedio = 1000.
assert.strictEqual(variacion(1150, 4000).toFixed(2), "0.15");
assert.strictEqual(variacion(100, 0), null);
assert.strictEqual(seg(1150), "creciendo");
assert.strictEqual(seg(1149), "estable");
assert.strictEqual(seg(850), "estable");
assert.strictEqual(seg(849), "impulso");
assert.strictEqual(seg(600), "impulso");
assert.strictEqual(seg(599), "riesgo");
assert.strictEqual(seg(0), "riesgo");
// Sin comprar más del doble de su frecuencia (con piso de 30 días).
assert.strictEqual(seg(1200, { diasSinComprar: 31, frecuencia: 15 }), "riesgo");
assert.strictEqual(seg(1200, { diasSinComprar: 25, frecuencia: 10 }), "creciendo");
assert.strictEqual(seg(1200, { diasSinComprar: 90, frecuencia: null }), "creciendo");
// Nuevo: primera compra hace menos de 6 meses, gana a todo.
assert.strictEqual(seg(0, { primeraCompra: "2026-07-01" }), "nuevo");
assert.strictEqual(seg(1000, { primeraCompra: "2026-05-01" }), "estable");
assert.strictEqual(seg(0, { venta12: 0 }), "estable");

const meses = ultimos12Meses(hoy);
assert.strictEqual(meses.length, 12);
assert.strictEqual(meses[0], "2026-01");
assert.strictEqual(meses[11], "2026-12");
assert.deepStrictEqual(ultimos12Meses("2026-03-15").slice(0, 2), ["2025-04", "2025-05"]);

const acc = accionesDe({
  segmento: "riesgo",
  pop: [{ marca: "ASTA", puntaje: 60, materialId: 3 }, { marca: "CANON", puntaje: 80, materialId: null }],
  conRedes: false,
  vencido: 10,
});
assert.deepStrictEqual(acc.map((a) => a.tipo), ["pop", "pop", "riesgo", "cobranza", "redes"]);
assert.strictEqual(acc[0].marca, "CANON");
assert.deepStrictEqual(accionesDe({ segmento: "estable", pop: [], conRedes: true, vencido: 0 }), []);
assert.deepStrictEqual(accionesDe({ segmento: "impulso", pop: [], conRedes: true, vencido: 0 }).map((a) => a.tipo), ["impulso"]);

const top = aQuienAtacar([
  { venta12: 10, acciones: [{ tipo: "redes", texto: "" }] },
  { venta12: 50, acciones: [{ tipo: "impulso", texto: "" }] },
  { venta12: 90, acciones: [{ tipo: "pop", texto: "" }, { tipo: "cobranza", texto: "" }] },
], 5);
assert.deepStrictEqual(top.map((t) => t.fila.venta12), [90, 50]);

assert.deepStrictEqual(limpiarRedes({ instagram: "https://www.instagram.com/tienda.x/?hl=es", tiktok: "@abc", web: " w.com " }), {
  instagram: "tienda.x", facebook: "", tiktok: "abc", web: "w.com",
});
assert.strictEqual(limpiarRedes({ instagram: "@" + "a".repeat(300) }).instagram.length, 99);
assert.strictEqual(tieneRedes(limpiarRedes({})), false);
assert.strictEqual(tieneRedes(limpiarRedes({ web: "x" })), true);
assert.strictEqual(paisValido("pa"), "PA");
assert.strictEqual(paisValido("xx"), "VE");

console.log("check-clientes-marketing: ok");
