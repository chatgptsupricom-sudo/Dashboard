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
  "@/lib/administracion/binancePagadores": { aprenderPagadores: async () => {}, clientesDePagadores: async () => () => [] },
  "@/lib/administracion/binanceCliente": (() => {
    const c = { exports: {} };
    const f = fs.readFileSync(path.join(__dirname, "..", "lib/administracion/binanceCliente.ts"), "utf8");
    new Function("module", "exports", ts.transpileModule(f, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText)(c, c.exports);
    return c.exports;
  })(),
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
const { cruzar, mismoPagador, horaCorrida, copiasDePagos, cruzarCambios, cruzarPorCliente, mismoCliente, cruzarCambiosPorMonto } = m.exports;

// Cobro de Odoo sin ID de orden en el Memo: por cliente, monto y fecha.
{
  assert.ok(mismoCliente("MF TECH", "M.F TECH COMPUTER, C.A."));
  assert.ok(!mismoCliente("MF TECH COMPUTER", "HARDCORE COMPUTER C.A"), "una palabra en comun no basta");
  assert.ok(!mismoCliente("ABC", "ABC COMPUTER"), "menos de 4 letras no cuenta");
  const K = (id, fecha, monto, cliente, conId = false) => ({ id, nombre: "PCRIP/" + id, fecha, monto, cliente, companyId: 9, conId });
  const cobros = [
    K(1, "2026-12-05", 500, "INVERSIONES ZENVO, C.A."), K(2, "2026-12-03", 500, "INVERSIONES ZENVO, C.A."),
    K(3, "2026-12-04", 500, "HARDCORE COMPUTER C.A"), K(4, "2026-11-20", 700, "INVERSIONES ZENVO, C.A."),
    K(5, "2027-01-10", 700, "INVERSIONES ZENVO, C.A."),
  ];
  const I = (clave, fecha, monto, nombres) => ({ clave, fecha, monto, nombres });
  const r = cruzarPorCliente([
    I("a", "2026-12-02T15:00:00Z", 500, ["ZENVO"]), I("b", "2026-12-02T16:00:00Z", 500, ["2-ZENVO", "INVERSIONES ZENVO, C.A."]),
    I("c", "2026-12-02T17:00:00Z", 500, ["ZENVO"]), I("d", "2026-12-02T18:00:00Z", 700, ["ZENVO"]),
    I("e", "2026-12-02T19:00:00Z", 500, ["MF TECH COMPUTER"]),
  ], cobros);
  assert.strictEqual(r.get("a")?.id, 2, "el mas cercano");
  assert.strictEqual(r.get("b")?.id, 1, "cada cobro una vez");
  assert.ok(!r.has("c"), "ya no quedan cobros de ZENVO por 500");
  assert.ok(!r.has("d"), "700: uno 12 dias antes y otro 39 despues, fuera de la ventana");
  assert.ok(!r.has("e"), "HARDCORE COMPUTER no es MF TECH COMPUTER");
  // Con un ID en el Memo que no es el suyo: solo el mismo dia (TECNOPOLIS 1750, PBNK1/2026/01589).
  const t = cruzarPorCliente(
    [I("f", "2026-10-29T17:35:17Z", 1750, ["TECNOPOLIS MARACAIBO"]), I("g", "2026-10-29T15:10:56Z", 1343.6, ["TECNOPOLIS MARACAIBO"])],
    [K(10, "2026-10-29", 1750, "TECNOPOLIS MARACAIBO, C.A", true), K(11, "2026-11-25", 1343.6, "TECNOPOLIS MARACAIBO, C.A", true)],
  );
  assert.strictEqual(t.get("f")?.id, 10);
  assert.ok(!t.has("g"), "con ID de otro pago y casi un mes despues no se sugiere");
}

// Cambios a Criptos cuya etiqueta dice el monto, sin el nombre (dic-2026, Genesiscrisel / José Linarez).
{
  const L = (id, fecha, monto, texto, asiento) => ({ id, fecha, monto, texto, asiento });
  const lineas = [
    L(1, "2026-11-20", 4603.7, "cambio de 4603.70", "inv01599"),
    L(2, "2026-11-19", 4600, "cambio de 9100", "inv01601"), L(3, "2026-11-19", 4500, "CAMBIO DE 9100", "inv01600"),
    L(4, "2026-11-25", 2000, "jose linares cambio de 15000$", "inv01635"), L(5, "2026-11-25", 4500, "CAMBIO DE LINARES DE 15000", "inv01636"),
    L(6, "2026-11-25", 4500, "JOSE LINARES CAMBIO DE 15000", "inv01637"), L(7, "2026-11-25", 4500, "JOSE LINARES CAMBIO DE 15000", "inv01638"),
    L(8, "2026-11-10", 4500, "cambio de 16400", "inv01603"),
  ];
  const I = (clave, fecha, monto) => ({ clave, fecha, monto });
  const r = cruzarCambiosPorMonto(
    [I("a", "2026-11-21T12:42:40Z", 4603.7), I("b", "2026-11-19T21:44:34Z", 9100), I("c", "2026-11-25T23:44:52Z", 15000), I("d", "2026-12-01T12:28:01Z", 4500)],
    lineas,
  );
  assert.deepStrictEqual(r.get("a")?.lineas.map((l) => l.asiento), ["inv01599"]);
  assert.strictEqual(r.get("b")?.suma, 9100);
  assert.strictEqual(r.get("c")?.suma, 15500, "dicen 15000 pero suman 15500: se avisa");
  assert.ok(!r.has("d"), "ninguna etiqueta dice 4500");
}

// Cambios de divisas de JOSE LINAREZ (dic-2026): asientos a Criptos sin ID de orden.
{
  const L = (id, fecha, monto, texto, asiento) => ({ id, fecha, monto, texto, asiento });
  const lineas = [
    L(1, "2026-11-06", 4900, "cambio de  16400 JOSE  LINAREZ", "inv01606"), L(2, "2026-11-06", 3000, "CAMBIO DE  16400 JOSE  LINAREZ", "inv01608"),
    L(3, "2026-11-06", 4500, "cambio de  16400 JOSE  LINAREZ", "inv01609"), L(4, "2026-11-10", 4500, "cambio  de  16400 JOSE  LINAREZ", "inv01603"),
    L(5, "2026-11-19", 4500, "CAMBIO DE  9100 JOSE  LINAREZ", "inv01600"), L(6, "2026-11-19", 4600, "cambio de  9100 JOSE  LINAREZ", "inv01601"),
    L(7, "2026-11-27", 4580, "CAMBIO DE  LINARES  4580.00", "inv01630"), L(8, "2026-11-27", 4000, "CAMBIO DE  LINARES  4000", "inv01631"),
    L(9, "2026-11-27", 4500, "CAMBIO  DE  LINARES", "inv01632"), L(10, "2026-11-27", 3000, "CAMBIO DE LINARES", "inv01633"),
    L(11, "2026-11-27", 3000, "Abono FERRETERIA ABC", "inv09999"),
  ];
  const C = (orderId, fecha, monto, cliente) => ({ orderId, fecha, monto, cliente });
  const r = cruzarCambios([
    C("a", "2026-11-18T14:18:00Z", 16400, "11-2026/JOSE LINARES"), C("b", "2026-11-27T00:59:00Z", 9100, "11-2026/JOSE LINARES"),
    C("c", "2026-11-28T15:40:00Z", 4000, "11-2026/4 JOSE LINARES"), C("d", "2026-11-28T15:41:00Z", 3000, "11-2026/2 - JOSE LINARES"),
    C("e", "2026-11-28T15:42:00Z", 4580, "11-2026/3 - JOSE LINARES"), C("f", "2026-11-10T01:53:00Z", 13200, "11-2026/JOSE LINARES"),
    C("g", "2026-11-28T15:43:00Z", 3000, "OTRO CLIENTE SA"),
  ], lineas);
  assert.deepStrictEqual(r.get("a"), ["inv01606", "inv01608", "inv01609", "inv01603"]);
  assert.deepStrictEqual(r.get("b"), ["inv01600", "inv01601"]);
  assert.deepStrictEqual(r.get("c"), ["inv01631"]);
  assert.deepStrictEqual(r.get("d"), ["inv01633"]);
  assert.deepStrictEqual(r.get("e"), ["inv01630"]);
  assert.ok(!r.has("f"), "13200 no esta en Odoo");
  assert.ok(!r.has("g"), "un asiento de otro cliente no es suyo");
}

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

// Pagador conocido de ese cliente (binance_pagadores): el nombre no se parece, pero se concilia.
{
  const bases = [base("1", "2026-10-29T18:42:00Z", 1272, { cliente: "MONSALVES" })];
  const pagos = [pago(1, "2026-10-29T18:42:00Z", 1272, "jperez77"), pago(2, "2026-10-30T18:42:00Z", 1272)];
  assert.strictEqual(cruzar(bases, pagos, "estado").comprobantes[0].estado, "nombre_distinto");
  const conocidos = (p) => (p === "jperez77" ? ["INVERSIONES SUMINISTROS MONSALVES PC"] : []);
  assert.strictEqual(cruzar(bases, pagos, "estado", conocidos).comprobantes[0].estado, "conciliado");
}
// Subidos antes de sacar la fecha del ID (dic-2026): sin hora, pero el ID da la hora del pago.
// ABSISCOMP 1215: ID = 13/11 14:55:34 UTC, estado 13:55:34 UTC (una hora corrida): por revisar.
assert.deepStrictEqual(estados(
  [base("465456201659269120", "2026-11-12T12:00:00Z", 1215, { fechaEstimada: true })],
  [pago(1, "2026-11-13T13:55:34Z", 1215, "ABSISCOMP"), pago(2, "2026-11-10T15:00:00Z", 1215)],
), [["por_monto_hora", "e1"]]);
// JOSE LINARES -3 10000 con el dia de la carpeta (12/11) y el pago el 11/11 a la hora del ID: conciliado.
assert.deepStrictEqual(estados(
  [base("465141827252060160", "2026-11-12T16:00:00Z", 10000, { fechaEstimada: true, soloDia: true, cliente: "11-2026/JOSE LINARES -3" })],
  [pago(1, "2026-11-11T22:15:42Z", 10000, "Jose_G_Linarez"), pago(2, "2026-11-12T15:00:00Z", 10000), pago(3, "2026-11-12T17:00:00Z", 10000)],
), [["conciliado", "e1"]]);
// GRUPO BLUETECH 48.6: la IA leyo 11/11 23:15 Caracas, el ID dice 11/11 03:15 UTC y el estado 02:15 UTC.
assert.deepStrictEqual(estados(
  [base("464994889863847936", "2026-11-12T03:15:19Z", 48.6)],
  [pago(1, "2026-11-11T02:15:19Z", 48.6, "grupobluetech")],
), [["por_monto_hora", "e1"]]);
// Sin pago a la hora del ID sigue sin encontrarse.
assert.deepStrictEqual(estados(
  [base("465141827252060160", "2026-11-12T16:00:00Z", 10000, { fechaEstimada: true, soloDia: true })],
  [pago(1, "2026-11-11T22:45:42Z", 10000), pago(2, "2026-11-12T15:00:00Z", 10000), pago(3, "2026-11-12T17:00:00Z", 10000)],
), [["no_encontrado", null]]);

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
// Memo con cifras de mas (PBNK1/2026/01604): el ID de 18 cifras sale entre los tramos.
// El cliente sin carpeta, sin la fecha detrás y vacío si el archivo lo nombró el teléfono.
{
  const { limpiarCliente: l } = stubs["@/lib/administracion/binanceCliente"];
  assert.strictEqual(l("JOSE LINAREZ 30-10-2026"), "JOSE LINAREZ");
  assert.strictEqual(l("GALLERY EL TIGRE 04-12-20126"), "GALLERY EL TIGRE");
  assert.strictEqual(l("SERVICIOS A S COMPUTER 14-12-2026 -1"), "SERVICIOS A S COMPUTER");
  assert.strictEqual(l("01.- 02-11-2026/WhatsApp Image 2026-11-03 at 2.32.21 PM"), "");
  assert.strictEqual(l("11-2026/ZENVO"), "ZENVO");
  assert.strictEqual(l("2 - JOSE LINARES"), "JOSE LINARES");
  assert.strictEqual(l("5 SUPERTINTA"), "SUPERTINTA");
  assert.strictEqual(l("JOSE LINARES -2"), "JOSE LINARES");
  assert.strictEqual(l("24 HORAS C.A."), "24 HORAS C.A.");
  assert.strictEqual(l("MF TECH COMPUTER, C.A 15-12-26"), "MF TECH COMPUTER, C.A");
  assert.strictEqual(l("ABSISCOMP 1215"), "ABSISCOMP 1215");
  assert.strictEqual(l("GROUP TEC 2224,C.A. PYME"), "GROUP TEC 2224,C.A. PYME");
}
assert.ok(m.exports.ordenesDelMemo("46269696726091104256").includes("462696967260911042"));
assert.deepStrictEqual(m.exports.ordenesDelMemo("Pago 463606913255620608"), ["463606913255620608"]);
// Memo con la ultima cifra perdida (PBNK1/2026/01610, IMPRINK): da la hora del pago.
assert.ok(m.exports.ordenesDelMemo("46267285534365698").some((o) => {
  const h = m.exports.fechaDeOrden(o);
  return h !== null && Math.abs(h - Date.parse("2026-10-29T14:53:57Z")) < 2000;
}));
// Y con la primera perdida.
assert.ok(m.exports.ordenesDelMemo("62672855343656980").includes("462672855343656980"));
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
