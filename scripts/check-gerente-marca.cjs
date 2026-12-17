// Chequeo de lib/gerente-marca/comparacion.ts (meta, año anterior y clientes del Gerente de Marca):
//   node scripts/check-gerente-marca.cjs
const fs = require("fs");
const path = require("path");
const ts = require("typescript");
const assert = require("assert");

const js = ts.transpileModule(fs.readFileSync(path.join(__dirname, "..", "lib/gerente-marca/comparacion.ts"), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const m = { exports: {} };
new Function("require", "module", "exports", js)(require, m, m.exports);
const c = m.exports;

// Año anterior: la misma fecha; el 29 de febrero pasa al 28.
assert.strictEqual(c.unAnioAntes("2026-12-17"), "2025-12-17");
assert.strictEqual(c.unAnioAntes("2028-02-29"), "2027-02-28");
assert.deepStrictEqual(c.rangoAnioAnterior("2026-12-01", "2026-12-17"), { desde: "2025-12-01", hasta: "2025-12-17" });

// Variación: sin nada antes no hay con qué comparar.
assert.strictEqual(c.variacion(150, 100), 50);
assert.strictEqual(c.variacion(50, 100), -50);
assert.strictEqual(c.variacion(10, 0), null);
assert.strictEqual(c.variacion(10, null), null);
assert.strictEqual(c.variacion(-20, -10), -100);

// Ventana previa: 180 días antes del período, sin pasar del corte.
assert.deepStrictEqual(c.ventanaPrevia("2026-12-01", "2026-04-01"), { desde: "2026-06-04", hasta: "2026-11-30" });
assert.deepStrictEqual(c.ventanaPrevia("2026-06-01", "2026-04-01"), { desde: "2026-04-01", hasta: "2026-05-31" });
assert.strictEqual(c.ventanaPrevia("2026-04-01", "2026-04-01"), null);
assert.strictEqual(c.diasEntreDias("2026-11-30", "2026-12-17"), 17);

// Clientes.
const l = (x) => ({ facturaId: 1, fecha: "2026-12-05", notaCredito: false, companyId: 9, clienteId: 1, cliente: "A", vendedorId: 5, vendedor: "Ana", marca: "HP", cantidad: 1, ingreso: 100, ...x });
const periodo = { desde: "2026-12-01", hasta: "2026-12-17" };
const previa = { desde: "2026-06-04", hasta: "2026-11-30" };
const r = c.resumirClientes([
  // A: compró antes y ahora (no es nuevo), dos facturas y una nota de crédito.
  l({}),
  l({ facturaId: 2, ingreso: 50, marca: "ACER", fecha: "2026-12-10", companyId: 10 }),
  l({ facturaId: 3, notaCredito: true, ingreso: -30, cantidad: -1 }),
  l({ facturaId: 10, fecha: "2026-10-01", ingreso: 80 }),
  // B: nuevo, vendido por Luis.
  l({ facturaId: 4, clienteId: 2, cliente: "B", vendedorId: 6, vendedor: "Luis", ingreso: 300 }),
  // C: compraba y no volvió (lo atendía Luis).
  l({ facturaId: 11, clienteId: 3, cliente: "C", vendedorId: 6, vendedor: "Luis", fecha: "2026-11-02", ingreso: 500 }),
  l({ facturaId: 12, clienteId: 3, cliente: "C", vendedorId: 6, vendedor: "Luis", fecha: "2026-09-02", ingreso: 200 }),
  // D: solo una nota de crédito en el período: no compró y sí "dejó".
  l({ facturaId: 13, clienteId: 4, cliente: "D", fecha: "2026-08-01", ingreso: 90 }),
  l({ facturaId: 14, clienteId: 4, cliente: "D", notaCredito: true, ingreso: -10, cantidad: -1 }),
  // Fuera de las dos ventanas: no cuenta.
  l({ facturaId: 15, clienteId: 9, cliente: "Z", fecha: "2026-01-01", ingreso: 999 }),
], periodo, previa);

assert.deepStrictEqual(r.clientes.map((x) => x.cliente), ["B", "A"]);
const a = r.clientes.find((x) => x.cliente === "A");
assert.strictEqual(a.facturado, 120);
assert.strictEqual(a.compras, 2);
assert.strictEqual(a.unidades, 1);
assert.deepStrictEqual(a.marcas, ["HP", "ACER"]);
assert.deepStrictEqual(a.sedes, [9, 10]);
assert.strictEqual(a.ultimaCompra, "2026-12-10");
assert.strictEqual(a.nuevo, false);
assert.strictEqual(r.clientes.find((x) => x.cliente === "B").nuevo, true);

assert.deepStrictEqual(r.dejaron.map((x) => x.cliente), ["C", "D"]);
const cc = r.dejaron[0];
assert.strictEqual(cc.facturadoPrevio, 700);
assert.strictEqual(cc.ultimaCompra, "2026-11-02");
assert.strictEqual(cc.diasSinComprar, 45);
assert.strictEqual(cc.vendedor, "Luis");

const luis = r.vendedores.find((x) => x.vendedor === "Luis");
assert.strictEqual(luis.facturado, 300);
assert.strictEqual(luis.clientesPerdidos, 1);
const ana = r.vendedores.find((x) => x.vendedor === "Ana");
assert.strictEqual(ana.facturado, 110); // 100 + 50 − 30 − 10
assert.strictEqual(ana.clientes, 1);
assert.strictEqual(ana.clientesPerdidos, 1);
assert.strictEqual(r.totales.facturado, 410);
assert.strictEqual(r.totales.nuevos, 1);
assert.strictEqual(r.totales.dejaron, 2);
assert.strictEqual(r.totales.facturadoPerdido, 790); // C 700 + D 90 (su nota de crédito cae en el período)

// Sin ventana previa nadie es nuevo ni "dejó".
const sin = c.resumirClientes([l({})], periodo, null);
assert.strictEqual(sin.clientes[0].nuevo, false);
assert.strictEqual(sin.dejaron.length, 0);

// Sedes (lib/gerente-marca/tipos.ts): cada uno ve las de su país; el SuperAdmin, las tres.
const jsT = ts.transpileModule(fs.readFileSync(path.join(__dirname, "..", "lib/gerente-marca/tipos.ts"), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const mt = { exports: {} };
const req = (x) => (x === "@/lib/auth/marketingElectro" ? { ROL_MARKETING_ELECTRO: "marketing y electrodomesticos" } : require(x));
new Function("require", "module", "exports", jsT)(req, mt, mt.exports);
const t = mt.exports;
assert.deepStrictEqual(t.sedesDeSesion("superAdmin", null), [9, 10, 7]);
assert.deepStrictEqual(t.sedesDeSesion("marketing y electrodomesticos", 9), [9, 10, 7]);
assert.deepStrictEqual(t.sedesDeSesion("seller", 7), [7]);
assert.deepStrictEqual(t.sedesDeSesion("seller", "7"), [7]);
assert.deepStrictEqual(t.sedesDeSesion("gerente de marca", 9), [9, 10]);
assert.deepStrictEqual(t.sedesDeSesion("gerente de marca", null), [9, 10]);
// "ambas" = Venezuela; quien es de Panamá ve Panamá; una sede ajena, nada.
assert.deepStrictEqual(t.sedesElegidas([9, 10, 7], "ambas"), [9, 10]);
assert.deepStrictEqual(t.sedesElegidas([9, 10, 7], "7"), [7]);
assert.deepStrictEqual(t.sedesElegidas([7], "ambas"), [7]);
assert.deepStrictEqual(t.sedesElegidas([7], null), [7]);
assert.deepStrictEqual(t.sedesElegidas([7], "9"), []);
assert.deepStrictEqual(t.sedesElegidas([9, 10], "7"), []);
assert.strictEqual(t.nombreSedes([9, 10]), "Valencia y Caracas");
assert.strictEqual(t.nombreSedes([7]), "Panamá");
assert.strictEqual(t.esRolVendedor("Seller"), true);

console.log("check-gerente-marca: ok");
