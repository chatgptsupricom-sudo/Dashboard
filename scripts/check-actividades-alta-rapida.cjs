// Chequeo de la alta rápida y de los cambios de estado de Actividades:
//   node scripts/check-actividades-alta-rapida.cjs
// Transpila lib/actividades/{tipos,altaRapida}.ts con TypeScript (no usa la base).
const fs = require("fs");
const path = require("path");
const ts = require("typescript");
const assert = require("assert");

const cache = {};
function cargar(rel) {
  if (cache[rel]) return cache[rel];
  const fuente = fs.readFileSync(path.join(__dirname, "..", "lib/actividades", rel + ".ts"), "utf8");
  const js = ts.transpileModule(fuente, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const m = { exports: {} };
  cache[rel] = m.exports;
  const req = (r) => (r.startsWith("./") ? cargar(r.slice(2)) : require(r));
  new Function("require", "module", "exports", js)(req, m, m.exports);
  return (cache[rel] = m.exports);
}
const { transicion, asignadaPorOtro, normalizarEstado, normalizarEtiquetas, buscarPersonas } = cargar("tipos");
const { interpretarAlta } = cargar("altaRapida");

// --- Buscador de personas ---
const gente = [
  { id: 1, name: "Ana Pérez", email: "ana@x", role: "Vendedor", cids: 9 },
  { id: 2, name: "José Romero", email: "jose@x", role: "Compras", cids: 10 },
  { id: 3, name: "Romina Díaz", email: "romina@x", role: "RMA", cids: 10 },
  { id: 4, name: "Luis Soto", email: "ventas@x", role: "SuperAdmin", cids: null },
];
const ids = (q) => buscarPersonas(q, gente).flatMap(([, l]) => l.map((p) => p.id));
assert.deepStrictEqual(buscarPersonas("", gente).map(([s]) => s), ["Caracas", "Sin sede", "Valencia"]);
assert.deepStrictEqual(ids("perez"), [1]); // sin acentos
assert.deepStrictEqual(ids("romero jose"), [2]); // en cualquier orden
assert.deepStrictEqual(ids("caracas rma"), [3]); // sede y rol
assert.deepStrictEqual(ids("ventas"), [4]); // correo
assert.deepStrictEqual(ids("zzz"), []);

// --- Alta rápida (2026-12-01 es martes) ---
const hoy = "2026-12-01";
const personas = [
  { id: 1, name: "Pedro Pérez" },
  { id: 2, name: "María José Gómez" },
  { id: 3, name: "Mario Ruiz" },
];
let r = interpretarAlta("Llamar a Canon mañana @Pedro #Ventas !alta", hoy, personas);
assert.strictEqual(r.titulo, "Llamar a Canon");
assert.strictEqual(r.responsableId, 1);
assert.deepStrictEqual(r.etiquetas, ["ventas"]);
assert.strictEqual(r.prioridad, "alta");
assert.strictEqual(r.vence, "2026-12-02");
assert.deepStrictEqual(r.avisos, []);

r = interpretarAlta("Revisar @mari", hoy, personas); // ambiguo
assert.strictEqual(r.responsableId, null);
assert.strictEqual(r.titulo, "Revisar @mari");
assert.strictEqual(r.avisos.length, 1);

r = interpretarAlta("Revisar @maria_jose hoy", hoy, personas);
assert.strictEqual(r.responsableId, 2);
assert.strictEqual(r.vence, hoy);

r = interpretarAlta("Algo @nadie", hoy, personas);
assert.strictEqual(r.responsableId, null);
assert.match(r.avisos[0], /No encontré/);

assert.strictEqual(interpretarAlta("x martes", hoy, []).vence, "2026-12-08"); // hoy es martes: la próxima semana
assert.strictEqual(interpretarAlta("x viernes", hoy, []).vence, "2026-12-04");
assert.strictEqual(interpretarAlta("x miércoles", hoy, []).vence, "2026-12-02");
assert.strictEqual(interpretarAlta("x 15/12", hoy, []).vence, "2026-12-15");
assert.strictEqual(interpretarAlta("x 15/11", hoy, []).vence, "2027-11-15");
assert.strictEqual(interpretarAlta("x 1/12", hoy, []).vence, "2026-12-01");
assert.strictEqual(interpretarAlta("x 31/02", hoy, []).vence, null);
assert.strictEqual(interpretarAlta("x !urgente", hoy, []).prioridad, "alta");
assert.strictEqual(interpretarAlta("x !Baja", hoy, []).prioridad, "baja");
assert.strictEqual(interpretarAlta("x !rara", hoy, []).titulo, "x !rara");
r = interpretarAlta("hoy y mañana", hoy, []);
assert.strictEqual(r.vence, hoy);
assert.strictEqual(r.titulo, "y mañana");

// --- Etiquetas ---
assert.deepStrictEqual(normalizarEtiquetas('["#Ventas","ventas"," Mi tag "]'), ["ventas", "mi-tag"]);
assert.strictEqual(normalizarEtiquetas(Array.from({ length: 15 }, (_, i) => "t" + i)).length, 10);
assert.deepStrictEqual(normalizarEtiquetas(null), []);

// --- Estados ---
assert.strictEqual(normalizarEstado("en revisión"), "review");
assert.strictEqual(normalizarEstado("bloqueada"), "blocked");
assert.strictEqual(normalizarEstado("culminada"), "culminated");
assert.strictEqual(asignadaPorOtro({ user_id: 5, assigned_by_id: 7, assigned_by: "X" }), true);
assert.strictEqual(asignadaPorOtro({ user_id: 5, assigned_by_id: 5, assigned_by: "X" }), false);
assert.strictEqual(asignadaPorOtro({ user_id: 5, assigned_by_id: null, assigned_by: "Ana" }), true);
assert.strictEqual(asignadaPorOtro({ user_id: 5, assigned_by_id: null, assigned_by: null }), false);

const dueno = { asignadaPorOtro: true, revisa: false };
const jefe = { asignadaPorOtro: true, revisa: true };
assert.deepStrictEqual(transicion("in-progress", "culminated", dueno), { estado: "review", tipo: "estado" });
assert.deepStrictEqual(transicion("pending", "culminated", { asignadaPorOtro: false, revisa: false }), { estado: "culminated", tipo: "estado" });
assert.deepStrictEqual(transicion("in-progress", "culminated", jefe), { estado: "culminated", tipo: "estado" });
assert.ok("error" in transicion("review", "culminated", dueno));
assert.deepStrictEqual(transicion("review", "culminated", jefe), { estado: "culminated", tipo: "aprobada" });
assert.ok("error" in transicion("review", "in-progress", jefe)); // devolver pide comentario
assert.deepStrictEqual(transicion("review", "in-progress", { ...jefe, motivo: "Falta el anexo" }), { estado: "in-progress", tipo: "devuelta" });
assert.ok("error" in transicion("pending", "blocked", dueno)); // sin motivo
assert.deepStrictEqual(transicion("in-progress", "blocked", { ...dueno, motivo: "Espero al proveedor" }), { estado: "blocked", tipo: "bloqueo" });
assert.ok("error" in transicion("culminated", "blocked", { ...dueno, motivo: "x" }));
assert.deepStrictEqual(transicion("blocked", "pending", { ...dueno, estadoAntesBloqueo: "in-progress" }), { estado: "in-progress", tipo: "bloqueo" });
assert.deepStrictEqual(transicion("blocked", "culminated", { ...dueno, estadoAntesBloqueo: null }), { estado: "pending", tipo: "bloqueo" });
assert.deepStrictEqual(transicion("culminated", "in-progress", dueno), { estado: "in-progress", tipo: "estado" });
assert.ok("error" in transicion("pending", "review", { asignadaPorOtro: false, revisa: false }));
assert.deepStrictEqual(transicion("pending", "pending", dueno), { estado: "pending", tipo: null });

console.log("Actividades: alta rápida y estados OK");
