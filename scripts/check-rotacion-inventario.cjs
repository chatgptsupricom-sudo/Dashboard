// Chequeo de las reglas de la Rotación de inventario (semáforo, días sin venta, plan de 90 días):
//   node scripts/check-rotacion-inventario.cjs
// Transpila lib/rotacion-inventario/tipos.ts con TypeScript (no usa Odoo ni la base).
const fs = require("fs");
const path = require("path");
const ts = require("typescript");
const assert = require("assert");

const fuente = fs.readFileSync(path.join(__dirname, "..", "lib/rotacion-inventario/tipos.ts"), "utf8");
const js = ts.transpileModule(fuente, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
const m = { exports: {} };
new Function("require", "module", "exports", js)(require, m, m.exports);
const {
  colorDe, referenciaSinVenta, colorDesde, calcularPlan, estadoPlanHoy, inicioSemana, mesesSeguimiento,
  resumir, vendidasEntre, margenRemate, finDePlan, tieneMarca,
} = m.exports;

// Semáforo: verde 0-45, amarillo 46-90, rojo 91+
assert.strictEqual(colorDe(0), "verde");
assert.strictEqual(colorDe(45), "verde");
assert.strictEqual(colorDe(46), "amarillo");
assert.strictEqual(colorDe(90), "amarillo");
assert.strictEqual(colorDe(91), "rojo");

// Días sin venta: nunca antes del 1-abr ni antes de la unidad más vieja que queda
const hoy = "2026-11-18";
assert.strictEqual(referenciaSinVenta(null, "2026-04-05", hoy), "2026-04-05"); // carga inicial, nunca vendido
assert.strictEqual(referenciaSinVenta("2026-03-10", "2026-02-01", hoy), "2026-04-01"); // última venta en Smartbit
assert.strictEqual(referenciaSinVenta("2026-08-01", "2026-04-05", hoy), "2026-08-01");
assert.strictEqual(referenciaSinVenta("2026-05-01", "2026-11-10", hoy), "2026-11-10"); // se agotó y llegó de nuevo
assert.strictEqual(referenciaSinVenta(null, null, hoy), "2026-04-01");
assert.strictEqual(colorDesde("2026-04-01", "rojo"), "2026-07-01");
assert.strictEqual(colorDesde("2026-04-01", "amarillo"), "2026-05-17");

// Semanas y meses
assert.strictEqual(inicioSemana("2026-11-18"), "2026-11-16"); // miércoles → lunes
assert.strictEqual(inicioSemana("2026-11-22"), "2026-11-16"); // domingo
assert.strictEqual(inicioSemana("2026-11-16"), "2026-11-16");
assert.deepStrictEqual(mesesSeguimiento(hoy), ["2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"]);
assert.deepStrictEqual(mesesSeguimiento("2027-01-03").slice(-3), ["2026-11", "2026-12", "2027-01"]);

// Plan: 90 unidades desde el 1-nov → 1/día, 7/semana, 30/mes
assert.strictEqual(finDePlan("2026-11-01"), "2027-01-29");
const ventas = new Map([["2026-11-02", 5], ["2026-11-16", 3], ["2026-11-18", 2], ["2026-10-30", 9]]);
const plan = calcularPlan({ id: 1, inicio: "2026-11-01", unidadesInicio: 90, creadoPor: null, motivo: null }, ventas, 80, hoy);
assert.strictEqual(plan.metaDiaria, 1);
assert.strictEqual(plan.metaSemanal, 7);
assert.strictEqual(plan.metaMensual, 30);
assert.strictEqual(plan.diasTranscurridos, 18);
assert.strictEqual(plan.diasRestantes, 73);
assert.strictEqual(plan.vendidasPlan, 10); // lo del 30-oct no cuenta
assert.strictEqual(plan.esperadoAHoy, 17); // días completos: el día de hoy todavía no cuenta
assert.strictEqual(plan.avancePlan, 58.8);
// El día que arranca el plan no se espera nada todavía
const hoyMismo = calcularPlan({ id: 2, inicio: hoy, unidadesInicio: 90, creadoPor: null, motivo: null }, ventas, 90, hoy);
assert.strictEqual(hoyMismo.esperadoAHoy, 0);
assert.strictEqual(hoyMismo.avancePlan, null);
assert.strictEqual(plan.vendidasSemana, 5);
assert.strictEqual(plan.vendidasMes, 10);
assert.strictEqual(plan.necesariaDiaria, Math.round((80 / 73) * 100) / 100);
assert.strictEqual(plan.ritmoActual, Math.round((19 / 30) * 100) / 100);
// Vencido: lo que queda se reparte en 90 días
const vencido = calcularPlan({ id: 1, inicio: "2026-07-01", unidadesInicio: 90, creadoPor: null, motivo: null }, ventas, 45, hoy);
assert.strictEqual(vencido.diasRestantes, 0);
assert.strictEqual(vencido.necesariaDiaria, 0.5);
assert.strictEqual(vencido.diasTranscurridos, 90);

assert.strictEqual(estadoPlanHoy({ inicio: "2026-11-01", unidadesInicio: 90 }, 10, 80, hoy), "activo");
assert.strictEqual(estadoPlanHoy({ inicio: "2026-11-01", unidadesInicio: 90 }, 10, 0, hoy), "cumplido");
assert.strictEqual(estadoPlanHoy({ inicio: "2026-11-01", unidadesInicio: 10 }, 10, 5, hoy), "cumplido");
assert.strictEqual(estadoPlanHoy({ inicio: "2026-07-01", unidadesInicio: 90 }, 10, 80, hoy), "vencido");

assert.strictEqual(vendidasEntre({ "2026-11-01": 2, "2026-11-30": 1, "2026-12-01": 4 }, "2026-11-01", "2026-11-31"), 3);

// Resumen por marca con el valor a costo de cada color
const f = (marca, color, disponible, valorCosto) => ({ marca, color, disponible, valorCosto });
const grupos = resumir([f("CANON", "rojo", 10, 100), f("CANON", "verde", 5, 50), f("HP", "amarillo", 1, 300)], (x) => x.marca);
assert.strictEqual(grupos[0].clave, "CANON"); // más valor en rojo primero
assert.strictEqual(grupos[0].porColor.rojo.valor, 100);
assert.strictEqual(grupos[0].total.unidades, 15);
assert.strictEqual(grupos[1].porColor.amarillo.referencias, 1);

// Precio de remate con el apoyo de la marca
assert.deepStrictEqual(margenRemate(100, 20, 90), { costoNeto: 80, margen: 11.1 });
assert.deepStrictEqual(margenRemate(100, null, null), { costoNeto: 100, margen: null });

// Cuota para salir del rojo en 90 días: ÷ 3 al mes
const cuota = m.exports.cuotaRojo({ referencias: 4, unidades: 100, valor: 9000 });
assert.deepStrictEqual(cuota.mensual, { valor: 3000, unidades: 34 });
assert.deepStrictEqual(cuota.semanal, { valor: 700, unidades: 8 });
assert.deepStrictEqual(cuota.diaria, { valor: 100, unidades: 2 });
assert.deepStrictEqual(m.exports.cuotaRojo({ referencias: 1, unidades: 90, valor: 0 }).mensual, { valor: 0, unidades: 30 });
assert.deepStrictEqual(m.exports.cuotaRojo({ referencias: 0, unidades: 0, valor: 0 }).diaria, { valor: 0, unidades: 0 });

// Plan del rojo: la foto del día que arrancó, lo vendido con tope y por mes del plan
const { periodoPlanRojo, lineaPlanRojo, resumirPlanRojo, sumarResumenes, porcentaje } = m.exports;
const per = periodoPlanRojo("2026-11-01", "2026-12-05");
assert.deepStrictEqual(
  { fin: per.fin, diaPlan: per.diaPlan, mesPlan: per.mesPlan, inicioMes: per.inicioMes, finMes: per.finMes, diasCompletos: per.diasCompletos, diasCompletosMes: per.diasCompletosMes },
  { fin: "2027-01-29", diaPlan: 35, mesPlan: 2, inicioMes: "2026-12-01", finMes: "2026-12-30", diasCompletos: 34, diasCompletosMes: 4 },
);
assert.strictEqual(periodoPlanRojo("2026-11-01", "2027-01-29").mesPlan, 3);
assert.strictEqual(periodoPlanRojo("2026-11-01", "2027-01-29").finMes, "2027-01-29");
const base = { productoId: 1, codigo: "A", nombre: "A", marca: "CANON", categoria: "X", unidades: 10, costo: 5 };
const vtas = { "2026-10-30": 4, "2026-11-10": 6, "2026-12-02": 7, "2026-12-03": -1 };
const lin = lineaPlanRojo(base, vtas, "2026-11-01", "2026-12-01", "2026-12-05");
assert.strictEqual(lin.vendidas, 10); // 6 + 7 - 1 = 12, tope 10; lo del 30-oct no cuenta
assert.strictEqual(lin.vendidasMes, 4); // antes del mes 6, el mes completa el tope
assert.strictEqual(lin.valorVendido, 50);
assert.strictEqual(lin.valorVendidoMes, 20);
const lin2 = lineaPlanRojo({ ...base, productoId: 2, unidades: 90, costo: 10 }, { "2026-11-05": -3 }, "2026-11-01", "2026-12-01", "2026-12-05");
assert.strictEqual(lin2.vendidas, 0); // una NC no deja vendido negativo
const res = resumirPlanRojo([lin, lin2], per.diasCompletos, per.diasCompletosMes);
assert.strictEqual(res.valor, 950);
assert.strictEqual(res.cuotaMensual.valor, 316.67);
assert.strictEqual(res.esperado.valor, Math.round((950 / 90) * 34 * 100) / 100);
assert.strictEqual(res.vendido.valor, 50);
assert.strictEqual(res.queda.valor, 900);
assert.strictEqual(res.agotados, 1);
assert.strictEqual(sumarResumenes([res, res]).vendidoMes.valor, 40);
assert.strictEqual(porcentaje(50, 200), 25);
assert.strictEqual(porcentaje(5, 0), null);

// Marcas sin dueño: no se les pide apoyo
assert.strictEqual(tieneMarca("NO ASIGNADO"), false);
assert.strictEqual(tieneMarca("SIN MARCA"), false);
assert.strictEqual(tieneMarca("LINKSYS"), true);

// ---------------------------------------------------------------------------
// Productos en promoción (lib/rotacion-inventario/promocionesTipos.ts)
// ---------------------------------------------------------------------------
const fuentePromo = fs.readFileSync(path.join(__dirname, "..", "lib/rotacion-inventario/promocionesTipos.ts"), "utf8");
const jsPromo = ts.transpileModule(fuentePromo, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
const mp = { exports: {} };
new Function("require", "module", "exports", jsPromo)(
  (r) => (r === "@/lib/rotacion-inventario/tipos" ? m.exports : require(r)),
  mp,
  mp.exports,
);
const { estadoPromo, finPromo, normalizarSku, aNumero, renglonesDeHoja, unirRenglones, metricasPromo, resumirPromo, sedeDeTitulo, aFraccion, renglonEnSede } = mp.exports;

// Vigencia
assert.strictEqual(finPromo("2026-12-01", null), "2027-02-28"); // sin «hasta»: 90 días
assert.strictEqual(estadoPromo("2026-12-10", "2026-12-20", false, "2026-12-09"), "programada");
assert.strictEqual(estadoPromo("2026-12-01", "2026-12-20", false, "2026-12-20"), "vigente");
assert.strictEqual(estadoPromo("2026-12-01", "2026-12-20", false, "2026-12-21"), "terminada");
assert.strictEqual(estadoPromo("2026-12-01", null, true, "2026-12-05"), "anulada");

// SKU y precios del archivo
assert.strictEqual(normalizarSku(" hp-123.ab/c "), "HP123ABC");
assert.strictEqual(aNumero("$1.234,56"), 1234.56);
assert.strictEqual(aNumero("1,234.56"), 1234.56);
assert.strictEqual(aNumero("12,50"), 12.5);
assert.strictEqual(aNumero("1,234"), 1234);
assert.strictEqual(aNumero(99), 99);
assert.strictEqual(aNumero("Consultar"), null);

// Encabezado en cualquier fila; prefiere el precio promo y la columna SKU
const hoja = [
  ["PROMO NAVIDAD"],
  [],
  ["Modelo", "SKU", "Descripción", "Precio normal", "Precio promo", "Descuento %"],
  ["X1", "ab-100", "Mouse", "$20", "$15,50", "20%"],
  ["X2", "AB100", "Mouse repetido", "$20", "14", "20%"],
  ["", "", "", "", "", ""],
  ["X3", "CD-200", "Teclado", "30", "", ""],
  ["TOTAL", "", "", "", "", ""],
];
const leidos = renglonesDeHoja(hoja);
assert.deepStrictEqual(leidos[0], { codigo: "ab-100", descripcion: "Mouse", precio: 15.5 });
assert.strictEqual(leidos.length, 3);
assert.strictEqual(leidos[2].precio, null);
const unidos = unirRenglones(leidos);
assert.strictEqual(unidos.length, 2); // ab-100 y AB100 son el mismo SKU
assert.strictEqual(unidos[0].precio, 14); // se queda con el más bajo
assert.strictEqual(renglonesDeHoja([["Nombre", "Cantidad"], ["Mouse", 3]]), null); // sin columna de SKU: a la IA

// Métricas: promo del 1 al 30 de diciembre, hoy 10
const ventasPromo = { "2026-11-15": 15, "2026-12-01": 4, "2026-12-05": 6 }; // 30 días antes: 15 → 0,5/día
const basePromo = { desde: "2026-12-01", hasta: "2026-12-30", anulada: false, hoy: "2026-12-10", ventas: ventasPromo, costo: 10, precio: 11.6, conImpuesto: true, companyId: 9 };
let mp1 = metricasPromo({ ...basePromo, disponible: 20 });
assert.strictEqual(mp1.estado, "vigente");
assert.strictEqual(mp1.diasTranscurridos, 10);
assert.strictEqual(mp1.diasRestantes, 21);
assert.strictEqual(mp1.vendidasPromo, 10);
assert.strictEqual(mp1.ritmoPromo, 1);
assert.strictEqual(mp1.ritmoAntes, 0.5);
assert.strictEqual(mp1.variacion, 100);
assert.strictEqual(mp1.colorPromo, "verde"); // 1/día × 21 días ≥ 20
assert.strictEqual(mp1.avanceVenta, 33.3);
assert.strictEqual(mp1.precioSinImpuesto, 10);
assert.strictEqual(mp1.margenPromo, 0);
mp1 = metricasPromo({ ...basePromo, disponible: 50 });
assert.strictEqual(mp1.colorPromo, "amarillo");
assert.strictEqual(mp1.sobrante, 29);
assert.strictEqual(mp1.diasParaAgotar, 50);
// Sin ventas: rojo pasados 3 días, amarillo antes
assert.strictEqual(metricasPromo({ ...basePromo, ventas: {}, disponible: 5 }).colorPromo, "rojo");
assert.strictEqual(metricasPromo({ ...basePromo, ventas: {}, disponible: 5, hoy: "2026-12-02" }).colorPromo, "amarillo");
// Se agotó en la promo: verde
assert.strictEqual(metricasPromo({ ...basePromo, disponible: 0 }).colorPromo, "verde");
// Por iniciar
const futura = metricasPromo({ ...basePromo, hoy: "2026-11-25", disponible: 5 });
assert.strictEqual(futura.colorPromo, "por_iniciar");
assert.strictEqual(futura.vendidasPromo, 0);
assert.strictEqual(futura.diasRestantes, 30);
// Terminada: cuenta solo hasta «hasta»; lo que sobra es amarillo
const terminada = metricasPromo({ ...basePromo, hasta: "2026-12-03", disponible: 5 });
assert.strictEqual(terminada.estado, "terminada");
assert.strictEqual(terminada.vendidasPromo, 4);
assert.strictEqual(terminada.diasRestantes, 0);
assert.strictEqual(terminada.colorPromo, "amarillo");
// Panamá: precio con ITBMS 7 %
assert.strictEqual(metricasPromo({ ...basePromo, companyId: 7, precio: 10.7, disponible: 5 }).precioSinImpuesto, 10);
const rp = resumirPromo([{ colorPromo: "verde", disponible: 2, valorCosto: 20 }, { colorPromo: "verde", disponible: 1, valorCosto: 5 }]);
assert.deepStrictEqual(rp.verde, { referencias: 2, unidades: 3, valor: 25 });

// Lista con descuento por sede (el Excel «LISTA DE PRECIOS VAL Y CCS», dic-2026):
// el PVP es el precio normal y cada sede entra solo con su descuento.
assert.strictEqual(sedeDeTitulo("DESC VAL %"), 9);
assert.strictEqual(sedeDeTitulo("DESC CCS %"), 10);
assert.strictEqual(sedeDeTitulo("Descuento Panamá"), 7);
assert.strictEqual(sedeDeTitulo("DESCRIPCION DEL PRODUCTO"), 0);
assert.strictEqual(aFraccion(-0.09709161041465768), -0.097092);
assert.strictEqual(aFraccion("-9,7%"), -0.097);
assert.strictEqual(aFraccion(""), null);
assert.strictEqual(aFraccion(0), null);
const listaSedes = [
  ["CODIGO", "DESCRIPCION DEL PRODUCTO", "PVP ", "DESC VAL %", "DESC CCS %"],
  ["R570271_6511P432", "DELL POWEREDGE R570", 14044.74, "", -0.09709161041465768],
  ["SCT3770DR", "EPSON SURECOLOR T3770DR", 5987.03, -0.02649918699186996, ""],
  ["SBOL10KRT", "SMARTBITT UPS ONLINE 10KVA", 3287.95, -0.17698372966207765, -0.17698372966207765],
  ["DS-D5AC12T5-8S2", "HIKVISION MODULO OPS", 390.845, 0.015181818181818253, -0.12169662921348308],
  ["SIN-DESC", "PRODUCTO SIN DESCUENTO", 10, "", ""],
];
const ls = renglonesDeHoja(listaSedes);
assert.strictEqual(ls.length, 4); // el que no tiene descuento en ninguna sede no entra
assert.strictEqual(ls[0].descripcion, "DELL POWEREDGE R570");
assert.strictEqual(ls[0].precioNormal, 14044.74);
assert.deepStrictEqual(Object.keys(ls[0].porSede), ["10"]);
assert.strictEqual(ls[0].porSede["10"].precio, 12681.11);
assert.strictEqual(renglonEnSede(ls[0], 9), null); // no está en la promo de Valencia
assert.deepStrictEqual(renglonEnSede(ls[1], 9), { precio: 5828.38, descuento: -0.0265 });
assert.strictEqual(ls[2].porSede["9"].precio, ls[2].porSede["10"].precio);
assert.strictEqual(ls[3].porSede["9"].descuento, 0.0152); // positivo: el precio sube
assert.strictEqual(ls[3].porSede["9"].precio, 396.78);
// Descuentos escritos en positivo («10 %»): se restan
const enPositivo = renglonesDeHoja([["SKU", "Precio", "Descuento Valencia"], ["A1", 100, "10%"], ["A2", 50, "5%"]]);
assert.strictEqual(enPositivo[0].porSede["9"].precio, 90);
assert.strictEqual(enPositivo[1].porSede["9"].descuento, -0.05);
// Descuento sin sede y sin precio promo: vale para todas las sedes
const general = renglonesDeHoja([["SKU", "PVP", "Descuento"], ["B1", 200, -0.25]]);
assert.deepStrictEqual(renglonEnSede(general[0], 7), { precio: 150, descuento: -0.25 });
// Sin columna de descuento sigue igual: el precio promo de siempre, en todas las sedes
assert.deepStrictEqual(renglonEnSede(unidos[0], 10), { precio: unidos[0].precio, descuento: null });

console.log("OK rotación de inventario");
