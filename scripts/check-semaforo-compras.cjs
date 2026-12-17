// Chequeo de «Marcas y productos» del Semáforo de clientes (lib/semaforo-clientes/compras.ts):
//   node scripts/check-semaforo-compras.cjs
const fs = require("fs");
const path = require("path");
const ts = require("typescript");
const assert = require("assert");

const js = ts.transpileModule(fs.readFileSync(path.join(__dirname, "..", "lib/semaforo-clientes/compras.ts"), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const m = { exports: {} };
new Function("require", "module", "exports", js)(require, m, m.exports);
const { diasConCompra, medianaEntre, estadoCompra, resumirCompras } = m.exports;

const mov = (dia, unidades, monto, o = {}) => ({ clienteId: 1, producto: "10", dia, unidades, monto, devolucion: false, ...o });
const nc = (dia, unidades, monto, o = {}) => mov(dia, unidades, monto, { devolucion: true, ...o });

// Una devolución completa borra la compra más reciente, no la de antes.
assert.deepStrictEqual(diasConCompra([mov("2026-08-01", 5, 50), mov("2026-10-01", 2, 20), nc("2026-10-05", 2, 20)]), ["2026-08-01"]);
// Parcial: la compra sigue.
assert.deepStrictEqual(diasConCompra([mov("2026-10-01", 5, 50), nc("2026-10-05", 2, 20)]), ["2026-10-01"]);
// Más de lo último: sigue con la anterior.
assert.deepStrictEqual(diasConCompra([mov("2026-08-01", 5, 50), mov("2026-10-01", 2, 20), nc("2026-10-05", 7, 70)]), []);
// Una NC de antes no toca una compra posterior.
assert.deepStrictEqual(diasConCompra([nc("2026-08-01", 2, 20), mov("2026-10-01", 2, 20)]), ["2026-10-01"]);
// Facturado, anulado y vuelto a facturar el mismo día.
assert.deepStrictEqual(diasConCompra([mov("2026-10-01", 2, 20), nc("2026-10-01", 2, 20), mov("2026-10-01", 2, 20)]), ["2026-10-01"]);
// Un ajuste de precio no es una devolución.
assert.deepStrictEqual(diasConCompra([mov("2026-10-01", 2, 20), nc("2026-10-05", 2, 3)]), ["2026-10-01"]);
// Regalado (monto 0) también es una compra.
assert.deepStrictEqual(diasConCompra([mov("2026-10-01", 1, 0)]), ["2026-10-01"]);

assert.strictEqual(medianaEntre(["2026-10-01"]), null);
assert.strictEqual(medianaEntre(["2026-10-01", "2026-10-11", "2026-11-10"]), 20);

const u = { factorAmarillo: 1.5, factorRojo: 2, diasMinimos: 21, minCompras: 3 };
assert.strictEqual(estadoCompra(300, null, 1, u), "pocas");
assert.strictEqual(estadoCompra(300, 30, 2, u), "pocas"); // con dos compras no hay ritmo
assert.strictEqual(estadoCompra(20, 3, 5, u), "al_dia"); // nunca antes de 21 días
assert.strictEqual(estadoCompra(30, 3, 5, u), "atrasado"); // ni «dejó» antes de 42
assert.strictEqual(estadoCompra(43, 3, 5, u), "dejo");
assert.strictEqual(estadoCompra(60, 40, 5, u), "al_dia");
assert.strictEqual(estadoCompra(61, 40, 5, u), "atrasado");
assert.strictEqual(estadoCompra(81, 40, 5, u), "dejo");

const info = new Map([
  ["10", { codigo: "A-1", nombre: "Tinta", marca: "CANON" }],
  ["11", { codigo: "A-2", nombre: "Tóner", marca: "CANON" }],
  ["12", { codigo: "B-1", nombre: "Mouse", marca: "HAVIT" }],
]);
const r = resumirCompras(
  [
    mov("2025-08-01", 10, 100), // fuera de los 12 meses: cuenta como compra, no en el monto
    mov("2026-09-01", 4, 40),
    nc("2026-09-03", 1, 10),
    mov("2026-12-10", 3, 90, { producto: "11" }),
    mov("2026-11-01", 1, 5, { producto: "12" }),
    nc("2026-11-02", 1, 5, { producto: "12" }), // lo devolvió: no sale
    mov("2026-12-01", 1, 7, { clienteId: 2 }),
    mov("2026-12-01", 1, 9, { clienteId: 2, producto: "99" }), // sin datos del producto
  ],
  info, "2026-12-17", u, 7,
);
const marca = (c, n) => r.marcas.find((x) => x.clienteId === c && x.marca === n);
assert.deepStrictEqual(marca(1, "CANON"), {
  companyId: 7, clienteId: 1, marca: "CANON", codigo: "", producto: "", ultimaCompra: "2026-12-10", dias: 7,
  frecuencia: 248, veces: 3, estado: "al_dia", unidades12m: 6, monto12m: 120,
});
assert.strictEqual(marca(1, "HAVIT"), undefined);
const tinta = r.productos.find((x) => x.clienteId === 1 && x.codigo === "A-1");
assert.deepStrictEqual([tinta.dias, tinta.veces, tinta.unidades12m, tinta.monto12m], [107, 2, 3, 30]);
assert.strictEqual(marca(2, "CANON").monto12m, 7);
assert.strictEqual(marca(2, "SIN MARCA").monto12m, 9);

console.log("Compras por marca y producto del Semáforo: OK");
