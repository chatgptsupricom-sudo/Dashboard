// Chequeo de lo que pasa con el equipo cuando RMA termina (ticket #21 del panel):
// reparado / no procesado quedan "listos para salir" con el reloj del taller
// detenido y sin alertas; con nota de crédito el equipo se queda en el almacén:
// sin plazo y sin despacho (lib/rma/plazos.ts, lib/rma/salida.ts).
//   node scripts/check-rma-salida.cjs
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

const z = cargar("lib/rma/plazos.ts");
const s = cargar("lib/rma/salida.ts");

// ---------------------------------------------------------------------------
// Qué sale y qué se queda
// ---------------------------------------------------------------------------
assert.strictEqual(s.salePorDespacho("reparado"), true);
assert.strictEqual(s.salePorDespacho("no_procesado"), true);
assert.strictEqual(s.salePorDespacho("nota_credito"), false);
assert.strictEqual(s.salePorDespacho("en_reparacion"), false);
assert.strictEqual(s.salePorDespacho(null), false);
assert.strictEqual(s.seQuedaEnAlmacen("nota_credito"), true);
assert.strictEqual(s.seQuedaEnAlmacen("reparado"), false);
assert.strictEqual(s.SQL_ESTADOS_POR_SALIR, `(${s.ESTADOS_POR_SALIR.map((e) => `'${e}'`).join(",")})`);

// ---------------------------------------------------------------------------
// Plazos
// ---------------------------------------------------------------------------
const L = (dia, hora = 9) => new Date(Date.UTC(2026, 11, dia, hora + 4)); // dic-2026, hora de Caracas
// Llegó el lunes 7.
const base = { origen: "portal", created_at: L(7), ingreso_at: L(7) };

// Sin resolver, el viernes 18 es el día 10: vencido.
const enTaller = z.calcularPlazo({ ...base, status: "en_reparacion" }, L(18, 10));
assert.strictEqual(enTaller.taller.dia, 10);
assert.strictEqual(enTaller.nivel, "vencido");

// Reparado el miércoles 9 (día 3): listo, sin alertas, el reloj quedó en el día 3.
const reparado = z.calcularPlazo({ ...base, status: "reparado", estado_desde: L(9, 15) }, L(18, 10));
assert.strictEqual(reparado.etapa, "listo");
assert.strictEqual(reparado.nivel, "ok");
assert.strictEqual(reparado.taller, undefined);
assert.strictEqual(reparado.diagnostico, undefined);
assert.strictEqual(reparado.listo.dia, 3);
assert.strictEqual(reparado.listo.aTiempo, true);
assert.strictEqual(reparado.listo.resuelto, L(9, 15).toISOString());

// No procede resuelto tarde (jueves 17, día 9): igual sin alertas, pero queda que fue tarde.
const tarde = z.calcularPlazo({ ...base, status: "no_procesado", estado_desde: L(17, 11) }, L(18, 10));
assert.strictEqual(tarde.nivel, "ok");
assert.strictEqual(tarde.listo.dia, 9);
assert.strictEqual(tarde.listo.aTiempo, false);

// Sin historial del cambio de estado: no se sabe cuándo, pero tampoco alerta.
const sinFecha = z.calcularPlazo({ ...base, status: "reparado" }, L(18, 10));
assert.strictEqual(sinFecha.nivel, "ok");
assert.strictEqual(sinFecha.listo.resuelto, null);

// Con la espera del presupuesto, el día de resolución descuenta la pausa.
const conPausa = z.calcularPlazo(
  { ...base, status: "reparado", estado_desde: L(14, 9), espera_desde: L(8), espera_hasta: L(10) },
  L(18, 10),
);
assert.strictEqual(conPausa.listo.dia, 4);
assert.strictEqual(conPausa.listo.pausaHoras, 48);

// Nota de crédito: sin plazo (el equipo se queda en el almacén).
assert.strictEqual(z.calcularPlazo({ ...base, status: "nota_credito", estado_desde: L(9) }, L(18, 10)), null);
assert.strictEqual(z.etapaDe({ ...base, status: "nota_credito" }), null);

// Ya salió: sin plazo.
assert.strictEqual(z.calcularPlazo({ ...base, status: "reparado", despachado_at: L(10) }, L(18, 10)), null);

console.log("check-rma-salida: ok");
