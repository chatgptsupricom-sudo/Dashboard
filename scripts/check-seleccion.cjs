// Chequeo de los pasos de Selección de personal (lib/seleccion/tipos.ts) y
// de la carga de CV (lib/seleccion/cvTipos.ts):
//   node scripts/check-seleccion.cjs
const fs = require("fs");
const path = require("path");
const ts = require("typescript");
const assert = require("assert");

function cargar(rel) {
  const fuente = fs.readFileSync(path.join(__dirname, "..", rel), "utf8");
  const js = ts.transpileModule(fuente, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const m = { exports: {} };
  new Function("require", "module", "exports", js)(require, m, m.exports);
  return m.exports;
}
const t = cargar("lib/seleccion/tipos.ts");
const cv = cargar("lib/seleccion/cvTipos.ts");

const base = {
  id: 1, requisicion_id: 1, nombre: "X", telefono: "", correo: "", fuente: "",
  filtrado: null, sondeo: null, entrevista_rrhh_fecha: null, entrevista_rrhh: null, evaluacion: null,
  evaluacion_puntaje: "", entrevista_tecnica_fecha: null, entrevista_tecnica: null, entrevista_tecnica_concepto: "",
  motivo_no_elegible: "", referencias: null, referencias_nota: "", terna: null, oferta: null, examenes: null,
  estatus: "en_proceso", fecha_ingreso: null, notas: "", updated_by: null, updated_at: null, cv_id: null,
};
const c = (x) => ({ ...base, ...x });

// Orden de los cinco pasos.
assert.deepStrictEqual(t.PASOS.map((p) => p.clave), ["filtrado", "evaluacion", "sondeo", "entrevista_rrhh", "entrevista_tecnica"]);

// Recién agregado: elegible, en el paso 1.
let s = t.situacion(c({}));
assert.strictEqual(s.registro, "elegible");
assert.strictEqual(s.avance, 0);
assert.strictEqual(s.texto, "Elegible · en paso 1");

// Pasa el filtrado y la psicotécnica: le toca el sondeo.
s = t.situacion(c({ filtrado: "elegible", evaluacion: "favorable" }));
assert.strictEqual(s.avance, 2);
assert.strictEqual(s.texto, "Elegible · en paso 3");

// No elegible en el sondeo, aunque el estatus siga en proceso.
s = t.situacion(c({ filtrado: "elegible", evaluacion: "favorable", sondeo: "no_cumple" }));
assert.strictEqual(s.registro, "no_elegible");
assert.strictEqual(s.donde, "Paso 3: Sondeo");

// Sondeo "pendiente" no es ni elegible ni no elegible.
s = t.situacion(c({ filtrado: "elegible", evaluacion: "favorable", sondeo: "pendiente" }));
assert.strictEqual(s.registro, "elegible");
assert.strictEqual(s.avance, 2);

// Candidato de antes: sin filtrado, sondeo antes que la psicotécnica.
s = t.situacion(c({ sondeo: "cumple", entrevista_rrhh: "apto" }));
assert.strictEqual(s.avance, 4, "sin filtrado ni psicotécnica, con pasos posteriores: cuentan como pasados");
assert.strictEqual(s.texto, "Elegible · en paso 5");

// Los cinco pasos: Contratable, con lo que le falta.
const cinco = { filtrado: "elegible", evaluacion: "favorable", sondeo: "cumple", entrevista_rrhh: "apto", entrevista_tecnica: "apto" };
s = t.situacion(c(cinco));
assert.strictEqual(s.registro, "contratable");
assert.deepStrictEqual(s.falta, ["referencias", "oferta", "exámenes"]);
s = t.situacion(c({ ...cinco, referencias: "verificado", oferta: "aceptada", examenes: "apto" }));
assert.deepStrictEqual(s.falta, []);
s = t.situacion(c({ ...cinco, oferta: "rechazada" }));
assert.strictEqual(s.registro, "no_elegible");
assert.strictEqual(s.donde, "Contratables: oferta salarial");

// Contratado y banco mandan.
assert.strictEqual(t.situacion(c({ ...cinco, estatus: "contratado", fecha_ingreso: "2026-12-01" })).registro, "contratado");
assert.strictEqual(t.situacion(c({ estatus: "banco_elegibles" })).registro, "banco");
assert.strictEqual(t.situacion(c({ estatus: "descalificado" })).registro, "no_elegible");

// esNoElegible
assert.strictEqual(t.esNoElegible("sondeo", "no_cumple"), true);
assert.strictEqual(t.esNoElegible("sondeo", "pendiente"), false);
assert.strictEqual(t.esNoElegible("entrevista_tecnica", "no_apto"), true);
assert.strictEqual(t.esNoElegible("examenes", "no_apto"), false);

// Indicadores: embudo y registros.
const reqs = [{ id: 1, codigo: "REQ", fecha_recepcion: "2026-12-01", unidad_solicitante: "Ventas", cargo: "V", sede: 9, vacantes: 1, meta_dias: 30, estado: "abierta", notas: "", created_by: null, created_at: null }];
const cands = [
  c({ id: 1 }),
  c({ id: 2, filtrado: "no_elegible", estatus: "descalificado" }),
  c({ id: 3, ...cinco }),
  c({ id: 4, ...cinco, estatus: "contratado", fecha_ingreso: "2026-12-10" }),
];
const ind = t.indicadores(reqs, cands, "2026-12-11");
assert.deepStrictEqual(ind.porRegistro, { elegible: 1, no_elegible: 1, contratable: 1, contratado: 1, banco: 0 });
assert.deepStrictEqual(ind.embudo.map((e) => e.cantidad), [4, 2, 2, 2, 2, 2, 1]);
assert.deepStrictEqual(ind.noElegiblesPorPaso, [{ donde: "Paso 1: Filtrado inicial", cantidad: 1 }]);

// ------------------------------------------------------------ carga de CV
assert.strictEqual(cv.nombrePropio("JOSÉ DE LA ROSA"), "José de la Rosa");
assert.strictEqual(cv.nombrePropio("María Pérez"), "María Pérez");
assert.strictEqual(cv.nombreDesdeArchivo("CV_jose-rodriguez (2).pdf"), "Jose Rodriguez");
assert.strictEqual(cv.nombreDesdeArchivo("Hoja de vida MARIA PEREZ 2026.pdf"), "Maria Perez");
let l = cv.limpiarLectura({ es_cv: true, nombre: "ANA GÓMEZ", telefono: " 0414-123 4567 ", correo: "MAILTO:Ana@Gmail.com", cedula: "", ciudad: "Valencia", resumen: "3 años en ventas" });
assert.strictEqual(l.nombre, "Ana Gómez");
assert.strictEqual(l.correo, "ana@gmail.com");
assert.strictEqual(l.telefono, "0414-123 4567");
assert.strictEqual(cv.limpiarLectura({ correo: "no tiene" }).correo, "");
assert.strictEqual(cv.notasDeCV(l), "Ciudad: Valencia\nDel CV: 3 años en ventas");
assert.strictEqual(cv.notasDeCV({ cedula: "", ciudad: "", resumen: "" }), "");
assert.strictEqual(cv.esPdf(Buffer.from("%PDF-1.7 ...")), true);
assert.strictEqual(cv.esPdf(Buffer.from("PK\x03\x04")), false);
const ya = [{ nombre: "Ana Gómez", telefono: "+58 414 1234567", correo: "otra@x.com" }];
assert.ok(cv.yaEsta({ nombre: "X", telefono: "0414-1234567", correo: "" }, ya), "mismo celular con y sin +58");
assert.ok(cv.yaEsta({ nombre: "ana gomez", telefono: "", correo: "" }, ya), "mismo nombre sin acentos");
assert.ok(cv.yaEsta({ nombre: "Pedro", telefono: "", correo: "OTRA@x.com" }, ya), "mismo correo");
assert.strictEqual(cv.yaEsta({ nombre: "Ana", telefono: "123", correo: "" }, ya), null, "un solo nombre o teléfono corto no cuentan");

console.log("check-seleccion: ok");
