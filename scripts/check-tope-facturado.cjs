// Chequeo: no se registran más unidades que las facturadas (ticket #15), ni en servicio técnico ni en notas de crédito:
//   node scripts/check-tope-facturado.cjs
const fs = require("fs");
const path = require("path");
const ts = require("typescript");
const assert = require("assert");

const cargar = (archivo) => {
  const fuente = fs.readFileSync(path.join(__dirname, "..", archivo), "utf8");
  const js = ts.transpileModule(fuente, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const m = { exports: {} };
  new Function("require", "module", "exports", js)(require, m, m.exports);
  return m.exports;
};
const { marcarUnidades, pideDeMas, textoTope } = cargar("lib/servicio-tecnico/unidades.ts");
const { repartirDisponible, textoExcede } = cargar("lib/notas-credito/tipos.ts");

const item = (x = {}) => ({
  producto_id: 1, codigo: "MOUSE-1", nombre: "Mouse", serial: "", cantidad: 1, ya_reportado: false, rma_case_number: null,
  unidades_facturadas: 0, unidades_disponibles: 0, agotado: false, ...x,
});
const caso = (x = {}) => ({ serial: "", productoId: 1, codigo: "", caso: "0100", estado: "por_llegar", despachado: false, mismaSede: true, ...x });
const cruzar = (items, casos) => (marcarUnidades(items, casos), items);

// ── Servicio técnico ──
let [a] = cruzar([item()], []);
assert.deepStrictEqual([a.agotado, a.unidades_facturadas, a.unidades_disponibles, a.ya_reportado], [false, 1, 1, false]);
assert.strictEqual(pideDeMas([a]), null);
// 1 facturada y 1 caso abierto: no hay segunda.
[a] = cruzar([item()], [caso()]);
assert.ok(a.agotado && a.ya_reportado);
assert.strictEqual(pideDeMas([a]), a);
assert.ok(/supera las unidades disponibles.*1 unidad y ya está en el caso 0100\.$/.test(textoTope(a)));
// 3 facturadas y 1 caso: quedan 2; con 3 casos, ninguna.
[a] = cruzar([item({ cantidad: 3 })], [caso()]);
assert.deepStrictEqual([a.agotado, a.unidades_disponibles, pideDeMas([a])], [false, 2, null]);
[a] = cruzar([item({ cantidad: 3 })], [caso(), caso({ caso: "0101" }), caso({ caso: "0102" })]);
assert.deepStrictEqual([a.agotado, a.rma_case_number], [true, "0102"]);
assert.ok(/facturaron 3 unidades y ya están en casos de RMA, el último 0102\.$/.test(textoTope(a)));
// Reparada o devuelta: se puede volver a reportar (avisando). Con nota de crédito, no, aunque haya salido.
for (const c of [{ estado: "reparado" }, { estado: "no_procesado" }, { estado: "en_diagnostico", despachado: true }]) {
  [a] = cruzar([item()], [caso(c)]);
  assert.deepStrictEqual([a.agotado, a.ya_reportado], [false, true]);
}
for (const c of [{ estado: "nota_credito" }, { estado: "nota_credito", despachado: true }, { estado: "nc_revision" }, { estado: "reingresado" }]) {
  assert.ok(cruzar([item()], [caso(c)])[0].agotado);
}
// El caso interno solo trae el código; un serial escrito a mano que no es de la factura también ocupa.
assert.ok(cruzar([item()], [caso({ productoId: null, codigo: "mouse-1 " })])[0].agotado);
assert.ok(cruzar([item()], [caso({ serial: "ETIQUETA9" })])[0].agotado);
// Otro producto, u otra sede con el mismo número de factura, no ocupan.
assert.ok(!cruzar([item()], [caso({ productoId: 2, codigo: "OTRO" })])[0].agotado);
assert.ok(!cruzar([item()], [caso({ mismaSede: false })])[0].agotado);
// Sin id ni código no se confunden dos productos.
assert.ok(!cruzar([item({ producto_id: 0, codigo: "" })], [caso({ productoId: null })])[0].agotado);
// Con serial: cada unidad por su serial, sin tope; y su caso no le quita unidad a la que no tiene serial.
let [s1, s2, sin] = cruzar([item({ serial: "S1" }), item({ serial: "S2" }), item()], [caso({ serial: "S1" })]);
assert.deepStrictEqual([s1.ya_reportado, s1.agotado, s2.ya_reportado, sin.agotado, sin.unidades_disponibles], [true, false, false, false, 1]);
assert.strictEqual(pideDeMas([s1, s2, sin]), null);
// Dos líneas del mismo producto en un envío: no más de las que quedan entre las dos.
let [l1, l2] = cruzar([item(), item()], [caso()]);
assert.deepStrictEqual([l1.unidades_facturadas, l1.unidades_disponibles, l1.agotado], [2, 1, false]);
assert.strictEqual(pideDeMas([l1]), null);
assert.strictEqual(pideDeMas([l1, l2]), l1);
assert.ok(/facturaron 2 unidades y queda 1 sin reportar\.$/.test(textoTope(l1)));

// ── Notas de crédito ──
const L = [{ id: 10, productId: 1, cantidad: 2 }, { id: 11, productId: 1, cantidad: 1 }, { id: 12, productId: 2, cantidad: 5 }, { id: 13, productId: null, cantidad: 1 }];
const reparto = (linea, producto) => [...repartirDisponible(L, new Map(linea), new Map(producto)).values()];
assert.deepStrictEqual(reparto([], []), [2, 1, 5, 1]);
assert.deepStrictEqual(reparto([[12, 4]], [[1, 1]]), [1, 1, 1, 1]);
// Lo reservado por línea y por producto no se pisa: 3 facturadas − 2 − 1 = 0.
assert.deepStrictEqual(reparto([[10, 2]], [[1, 1]]), [0, 0, 5, 1]);
assert.deepStrictEqual(reparto([[12, 9]], [[1, 9]]), [0, 0, 0, 1]);
assert.ok(textoExcede({ producto: "Mouse", cantidad: 1, disponible: 1 }).includes("supera las unidades disponibles en la factura"));

console.log("OK check-tope-facturado");
