// Chequeo de los Sugeridos y el Efecto del POP de Material POP:
//   node scripts/check-material-pop-sugeridos.cjs
// Transpila lib/adminleads/material-pop/sugeridosTipos.ts con TypeScript (no usa la base).
const fs = require("fs");
const path = require("path");
const ts = require("typescript");
const assert = require("assert");

const fuente = fs.readFileSync(path.join(__dirname, "..", "lib/adminleads/material-pop/sugeridosTipos.ts"), "utf8");
const js = ts.transpileModule(fuente, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
const m = { exports: {} };
new Function("require", "module", "exports", js)(require, m, m.exports);
const { ratioTendencia, tendenciaDe, percentiles, puntaje, motivo, porQue, variacion, resumenEfecto } = m.exports;

// Tendencia: 90 días contra el promedio trimestral de 12 meses.
assert.strictEqual(ratioTendencia(100, 400, 360), 1);
// Con solo 240 días de datos el promedio de 90 días es 150, no 100.
assert.strictEqual(Math.round(ratioTendencia(100, 400, 240) * 1000), 667);
assert.strictEqual(ratioTendencia(50, 0), null);
assert.strictEqual(tendenciaDe(1.2), "creciendo");
assert.strictEqual(tendenciaDe(1), "estable");
assert.strictEqual(tendenciaDe(0.5), "bajando");
assert.strictEqual(tendenciaDe(null), "sin_historia");

// Percentil: parte de los clientes con monto igual o menor; 0 si no compró.
const p = percentiles([10, 20, 30, 40, 0]);
assert.strictEqual(p(40), 1);
assert.strictEqual(p(20), 0.5);
assert.strictEqual(p(0), 0);

// Máximo: top, nunca recibió, creciendo, 12+ facturas = 100.
const top = { percentil90: 1, percentil12: 1, diasSinPop: null, ratio: 2, facturas90: 15 };
assert.strictEqual(puntaje(top), 100);
assert.strictEqual(motivo(top), "compra_fuerte");

// Bajando pero fuerte en el año: 12 de tendencia y motivo reactivar.
const baja = { percentil90: 0.5, percentil12: 0.9, diasSinPop: 90, ratio: 0.5, facturas90: 6 };
assert.strictEqual(puntaje(baja), Math.round(20 + 12.5 + 12 + 7.5));
assert.strictEqual(motivo(baja), "reactivar");

// Creciendo +25 % o más.
assert.strictEqual(motivo({ percentil90: 0.6, percentil12: 0.5, diasSinPop: 10, ratio: 1.3, facturas90: 2 }), "creciendo");
// Mucho tiempo sin POP.
assert.strictEqual(motivo({ percentil90: 0.6, percentil12: 0.5, diasSinPop: 150, ratio: 1, facturas90: 2 }), "tiempo");
assert.ok(porQue("tiempo", "ASTA", { percentil90: 0.6, percentil12: 0.5, diasSinPop: 150, ratio: 1, facturas90: 2 }).includes("150 días"));

// Efecto del POP.
assert.strictEqual(variacion(0, 50), null);
assert.strictEqual(variacion(100, 150), 0.5);
const r = resumenEfecto([
  { material: "Exhibidor", antes: 100, despues: 200 },
  { material: "Exhibidor", antes: 100, despues: 100 },
  { material: "Exhibidor", antes: 100, despues: 150 },
  { material: "Afiche", antes: 100, despues: 300 },
  { material: "Afiche", antes: 0, despues: 50 },
]);
assert.strictEqual(r.medidas, 5);
assert.strictEqual(r.compraronMas, 4);
assert.strictEqual(r.mejorMaterial.material, "Exhibidor"); // Afiche tiene 1 entrega con base: no llega al mínimo de 3
assert.strictEqual(Math.round(r.mejorMaterial.variacion * 100), 50);

console.log("check-material-pop-sugeridos: ok");
