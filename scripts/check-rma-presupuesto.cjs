// Chequeo del presupuesto previo de RMA (lib/rma/presupuesto/tipos.ts) y de la
// pausa del plazo del taller mientras se espera al cliente (lib/rma/plazos.ts):
//   node scripts/check-rma-presupuesto.cjs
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

const p = cargar("lib/rma/presupuesto/tipos.ts");
const z = cargar("lib/rma/plazos.ts");

// ---------------------------------------------------------------------------
// Líneas y totales
// ---------------------------------------------------------------------------
const ok = p.validarLineas(
  [
    { tipo: "diagnostico", concepto: "  Diagnóstico   laptop ", cantidad: 1, precio: "15" },
    { tipo: "repuesto", concepto: "Pantalla 15,6", cantidad: "2", precio: "1.234,50", item_id: 7 },
    { tipo: "mano_obra", concepto: "Cambio de pantalla", cantidad: 1, precio: "1,234.5", tabulador_id: "3" },
  ],
  [7, 8],
);
assert.ok(ok.lineas, ok.error);
assert.strictEqual(ok.lineas[0].concepto, "Diagnóstico laptop");
assert.strictEqual(ok.lineas[1].precio, 1234.5); // coma decimal
assert.strictEqual(ok.lineas[2].precio, 1234.5); // punto decimal con miles
assert.strictEqual(ok.lineas[2].tabulador_id, 3);
assert.strictEqual(ok.lineas[0].item_id, null);
assert.strictEqual(p.totalDe(ok.lineas), 15 + 2469 + 1234.5);
assert.strictEqual(p.montoSiRechaza(ok.lineas, true), 15);
assert.strictEqual(p.montoSiRechaza(ok.lineas, false), 0);
assert.strictEqual(p.subtotal({ cantidad: 3, precio: 0.1 }), 0.3);

assert.match(p.validarLineas([], []).error, /al menos una/);
assert.match(p.validarLineas([{ tipo: "x", concepto: "a b", precio: 1 }]).error, /tipo/);
assert.match(p.validarLineas([{ tipo: "otro", concepto: "a", precio: 1 }]).error, /concepto/);
assert.match(p.validarLineas([{ tipo: "otro", concepto: "abc", precio: -1 }]).error, /precio/);
assert.match(p.validarLineas([{ tipo: "otro", concepto: "abc", precio: 5, cantidad: 0 }]).error, /cantidad/);
assert.match(p.validarLineas([{ tipo: "otro", concepto: "abc", precio: 5, item_id: 99 }], [7]).error, /producto/);
assert.match(p.validarLineas([{ tipo: "otro", concepto: "abc", precio: 0 }]).error, /mayor que cero/);

// Tabulador
assert.deepStrictEqual(p.validarRenglon({ tipo: "repuesto", concepto: "Batería", precio: "45,9" }).renglon, {
  tipo: "repuesto",
  concepto: "Batería",
  detalle: null,
  precio: 45.9,
  activo: true,
});
assert.match(p.validarRenglon({ tipo: "repuesto", concepto: "B", precio: 1 }).error, /concepto/);

// Respuesta del cliente
assert.deepStrictEqual(p.validarRespuesta({ respuesta: "aceptar", nombre: " Ana  Pérez " }), {
  respuesta: "aceptado",
  nombre: "Ana Pérez",
  motivo: null,
});
assert.strictEqual(p.validarRespuesta({ respuesta: "rechazar", nombre: "Luis", motivo: "Muy caro" }).motivo, "Muy caro");
assert.match(p.validarRespuesta({ respuesta: "tal vez", nombre: "Ana" }).error, /inválida/);
assert.match(p.validarRespuesta({ respuesta: "aceptar", nombre: "A" }).error, /nombre/);

// Sin el presupuesto aceptado el equipo no pasa a reparación.
assert.strictEqual(p.errorEstadoPorPresupuesto(null, "en_reparacion"), null);
assert.strictEqual(p.errorEstadoPorPresupuesto("aceptado", "en_reparacion"), null);
assert.strictEqual(p.errorEstadoPorPresupuesto("enviado", "no_procesado"), null);
assert.match(p.errorEstadoPorPresupuesto("enviado", "en_reparacion"), /no acepta/);
assert.match(p.errorEstadoPorPresupuesto("borrador", "reparado"), /sin enviar/);
assert.match(p.errorEstadoPorPresupuesto("rechazado", "en_reparacion"), /rechazó/);

// ---------------------------------------------------------------------------
// Plazos: la espera del cliente detiene el reloj del taller.
// Fechas en UTC; Caracas = UTC-4. Lunes 7-dic-2026 9:00 Caracas = 13:00 UTC.
// ---------------------------------------------------------------------------
const L = (dia, hora = 9) => new Date(Date.UTC(2026, 11, dia, hora + 4)); // dic-2026, hora de Caracas
const base = { status: "en_diagnostico", origen: "portal", created_at: L(7), ingreso_at: L(7) };

// Sin presupuesto: el jueves 10 es el día 4, el diagnóstico venció (48 h).
const sin = z.calcularPlazo(base, L(10, 10));
assert.strictEqual(sin.taller.dia, 4);
assert.strictEqual(sin.diagnostico.nivel, "vencido");
assert.strictEqual(sin.esperaCliente, undefined);

// Presupuesto enviado el martes 8 a las 9:00, sin respuesta el jueves 10 a las 10:00:
// el diagnóstico ya no corre, el reloj del taller quedó en el día 2 y el cliente va en su 2.º día.
const espera = z.calcularPlazo({ ...base, espera_desde: L(8), espera_pendiente: L(8) }, L(10, 10));
assert.strictEqual(espera.diagnostico, undefined);
assert.strictEqual(espera.taller.dia, 2);
assert.ok(espera.taller.pausaHoras >= 49 && espera.taller.pausaHoras <= 50);
assert.strictEqual(espera.esperaCliente.dias, 2);
assert.strictEqual(espera.esperaCliente.nivel, "aviso");
// Vence a los 3 días hábiles: viernes 11 9:00.
assert.strictEqual(espera.esperaCliente.vence, L(11).toISOString());
// El lunes 14 ya venció la respuesta: el caso sale vencido para que RMA decida.
const vencida = z.calcularPlazo({ ...base, espera_desde: L(8), espera_pendiente: L(8) }, L(14, 10));
assert.strictEqual(vencida.esperaCliente.nivel, "vencido");
assert.strictEqual(vencida.nivel, "vencido");
assert.strictEqual(vencida.taller.dia, 2);

// Respondió el jueves 10 a las 9:00 (48 h hábiles de espera): el reloj sigue desde ahí.
// El lunes 14 sería el día 6 sin pausa; con la pausa de 2 días hábiles, el día 4.
const resp = z.calcularPlazo(
  { ...base, status: "en_reparacion", espera_desde: L(8), espera_hasta: L(10) },
  L(14, 10),
);
assert.strictEqual(resp.esperaCliente, undefined);
assert.strictEqual(resp.taller.dia, 4);
assert.strictEqual(resp.taller.pausaHoras, 48);
assert.strictEqual(z.calcularPlazo({ ...base, status: "en_reparacion" }, L(14, 10)).taller.dia, 6);
// Sin pausa debía salir antes del martes 15 (7.º día hábil); corrido 2 días hábiles, antes del jueves 17.
assert.strictEqual(new Date(resp.taller.saleAntesDe).getTime(), Date.UTC(2026, 11, 17, 4));

// Un presupuesto de una estadía anterior (antes del reingreso) no pausa la nueva.
const reingreso = z.calcularPlazo(
  { ...base, reingreso_at: L(14), espera_desde: L(8), espera_hasta: L(9) },
  L(15, 10),
);
assert.strictEqual(reingreso.taller.dia, 2);
assert.strictEqual(reingreso.taller.pausaHoras, undefined);

console.log("check-rma-presupuesto: ok");
