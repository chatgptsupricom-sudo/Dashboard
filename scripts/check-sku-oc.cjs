// Chequeo del cruce de SKU del packing list con la OC de Odoo:
//   node scripts/check-sku-oc.cjs
// Transpila lib/recepcion/skuOc.ts con TypeScript (no usa la base ni Odoo).
const fs = require("fs");
const path = require("path");
const ts = require("typescript");
const assert = require("assert");

const fuente = fs.readFileSync(path.join(__dirname, "..", "lib/recepcion/skuOc.ts"), "utf8");
const js = ts.transpileModule(fuente, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
const m = { exports: {} };
new Function("require", "module", "exports", js)(require, m, m.exports);
const { diferenciasSku, lineasSinRenglon, mensajeDiferencias, normalizarSku } = m.exports;

const oc = [
  { product_id: 1, codigo: "PEL10USGYID10", producto: "ANKER POWER BANK 10K", pedido: 100, pendiente: 100 },
  { product_id: 2, codigo: "MFCL5715DW", producto: "BROTHER MFC-L5715DW MULTIFUNCIONAL", pedido: 10, pendiente: 10 },
  { product_id: 3, codigo: "CP3724", producto: "DELL CABLE CP3724", pedido: 5, pendiente: 5 },
  { product_id: 4, codigo: "SCT-5170-SR", producto: "TECLADO SCT", pedido: 8, pendiente: 8 },
  { product_id: 5, codigo: null, producto: "SIN CODIGO EN ODOO", pedido: 1, pendiente: 1 },
];

// Todo igual (con espacios y minusculas): sin diferencias.
assert.deepStrictEqual(
  diferenciasSku([{ codigo: " pel10usgyid10 ", producto: "x" }, { codigo: "SCT-5170-SR", producto: "y" }], oc),
  [],
);

// Mismo codigo con guiones / prefijo de marca: distinto, pero se propone el de la OC.
let d = diferenciasSku(
  [
    { codigo: "P-EL10-US-GY-ID-10", producto: "Power bank" },
    { codigo: "DELL:CP3724", producto: "Cable" },
  ],
  oc,
);
assert.strictEqual(d.length, 2);
assert.strictEqual(d[0].propuesta, "PEL10USGYID10");
assert.strictEqual(d[1].propuesta, "CP3724");
assert.strictEqual(d[0].motivo, "no_esta");

// Los guiones importan: SCT5170SR no es SCT-5170-SR, pero se propone.
d = diferenciasSku([{ codigo: "SCT5170SR", producto: "Teclado" }], oc);
assert.strictEqual(d.length, 1);
assert.strictEqual(d[0].propuesta, "SCT-5170-SR");

// Sin codigo, con el modelo en la descripcion.
d = diferenciasSku([{ codigo: "", producto: "Mono Laser All-in-ONE MFC-L5715DW" }], oc);
assert.strictEqual(d.length, 1);
assert.strictEqual(d[0].motivo, "sin_codigo");
assert.strictEqual(d[0].propuesta, "MFCL5715DW");

// Codigo del proveedor que no se parece a nada: sin propuesta si hay varios libres.
d = diferenciasSku(
  [
    { codigo: "PEL10USGYID10", producto: "ok" },
    { codigo: "ZZ-999", producto: "Algo raro" },
  ],
  oc,
);
assert.strictEqual(d.length, 1);
assert.strictEqual(d[0].indice, 1);
assert.strictEqual(d[0].propuesta, null);

// Por descarte: un solo renglon distinto y un solo producto de la OC libre.
const oc2 = oc.slice(0, 2);
d = diferenciasSku(
  [
    { codigo: "PEL10USGYID10", producto: "ok" },
    { codigo: "ZZ-999", producto: "Algo raro" },
  ],
  oc2,
);
assert.strictEqual(d[0].propuesta, "MFCL5715DW");

// La Factura Especial entera no cuenta.
assert.deepStrictEqual(diferenciasSku([{ codigo: "INV-XX", producto: "Caracas", especial: true }], oc), []);

// El producto de la OC sin codigo nunca se propone.
d = diferenciasSku([{ codigo: "", producto: "SIN CODIGO EN ODOO" }], [oc[4]]);
assert.strictEqual(d.length, 1);
assert.strictEqual(d[0].propuesta, null);

// Productos de la OC que no vienen en el packing list.
assert.deepStrictEqual(
  lineasSinRenglon([{ codigo: "CP3724", producto: "x" }], oc.slice(0, 3)).map((l) => l.product_id),
  [1, 2],
);

assert.strictEqual(normalizarSku(" ab c "), "ABC");
assert.match(mensajeDiferencias([{ indice: 0, codigo: "ZZ-999", producto: "x", propuesta: null, motivo: "no_esta" }], "P00123"), /P00123.*ZZ-999/);


console.log("check-sku-oc: ok");
