// Chequeo de los cálculos de Competencia en redes:
//   node scripts/check-competencia.cjs
// Transpila lib/marketing/competenciaTipos.ts con TypeScript (no usa la base ni Instagram).
const fs = require("fs");
const path = require("path");
const ts = require("typescript");
const assert = require("assert");

const fuente = fs.readFileSync(path.join(__dirname, "..", "lib/marketing/competenciaTipos.ts"), "utf8");
const js = ts.transpileModule(fuente, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
const m = { exports: {} };
new Function("require", "module", "exports", js)(require, m, m.exports);
const { normalizarUsuario, metricasCuenta, puesto, inicioPeriodo } = m.exports;

assert.strictEqual(normalizarUsuario("@Supricom_Venezuela"), "supricom_venezuela");
assert.strictEqual(normalizarUsuario("https://www.instagram.com/supricom.ve/?hl=es"), "supricom.ve");
assert.strictEqual(normalizarUsuario("no vale}"), null);
assert.strictEqual(normalizarUsuario(""), null);

assert.strictEqual(inicioPeriodo("2026-12-01", 30), "2026-11-02");
assert.strictEqual(inicioPeriodo("2026-12-01", 1), "2026-12-01");

const pub = (id, dia, likes, coms) => ({ id, timestamp: `${dia}T15:00:00+0000`, media_type: "IMAGE", like_count: likes, comments_count: coms, permalink: "", caption: "" });
const fotos = [
  { fecha: "2026-11-20", seguidores: 1000, publicaciones: 50, foto: null, media: [pub("a", "2026-11-19", 10, 2), pub("viejo", "2026-09-01", 999, 0)] },
  { fecha: "2026-12-01", seguidores: 1100, publicaciones: 53, foto: null, media: [pub("a", "2026-11-19", 20, 2), pub("b", "2026-11-28", null, 4), pub("c", "2026-11-30", 50, 10)] },
  { fecha: "2026-10-01", seguidores: 500, publicaciones: 40, foto: null, media: [] }, // fuera del período
];
const r = metricasCuenta(fotos, "2026-11-02", "2026-12-01", 28);
assert.strictEqual(r.seguidores, 1100);
assert.strictEqual(r.ganados, 100);
assert.strictEqual(r.publicacionesPeriodo, 3); // a (con los números nuevos), b, c; «viejo» queda fuera
assert.strictEqual(r.porSemana, 3 / 4);
assert.strictEqual(r.interaccion, (22 + 4 + 60) / 3); // b oculta los me gusta: cuenta sus comentarios
assert.deepStrictEqual(r.top.map((p) => p.id), ["c", "a", "b"]);

// Una sola foto: sin crecimiento. Todo oculto y sin comentarios: «—».
const una = metricasCuenta([{ fecha: "2026-12-01", seguidores: 5, publicaciones: 1, foto: null, media: [pub("x", "2026-12-01", null, 0)] }], "2026-11-02", "2026-12-01", 30);
assert.strictEqual(una.ganados, null);
assert.strictEqual(una.interaccion, null);
assert.strictEqual(metricasCuenta([], "2026-11-02", "2026-12-01", 30).seguidores, null);

assert.deepStrictEqual(puesto([10, 30, null, 20], 3), { puesto: 2, de: 3 });
assert.deepStrictEqual(puesto([10, 10, 5], 1), { puesto: 1, de: 3 });
assert.strictEqual(puesto([10, null], 1), null);

console.log("check-competencia: ok");
