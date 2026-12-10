// Chequeo del cruce y la lectura de comprobantes de la Conciliación Binance:
//   node scripts/check-binance.cjs
// Transpila el módulo con TypeScript y reemplaza la base, Odoo y las IA por stubs.
const fs = require("fs");
const path = require("path");
const ts = require("typescript");
const assert = require("assert");
const sharp = require("sharp");

const fuente = fs.readFileSync(path.join(__dirname, "..", "lib/administracion/binance.ts"), "utf8");
const js = ts.transpileModule(fuente, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText;
const pedidos = [];
const respuestas = [];
const stubs = {
  "@/lib/db": { db: {}, query: async () => ({ rows: [] }) },
  "@/lib/auth/sedeRol": { esRolAdministracion: () => false, sedeDelToken: () => null },
  "@/lib/odoo": { callOdooRPCEstricto: async () => [] },
  "@anthropic-ai/sdk": function () {},
  openai: function () {
    this.chat = { completions: { create: async (pedido) => {
      pedidos.push(pedido);
      return { choices: [{ message: { content: JSON.stringify(respuestas.shift()) } }] };
    } } };
  },
};
const m = { exports: {} };
new Function("require", "module", "exports", js)((id) => stubs[id] ?? require(id), m, m.exports);
const { cruzar, mismoPagador, horaCorrida, copiasDePagos } = m.exports;

// Mismo pago leido en dos archivos (pares reales de dic-2026) y pagadores distintos.
for (const [a, b] of [["Jose_G_Linarex", "Jose_G_Linarez"], ["Darttecnopunda", "Dartttecnopunda"], ["espeenza0512", "espeeanza0512"],
  ["User-dfee4061", "User=dfee4061"], ["Abbassahli", "Abbassahili"], ["Oriontech_vzla", "Oriontech_vzla"]]) {
  assert.ok(mismoPagador(a, b), `${a} / ${b}`);
}
for (const [a, b] of [["Oriontech_vzla", "Jose_G_Linarez"], ["Ana", "Ena"], ["", "Ana"], ["User-dfee4061", "User-abcd4061"]]) {
  assert.ok(!mismoPagador(a, b), `${a} / ${b}`);
}

// La misma hora en otra zona (L-Y soluciones, dic-2026) y lo que no lo es.
const t = (h) => Date.parse(`2026-12-02T${h}Z`);
assert.ok(horaCorrida(t("13:38:44"), t("12:38:44")));
assert.ok(horaCorrida(t("13:38:44"), t("09:39:20")));
assert.ok(!horaCorrida(t("13:38:44"), t("13:38:00")));
assert.ok(!horaCorrida(t("13:38:44"), t("12:45:00")));
assert.ok(!horaCorrida(Date.parse("2026-12-03T03:38:44Z"), t("13:38:44")));

// Copias ya guardadas: no salen como otro pago (pares reales de dic-2026).
{
  const p = (id, fecha, monto, pagador, conf = false) => ({ id: `e${id}`, fecha, monto, moneda: "USDT", tipo: "", pagador, fechaUtcConfirmada: conf });
  const pagos = [
    p(1563, "2026-12-04T15:21:39Z", 3758.95, "MEGAPIXEL CA"), p(1812, "2026-12-04T14:22:04Z", 3758.95, "MEGAPIXEL CA"),
    p(787, "2026-11-10T15:58:45Z", 9250, "Jose_G_Linarex"), p(1042, "2026-11-10T15:58:45Z", 9250, "Jose_G_Linarez"),
    p(1203, "2026-11-23T11:57:34Z", 1000, "Oriontech_vzla"), p(1204, "2026-11-23T11:56:55Z", 1000, "Oriontech_vzla"),
    p(10, "2026-12-04T15:00:00Z", 500, "Otro"), p(11, "2026-12-04T15:00:30Z", 500, "Distinto"),
  ];
  const copias = copiasDePagos(pagos, new Set(["e1812", "e1203", "e1204"]));
  assert.deepStrictEqual([...copias].sort(), ["e1042", "e1563"]);
  // Tomada a mano con los minutos mal leídos: la otra copia da la hora del comprobante corrida 1 h.
  const ronald = [p(1567, "2026-12-04T15:36:31Z", 1013.1, "Ronald Exicopy"), p(1808, "2026-12-04T14:43:49Z", 1013.1, "Ronald Exicopy"), p(20, "2026-12-04T14:40:00Z", 1013.1, "Ronald Exicopy")];
  assert.deepStrictEqual([...copiasDePagos(ronald, new Set(["e1567"]), new Map([["e1567", Date.parse("2026-12-04T15:43:49Z")]]))], ["e1808"]);
}

const base = (id, fecha, monto, extra = {}) => ({
  id, orderId: String(id), monto, moneda: "USDT", fecha, fechaEstimada: false, soloDia: false, horaTelefono: false,
  cliente: "Cliente", movimientoId: null, archivoNombre: "", subidoPor: "", subidoEl: "", ...extra,
});
const pago = (id, fecha, monto, pagador = "Otro") => ({ id: `e${id}`, fecha, monto, moneda: "USDT", tipo: "Estado de cuenta", pagador });
const estados = (bases, pagos) => cruzar(bases, pagos, "estado").comprobantes.map((c) => [c.estado, c.binance?.id ?? null]);

// Misma hora: conciliado (monto único, aunque el pagador no se parezca).
assert.deepStrictEqual(estados([base(1, "2026-11-02T14:56:21Z", 40000)], [pago(1, "2026-11-02T14:56:00Z", 40000, "Tecnomax2023")]), [["conciliado", "e1"]]);

// El caso de nov-2026: comprobante 10:56 Caracas, estado 9:56 (otra zona). Monto único: por revisar, no "no encontrado".
assert.deepStrictEqual(
  estados([base(1, "2026-11-02T14:56:21Z", 40000)], [pago(1, "2026-11-02T13:56:00Z", 40000, "Tecnomax2023"), pago(2, "2026-11-02T13:56:00Z", 50)]),
  [["por_monto_hora", "e1"]],
);

// Comprobante leído como Caracas cuando decía UTC (4 h corrido): también por revisar.
assert.deepStrictEqual(estados([base(1, "2026-11-02T18:56:21Z", 40000)], [pago(1, "2026-11-02T13:56:00Z", 40000)]), [["por_monto_hora", "e1"]]);

// Monto repetido dentro de las 13 h con la hora distinta: no se adivina.
assert.deepStrictEqual(
  estados([base(1, "2026-11-02T14:56:21Z", 100)], [pago(1, "2026-11-02T13:56:00Z", 100), pago(2, "2026-11-02T20:00:00Z", 100)]),
  [["no_encontrado", null]],
);

// Repetido en otro dia (mas de 13 h): no compite, por revisar (dic-2026, 2500 USDT de Caracas).
assert.deepStrictEqual(
  estados([base(1, "2026-11-24T20:34:52Z", 2500)], [pago(1, "2026-11-24T19:34:00Z", 2500), pago(2, "2026-11-30T15:00:00Z", 2500)]),
  [["por_monto_hora", "e1"]],
);

// Más de 13 h de diferencia: no es ese pago.
assert.deepStrictEqual(estados([base(1, "2026-11-02T14:56:21Z", 40000)], [pago(1, "2026-11-03T05:00:00Z", 40000)]), [["no_encontrado", null]]);

// El pago ya lo tomó otro comprobante con la hora exacta: el de la otra zona no lo roba.
assert.deepStrictEqual(
  estados([base(1, "2026-11-02T13:56:10Z", 40000), base(2, "2026-11-02T20:00:00Z", 40000)], [pago(1, "2026-11-02T13:56:00Z", 40000)]),
  [["conciliado", "e1"], ["no_encontrado", null]],
);

// Fecha de conciliacion: el ultimo que se subio de los dos; a mano, cuando se amarro.
const { conciliadoEl } = m.exports;
const pagoSubido = { ...pago(1, "2026-11-02T14:56:00Z", 5), subidoEl: "2026-11-04T12:00:00.000Z" };
const conc = (extra) => ({ ...base(1, "2026-11-02T14:56:21Z", 5), subidoEl: "2026-11-03T10:00:00.000Z", amarradoEl: null, estado: "conciliado", binance: pagoSubido, ...extra });
assert.strictEqual(conciliadoEl(conc({})), "2026-11-04T12:00:00.000Z");
assert.strictEqual(conciliadoEl(conc({ subidoEl: "2026-11-05T09:00:00.000Z" })), "2026-11-05T09:00:00.000Z");
assert.strictEqual(conciliadoEl(conc({ estado: "manual", amarradoEl: "2026-11-06T15:00:00Z" })), "2026-11-06T15:00:00Z");
assert.strictEqual(conciliadoEl(conc({ estado: "no_encontrado", binance: null })), null);
assert.strictEqual(conciliadoEl(conc({ estado: "por_monto_hora" })), null);

// Fecha del pago desde el ID de orden (comprobantes de nov-2026 con su fecha leída, al segundo).
const { fechaDeOrden, fechaDelPago } = m.exports;
const AHORA = Date.parse("2026-11-18T12:00:00Z");
for (const [id, fecha] of [
  ["466357290377854976", "2026-11-18T11:28:56Z"],
  ["464897680034603008", "2026-11-10T14:40:52Z"],
  ["465333687950229504", "2026-11-12T23:04:44Z"],
  ["466059610272808961", "2026-11-16T20:58:38Z"],
  ["464992149916786868", "2026-11-11T02:54:03Z"],
]) {
  assert.ok(Math.abs(fechaDeOrden(id, AHORA) - Date.parse(fecha)) < 1000, id);
}
// Los 12 de Caracas que quedaron "sin fecha": PC es del domingo 15 (Caracas), no del 16.
assert.strictEqual(new Date(fechaDeOrden("465899515582201856", AHORA)).toISOString().slice(0, 19), "2026-11-16T00:16:08");
// ID que no es de Binance Pay o da una fecha imposible: va la de la imagen.
const imagen = Date.parse("2026-11-16T15:00:00Z");
assert.strictEqual(fechaDelPago("12345678", imagen, AHORA), imagen);
assert.strictEqual(fechaDelPago("999999999999999999", imagen, AHORA), imagen);
assert.strictEqual(fechaDelPago("12345678", null, AHORA), null);
// Manda el ID aunque la imagen diga otra hora (ej. UTC leída como Caracas)...
assert.strictEqual(fechaDelPago("466010327628775424", Date.parse("2026-11-16T18:36:09Z"), AHORA), fechaDeOrden("466010327628775424", AHORA));
// ...salvo que se separen más de un día: la IA leyó mal un dígito alto del ID.
assert.strictEqual(fechaDelPago("456010327628775424", imagen, AHORA), imagen);

// Reporte horario y recuperación: el encabezado puede estar tras un preámbulo y el anexo es opcional.
const XLSX = require("xlsx");
const { leerEstadoExcel } = m.exports;
const columnas = ["Fecha (Hora Caracas)", "De quién viene el pago", "Monto", "Moneda", "Fecha UTC (Binance)", "ID Único de Correo"];
const recibido = ["2026-12-06 22:14:20", "Cliente", 123.45678901, "USDT", "2026-12-07 02:14:20 UTC", "aviso-1"];
function reporte(filas, conAnexo = false) {
  const libro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(libro, XLSX.utils.aoa_to_sheet(filas), "Pagos Binance");
  if (conAnexo) {
    XLSX.utils.book_append_sheet(libro, XLSX.utils.aoa_to_sheet([columnas, recibido]), "Anexo opcional");
  }
  return XLSX.write(libro, { type: "buffer", bookType: "xlsx" });
}
const esperado = [{
  fechaMs: Date.parse("2026-12-07T02:14:20Z"), contraparte: "Cliente", monto: 123.45678901,
  moneda: "USDT", fechaUtcConfirmada: true, linea: null,
}];
assert.deepStrictEqual(leerEstadoExcel(reporte([columnas, recibido])), esperado);
assert.deepStrictEqual(leerEstadoExcel(reporte([
  ["Recuperación de pagos"], [], columnas, ["6 de dic de 2026 — 1 pago"], recibido, ["Subtotal", null, 123.45678901, "USDT"],
], true)), esperado);
assert.throws(() => leerEstadoExcel(reporte([columnas, [], [...recibido.slice(0, 4), "2026-02-30 02:14:20 UTC", "aviso-1"]])), /fila 3/);
assert.throws(() => leerEstadoExcel(reporte([["Fecha", "Monto"], ["2026-12-07", 200]])), /No encontré pagos/);

async function comprobarLectura() {
  process.env.OPENAI_API_KEY = "prueba-local";
  const { leerComprobante, ArchivoIlegible } = m.exports;
  const foto = await sharp({ create: { width: 300, height: 480, channels: 3, background: "#888" } }).png().toBuffer();
  const campos = { order_id: "468430692219895808", monto: -200, moneda: "usdt", fecha: "2026-11-29 11:40:39", hora_telefono: "11:41" };
  respuestas.push(campos);
  const captura = await leerComprobante(foto, "image/png");
  assert.strictEqual(captura.orderId, campos.order_id);
  assert.strictEqual(captura.monto, 200);
  assert.strictEqual(captura.moneda, "USDT");
  assert.strictEqual(captura.horaTelefono, 701);
  assert.strictEqual(pedidos.length, 1);
  assert.match(pedidos[0].messages[0].content, /Detalles del pago/);

  respuestas.push(null, { ...campos, monto: -9100 });
  const impreso = await leerComprobante(foto, "image/png");
  assert.strictEqual(impreso.monto, 9100);
  assert.strictEqual(pedidos.length, 3);
  const imagen = pedidos[2].messages[1].content[0].image_url.url;
  assert.match(imagen, /^data:image\/jpeg;base64,/);
  const { width, height } = await sharp(Buffer.from(imagen.split(",")[1], "base64")).metadata();
  assert.deepStrictEqual([width, height], [1200, 1920]);

  respuestas.push(null, null);
  await assert.rejects(leerComprobante(foto, "image/png"), ArchivoIlegible);
  assert.strictEqual(pedidos.length, 5);

  respuestas.push(null);
  await assert.rejects(leerComprobante(Buffer.from("%PDF"), "application/pdf"), ArchivoIlegible);
  assert.strictEqual(pedidos.length, 6);
}

comprobarLectura().then(() => console.log("check-binance: OK")).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
