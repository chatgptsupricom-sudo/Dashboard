// Chequeo del plan de visitas obligatorio (plazo, meta con feriados):
//   node scripts/check-plan-visitas.cjs
// Transpila lib/visitas/planObligatorio.ts con TypeScript (no usa la base).
const fs = require("fs");
const path = require("path");
const ts = require("typescript");
const assert = require("assert");

const fuente = fs.readFileSync(path.join(__dirname, "..", "lib/visitas/planObligatorio.ts"), "utf8");
const js = ts.transpileModule(fuente, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
const m = { exports: {} };
new Function("require", "module", "exports", js)(require, m, m.exports);
const { ahoraEnSede, lunesDeFecha, metaSemana, estadoSemana } = m.exports;

const sin = new Set();
// Lunes de la semana
assert.strictEqual(lunesDeFecha("2026-12-24"), "2026-12-21");
assert.strictEqual(lunesDeFecha("2026-12-21"), "2026-12-21");
assert.strictEqual(lunesDeFecha("2026-12-27"), "2026-12-21");

// Meta proporcional: 7 × hábiles ÷ 5
assert.strictEqual(metaSemana("2027-01-04", sin), 7);
assert.strictEqual(metaSemana("2026-12-21", new Set(["2026-12-24", "2026-12-25"])), 4);
assert.strictEqual(metaSemana("2027-01-04", new Set(["2027-01-04"])), 6);

// Plazo: lunes 10:00; con el lunes feriado, el martes
let e = estadoSemana("2027-01-04", sin, "2027-01-04 09:59");
assert.deepStrictEqual([e.obligatoria, e.plazo, e.vencido, e.meta], [true, "2027-01-04", false, 7]);
assert.strictEqual(estadoSemana("2027-01-04", sin, "2027-01-04 10:00").vencido, true);
e = estadoSemana("2027-01-04", new Set(["2027-01-04"]), "2027-01-04 12:00");
assert.deepStrictEqual([e.plazo, e.vencido], ["2027-01-05", false]);

// Antes de la primera semana obligatoria y semana sin días hábiles: no exige plan
assert.strictEqual(estadoSemana("2026-12-14", sin, "2026-12-18 12:00").obligatoria, false);
const todos = new Set(["2027-01-04", "2027-01-05", "2027-01-06", "2027-01-07", "2027-01-08"]);
e = estadoSemana("2027-01-04", todos, "2027-01-08 12:00");
assert.deepStrictEqual([e.obligatoria, e.plazo, e.vencido, e.meta], [false, null, false, 0]);

// Hora de cada sede: Panamá va una hora detrás de Caracas
const t = new Date("2027-01-04T14:30:00Z");
assert.strictEqual(ahoraEnSede(9, t), "2027-01-04 10:30");
assert.strictEqual(ahoraEnSede(7, t), "2027-01-04 09:30");

console.log("check-plan-visitas: OK");
