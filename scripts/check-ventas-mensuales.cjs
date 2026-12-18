// Chequeo del movimiento de ventas por mes de Sugeridos (ticket #22 del panel,
// lib/compras/ventasMensuales.ts):
//   node scripts/check-ventas-mensuales.cjs
const fs = require("fs");
const path = require("path");
const ts = require("typescript");
const assert = require("assert");

function cargar(rel) {
  const js = ts.transpileModule(fs.readFileSync(path.join(__dirname, "..", rel), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const m = { exports: {} };
  new Function("require", "module", "exports", js)(require, m, m.exports);
  return m.exports;
}

const v = cargar("lib/compras/ventasMensuales.ts");

// Meses
assert.strictEqual(v.moverMes("2026-12", 1), "2027-01");
assert.strictEqual(v.moverMes("2026-01", -1), "2025-12");
assert.strictEqual(v.moverMes("2026-03", -14), "2025-01");
assert.strictEqual(v.finDeMes("2026-02"), "2026-02-28");
assert.strictEqual(v.finDeMes("2028-02"), "2028-02-29");
assert.strictEqual(v.finDeMes("2026-12"), "2026-12-31");

const meses = v.ultimosMeses("2026-12-18");
assert.strictEqual(meses.length, 12);
assert.strictEqual(meses[0], "2026-01");
assert.strictEqual(meses[11], "2026-12");
assert.deepStrictEqual(v.ultimosMeses("2026-03-05", 4), ["2025-12", "2026-01", "2026-02", "2026-03"]);

const rangos = v.rangosDeMeses(["2026-11", "2026-12"], "2026-12-18");
assert.deepStrictEqual(rangos[0], { mes: "2026-11", desde: "2026-11-01", hasta: "2026-11-30" });
// El mes en curso llega hasta hoy.
assert.deepStrictEqual(rangos[1], { mes: "2026-12", desde: "2026-12-01", hasta: "2026-12-18" });

assert.strictEqual(v.etiquetaMes("2026-12"), "dic 26");
assert.strictEqual(v.etiquetaMes("2027-01"), "ene 27");

// Resumen: 11 meses cerrados + el en curso (que no entra en promedios ni tendencia).
const ventas = [0, 0, 10, 10, 10, 10, 20, 20, 20, 30, 30, 30, 5];
const r = v.resumirVentasMes(ventas.slice(1));
assert.strictEqual(r.total, 195);
assert.deepStrictEqual(r.acumulado, [0, 10, 20, 30, 40, 60, 80, 100, 130, 160, 190, 195]);
// Cerrados: [0,10,10,10,10,20,20,20,30,30,30] -> promedio 190/11
assert.strictEqual(r.promedioMensual, Math.round((190 / 11) * 10) / 10);
assert.strictEqual(r.promedio3, 30);
assert.strictEqual(r.promedio3Anterior, 20);
assert.strictEqual(r.tendencia, 50);
assert.strictEqual(r.mesesConVenta, 10);
assert.strictEqual(r.mejorMes, 8); // el primero de los meses con 30

// Sin ventas antes: no hay tendencia.
const nuevo = v.resumirVentasMes([0, 0, 0, 0, 0, 0, 0, 0, 4, 6, 8, 2]);
assert.strictEqual(nuevo.tendencia, null);
assert.strictEqual(nuevo.promedio3, 6);

// Bajando, con una nota de crédito que deja un mes en negativo.
const baja = v.resumirVentasMes([0, 0, 0, 0, 0, 40, 40, 40, 10, -2, 10, 0]);
assert.strictEqual(baja.tendencia, -85);
assert.strictEqual(baja.mesesConVenta, 5);
assert.strictEqual(baja.total, 138);

// Sin nada.
const vacio = v.resumirVentasMes([]);
assert.strictEqual(vacio.total, 0);
assert.strictEqual(vacio.mejorMes, null);
assert.strictEqual(vacio.tendencia, null);

console.log("check-ventas-mensuales: ok");
