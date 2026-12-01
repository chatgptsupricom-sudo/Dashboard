// Chequeo de los cálculos de KPI de contenido:
//   node scripts/check-kpi-contenido.cjs
// Transpila lib/marketing/kpiContenidoTipos.ts con TypeScript (no usa la base ni Instagram).
const fs = require("fs");
const path = require("path");
const ts = require("typescript");
const assert = require("assert");

const fuente = fs.readFileSync(path.join(__dirname, "..", "lib/marketing/kpiContenidoTipos.ts"), "utf8");
const js = ts.transpileModule(fuente, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
const m = { exports: {} };
new Function("require", "module", "exports", js)(require, m, m.exports);
const { formatoDe, tasaInteraccion, tasaPeriodo, variacion, periodoAnterior, diasPeriodo, mejorHora, repartoFormatos, mejoresPublicaciones } = m.exports;

assert.strictEqual(formatoDe("REELS", "VIDEO"), "REELS");
assert.strictEqual(formatoDe("STORY", "IMAGE"), "STORY");
assert.strictEqual(formatoDe("FEED", "CAROUSEL_ALBUM"), "FEED");
assert.strictEqual(formatoDe(null, "IMAGE"), "FEED");
assert.strictEqual(formatoDe(null, "CAROUSEL_ALBUM"), "FEED");
assert.strictEqual(formatoDe(null, "VIDEO"), "OTRO");

const pub = (id, formato, reach, likes, comments, saved, shares, ts = "2026-11-20T10:00:00+0000") => ({
  id, formato, timestamp: ts, permalink: null, portada: null, reach, views: null, likes, comments, saved, shares, avg_watch_time: null,
});
const a = pub("a", "FEED", 1000, 40, 5, 3, 2); // 50 / 1000 = 5 %
const b = pub("b", "REELS", 3000, 60, 0, 20, 10); // 90 / 3000 = 3 %
const c = pub("c", "STORY", 500, null, null, null, 5); // 5 / 500 = 1 %
const sin = pub("d", "FEED", null, 10, 1, null, null); // sin insights
assert.strictEqual(tasaInteraccion(a), 5);
assert.strictEqual(tasaInteraccion(c), 1);
assert.strictEqual(tasaInteraccion(sin), null);
assert.strictEqual(tasaInteraccion(pub("z", "FEED", 0, 5, 0, 0, 0)), null);

// Ponderado por alcance: (50 + 90 + 5) ÷ 4500 × 100, no el promedio simple de 5, 3 y 1.
assert.ok(Math.abs(tasaPeriodo([a, b, c, sin]) - (145 / 4500) * 100) < 1e-9);
assert.strictEqual(tasaPeriodo([sin]), null);
assert.strictEqual(tasaPeriodo([]), null);

assert.strictEqual(variacion(120, 100), 20);
assert.strictEqual(variacion(80, 100), -20);
assert.strictEqual(variacion(5, 0), null);
assert.strictEqual(variacion(null, 10), null);

assert.deepStrictEqual(periodoAnterior("2026-11-02", "2026-12-01"), { desde: "2026-10-03", hasta: "2026-11-01" });
assert.deepStrictEqual(periodoAnterior("2026-12-01", "2026-12-01"), { desde: "2026-11-30", hasta: "2026-11-30" });
assert.strictEqual(diasPeriodo("2026-11-02", "2026-12-01"), 30);

const horas = Array.from({ length: 24 }, (_, hora) => ({ hora, seguidores: hora === 20 ? 150 : hora === 0 ? 20 : 0 }));
assert.strictEqual(mejorHora(horas), 20);
assert.strictEqual(mejorHora(horas.map((h) => ({ ...h, seguidores: 0 }))), null);

const reparto = repartoFormatos([a, b, c, sin]);
assert.deepStrictEqual(reparto.map((f) => [f.formato, f.cantidad, f.alcance]), [["REELS", 1, 3000], ["FEED", 2, 1000], ["STORY", 1, 500]]);
assert.strictEqual(reparto[1].tasa, 5);

assert.deepStrictEqual(mejoresPublicaciones([c, sin, b, a], 3).map((p) => p.id), ["a", "b", "c"]);
assert.strictEqual(mejoresPublicaciones([sin]).at(0).tasa, null);

console.log("check-kpi-contenido: ok");
