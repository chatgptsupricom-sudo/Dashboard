// Chequeo del stock mínimo y «alcanza para» del Material POP:
//   node scripts/check-material-pop-minimo.cjs
// Transpila lib/adminleads/material-pop/minimo.ts con TypeScript (no usa la base).
const fs = require("fs");
const path = require("path");
const ts = require("typescript");
const assert = require("assert");

const fuente = fs.readFileSync(path.join(__dirname, "..", "lib/adminleads/material-pop/minimo.ts"), "utf8");
const js = ts.transpileModule(fuente, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
const m = { exports: {} };
new Function("require", "module", "exports", js)(require, m, m.exports);
const { nivelMinimo } = m.exports;

// Sin salidas: mínimo = piso de 5, sin "alcanza para".
let n = nivelMinimo({ stockTotal: 20, stockLibre: 20, salidas12Semanas: 0, minimoGuardado: null });
assert.deepStrictEqual(n, { consumoSemanal: 0, minimo: 5, alcanzaSemanas: null, alerta: false });

// 120 salidas en 12 semanas = 10/semana: mínimo 40; 60 libres alcanzan 6 semanas, sin alerta.
n = nivelMinimo({ stockTotal: 60, stockLibre: 60, salidas12Semanas: 120, minimoGuardado: null });
assert.strictEqual(n.minimo, 40);
assert.strictEqual(n.alcanzaSemanas, 6);
assert.strictEqual(n.alerta, false);

// Mismo consumo con 45 libres: alcanza 4,5 semanas y está sobre el mínimo, sin alerta;
// con 40 libres alcanza 4 semanas: alerta.
assert.strictEqual(nivelMinimo({ stockTotal: 45, stockLibre: 45, salidas12Semanas: 120, minimoGuardado: null }).alerta, false);
assert.strictEqual(nivelMinimo({ stockTotal: 40, stockLibre: 40, salidas12Semanas: 120, minimoGuardado: null }).alerta, true);

// Lo reservado cuenta: 100 en existencia pero 98 apartados queda bajo el piso.
assert.strictEqual(nivelMinimo({ stockTotal: 100, stockLibre: 2, salidas12Semanas: 0, minimoGuardado: null }).alerta, true);

// Mínimo guardado manda (también 0).
assert.strictEqual(nivelMinimo({ stockTotal: 3, stockLibre: 3, salidas12Semanas: 0, minimoGuardado: 0 }).alerta, false);
assert.strictEqual(nivelMinimo({ stockTotal: 30, stockLibre: 30, salidas12Semanas: 0, minimoGuardado: 50 }).alerta, true);

// Agotado siempre es alerta.
assert.strictEqual(nivelMinimo({ stockTotal: 0, stockLibre: 0, salidas12Semanas: 0, minimoGuardado: 0 }).alerta, true);

console.log("check-material-pop-minimo: ok");
