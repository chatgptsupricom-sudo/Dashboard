// Chequeo de "Tiempos de entrega" (pestaña de Por llegar de Inteligencia de Negocio):
//   node scripts/check-tiempos-entrega.cjs
// Transpila lib/inteligencia-negocio/tiemposEntregaTipos.ts con TypeScript (no usa Odoo ni la base).
const fs = require("fs");
const path = require("path");
const ts = require("typescript");
const assert = require("assert");

const fuente = fs.readFileSync(path.join(__dirname, "..", "lib/inteligencia-negocio/tiemposEntregaTipos.ts"), "utf8");
const js = ts.transpileModule(fuente, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
const m = { exports: {} };
new Function("require", "module", "exports", js)(require, m, m.exports);
const { armarEntrega, porProveedor, diasEntre, mediana, desdePeriodo, claveProveedor } = m.exports;

const HOY = "2026-12-21";

assert.strictEqual(diasEntre("2026-11-30", "2026-12-02"), 2);
assert.strictEqual(diasEntre("2026-12-02", "2026-12-02"), 0);

// Llegó: días y atraso (positivo = tarde)
const a = armarEntrega({ fuente: "odoo", sede: 7, documento: "P1", proveedor: "LOGITECH INC.", inicio: "2026-11-01", prevista: "2026-11-15", llegada: "2026-11-20 14:00:00" }, HOY);
assert.strictEqual(a.dias, 19);
assert.strictEqual(a.atraso, 5);
assert.strictEqual(a.enCaminoDias, null);

// Llegó antes de lo previsto: atraso negativo = a tiempo
const b = armarEntrega({ fuente: "odoo", sede: 7, documento: "P2", proveedor: "Logitech Inc", inicio: "2026-11-01", prevista: "2026-11-15", llegada: "2026-11-10" }, HOY);
assert.strictEqual(b.atraso, -5);

// En camino: sin días, cuenta cuánto lleva
const c = armarEntrega({ fuente: "odoo", sede: 7, documento: "P3", proveedor: "LOGITECH INC.", inicio: "2026-12-01", prevista: null, llegada: null }, HOY);
assert.strictEqual(c.dias, null);
assert.strictEqual(c.enCaminoDias, 20);

// Llegada antes del inicio (packing list cargado después de llegar) = 0 días
const d = armarEntrega({ fuente: "packing", sede: 9, documento: "PL-1", proveedor: "SUPRICOM LLC", inicio: "2026-11-10", llegada: "2026-11-08" }, HOY);
assert.strictEqual(d.dias, 0);

// Sin inicio válido no entra
assert.strictEqual(armarEntrega({ fuente: "odoo", sede: 7, documento: "X", proveedor: "Y", inicio: "" }, HOY), null);

assert.strictEqual(mediana([5, 1, 3]), 3);
assert.strictEqual(mediana([1, 2, 3, 4]), 2.5);
assert.strictEqual(mediana([]), null);

// El mismo proveedor escrito distinto se junta; Odoo y packing list van aparte
assert.strictEqual(claveProveedor("Logitech  Inc."), claveProveedor("LOGITECH INC"));
const pl = armarEntrega({ fuente: "packing", sede: 7, documento: "PL-2", proveedor: "LOGITECH INC.", inicio: "2026-11-01", prevista: "2026-11-05", llegada: "2026-11-04" }, HOY);
const res = porProveedor([a, b, c, pl]);
assert.strictEqual(res.length, 2);
const odoo = res.find((r) => r.fuente === "odoo");
assert.strictEqual(odoo.entregas, 2);
assert.strictEqual(odoo.enCamino, 1);
assert.strictEqual(odoo.mediana, 14); // (19 + 9) / 2
assert.strictEqual(odoo.promedio, 14);
assert.strictEqual(odoo.minimo, 9);
assert.strictEqual(odoo.maximo, 19);
assert.strictEqual(odoo.conPrevista, 2);
assert.strictEqual(odoo.aTiempo, 1);
assert.strictEqual(odoo.pctATiempo, 50);
assert.strictEqual(odoo.atrasoPromedio, 5);
assert.strictEqual(odoo.ultimaLlegada, "2026-11-20");
assert.strictEqual(odoo.proveedor, "LOGITECH INC.");
assert.strictEqual(res.find((r) => r.fuente === "packing").pctATiempo, 100);

// Proveedor sin entregas que hayan llegado: sin cifras
const soloCamino = porProveedor([c]);
assert.strictEqual(soloCamino[0].mediana, null);
assert.strictEqual(soloCamino[0].pctATiempo, null);

assert.strictEqual(desdePeriodo("12", HOY), "2025-12-21");
assert.strictEqual(desdePeriodo("todo", HOY), null);

console.log("check-tiempos-entrega: OK");
