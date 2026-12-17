// Chequeo del cruce de clientes Smartbit → Odoo (lib/semaforo-clientes/empateNombres.ts):
//   node scripts/check-smartbit-nombres.cjs
// Nombres inventados, con las diferencias vistas en Panamá (dic-2026).
const fs = require("fs");
const path = require("path");
const ts = require("typescript");
const assert = require("assert");

const js = ts.transpileModule(fs.readFileSync(path.join(__dirname, "..", "lib/semaforo-clientes/empateNombres.ts"), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const m = { exports: {} };
new Function("require", "module", "exports", js)(require, m, m.exports);
const { crearEmpate, clientesPorCodigo, esCodigoInterno } = m.exports;

const odoo = [
  [1, "OFICINA REAL  S A", "100100-1-300"],
  [2, "ANA MARIA PEREZ DIAZ (VARIEDADES EL SOL)", "8-700-100"],
  [3, "CASA DEL CABLE N°4", "100200-1-300"],
  [4, "CASA DEL CABLE N°5", "100201-1-300"],
  [5, "SERVICIO RAPIDO SUPPLIES S A", "100300-1-300"],
  [6, "PEDRO SOTO MENA RIOS", "8-900-2236DV06"],
  [7, "CENTRO MOVIL (TIENDA AZUL)", "100400-1-300"],
  [8, "IMPORTADORA NORTE (TIENDA AZUL)", "100500-1-300"],
  [9, "NC ELECTRONICS INC", "100600-1-300"],
  [10, "INVERSIONES VALENCIA, C.A.", "J-12345678-9"],
].map(([id, nombre, rif]) => ({ id, nombre, rif }));
const e = crearEmpate(odoo);
const nombre = (n) => e("1234", n);

assert(esCodigoInterno("987") && esCodigoInterno("01234") && !esCodigoInterno("J-12345678-9") && !esCodigoInterno("8-700-100"));

// Con RIF o RUC manda el RIF, nunca el nombre; el DV puede faltar en un lado.
assert.strictEqual(e("J-12345678-9", "OTRO NOMBRE"), 10);
assert.strictEqual(e("8-900-2236", "x"), 6);
assert.strictEqual(e("8-700-100DV84", "x"), 2);
assert.strictEqual(e("J-99999999-9", "INVERSIONES VALENCIA"), null);

assert.strictEqual(nombre("OFICINA REAL, S.A."), 1);
assert.strictEqual(nombre("OFICINA REAL S,A"), 1);
assert.strictEqual(nombre("VARIEDADES EL SOL / ANA MARIA PEREZ DIAZ"), 2); // otro orden
assert.strictEqual(nombre("Variedades el Sol"), 2); // solo el negocio
assert.strictEqual(nombre("ANA MARIA PEREZ DIAZ"), 2); // solo la persona
assert.strictEqual(nombre("ELECTRONICA LUZ PEDRO SOTO MENA RIOS"), 6); // sin paréntesis
assert.strictEqual(nombre("SERVICIO RAPIDO SUPLIES, S.A."), 5); // una letra

// Lo dudoso no se empata.
assert.strictEqual(nombre("TIENDA AZUL"), null); // dos clientes con ese negocio
assert.strictEqual(nombre("CASA DEL CABLE"), null); // dos sucursales
assert.strictEqual(nombre("CASA DEL CABLE N°6"), null); // otra sucursal
assert.strictEqual(nombre("ARC ELECTRONICS"), null);
assert.strictEqual(nombre("S.A."), null);
assert.strictEqual(nombre(""), null);

// Un código que cambió de nombre: el más reciente que se reconozca.
const c = clientesPorCodigo(odoo, [
  { codigo: "10", nombre: "OFICINA REAL", dia: "2025-07-01" },
  { codigo: "10", nombre: "ANA MARIA PEREZ DIAZ", dia: "2026-02-01" },
  { codigo: "11", nombre: "OFICINA REAL", dia: "2025-07-01" },
  { codigo: "11", nombre: "ALGO QUE NO ESTA", dia: "2026-02-01" },
  { codigo: "12", nombre: "ALGO QUE NO ESTA", dia: "2026-02-01" },
]);
assert.deepStrictEqual([...c], [["10", 2], ["11", 1]]);

console.log("ok: check-smartbit-nombres");
