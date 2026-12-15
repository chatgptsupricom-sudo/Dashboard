// Chequeo de lib/tickets/tipos.ts (cola y permisos de los tickets de soporte):
//   node scripts/check-tickets.cjs
// Revisa también que sql/tickets_panel.sql tenga las mismas tablas que datos.ts.
const fs = require("fs");
const path = require("path");
const ts = require("typescript");
const assert = require("assert");

const leer = (a) => fs.readFileSync(path.join(__dirname, "..", a), "utf8");
const js = ts.transpileModule(leer("lib/tickets/tipos.ts"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const m = { exports: {} };
new Function("require", "module", "exports", js)(require, m, m.exports);
const t = m.exports;

const c = (id, prioridad) => ({ id, prioridad });

// Entra detrás de los de su prioridad y delante de los menos urgentes.
assert.deepStrictEqual(t.ubicarEnCola([], c(1, "baja")), [1]);
const cola = [c(1, "critica"), c(2, "alta"), c(3, "media"), c(4, "baja")];
assert.deepStrictEqual(t.ubicarEnCola(cola, c(9, "critica")), [1, 9, 2, 3, 4]);
assert.deepStrictEqual(t.ubicarEnCola(cola, c(9, "media")), [1, 2, 3, 9, 4]);
assert.deepStrictEqual(t.ubicarEnCola(cola, c(9, "baja")), [1, 2, 3, 4, 9]);

// Lo que Gabriel acomodó a mano (una baja de primera) conserva su lugar.
const aMano = [c(4, "baja"), c(2, "alta"), c(3, "media")];
assert.deepStrictEqual(t.ubicarEnCola(aMano, c(9, "media")), [4, 2, 3, 9]);
assert.deepStrictEqual(t.ubicarEnCola(aMano, c(9, "alta")), [4, 2, 9, 3]);

// Cambiar la prioridad lo recoloca sin repetirlo.
assert.deepStrictEqual(t.ubicarEnCola(cola, c(4, "critica")), [1, 4, 2, 3]);
assert.deepStrictEqual(t.ubicarEnCola(cola, c(1, "baja")), [2, 3, 4, 1]);

// Una crítica que Gabriel mandó al final no arrastra a las altas que entran.
const criticaAlFinal = [c(1, "alta"), c(2, "media"), c(3, "baja"), c(4, "critica")];
assert.deepStrictEqual(t.ubicarEnCola(criticaAlFinal, c(9, "alta")), [1, 9, 2, 3, 4]);

// Subir la prioridad nunca atrasa y bajarla nunca adelanta, sea cual sea la cola.
const P = ["critica", "alta", "media", "baja"];
for (let n = 0; n < 4 ** 4; n++) {
  const l = [0, 1, 2, 3].map((i) => c(i + 1, P[Math.floor(n / 4 ** i) % 4]));
  for (const x of l)
    for (const p of P) {
      const de = l.indexOf(x);
      const r = t.ubicarEnCola(l, c(x.id, p));
      const a = r.indexOf(x.id);
      assert.deepStrictEqual([...r].sort(), [1, 2, 3, 4]);
      if (P.indexOf(p) < P.indexOf(x.prioridad)) assert.ok(a <= de, JSON.stringify([l, x, p, r]));
      if (P.indexOf(p) > P.indexOf(x.prioridad)) assert.ok(a >= de, JSON.stringify([l, x, p, r]));
    }
}

// Mover delante de otro, al final, y lo que ya no está en la cola.
assert.deepStrictEqual(t.moverEnCola([1, 2, 3, 4], 4, 1), [4, 1, 2, 3]);
assert.deepStrictEqual(t.moverEnCola([1, 2, 3, 4], 1, 3), [2, 1, 3, 4]);
assert.deepStrictEqual(t.moverEnCola([1, 2, 3, 4], 2, null), [1, 3, 4, 2]);
assert.deepStrictEqual(t.moverEnCola([1, 2, 3], 2, 2), [1, 2, 3]);
assert.strictEqual(t.moverEnCola([1, 2, 3], 9, 1), null);
assert.strictEqual(t.moverEnCola([1, 2, 3], 1, 9), null);

// Solo Gabriel ordena; el SuperAdmin ve y configura, pero no ordena ni atiende.
const equipo = ["soporte@x.com"];
const gabriel = t.permisosDe(" Gabriel.Camacho@supricom.com ", "superAdmin", equipo);
assert.deepStrictEqual(gabriel, { ordena: true, atiende: false, gestiona: true, veTodo: true, configura: true });
assert.deepStrictEqual(t.permisosDe("otro@x.com", "superAdmin", equipo), { ordena: false, atiende: false, gestiona: false, veTodo: true, configura: true });
assert.deepStrictEqual(t.permisosDe("soporte@x.com", "compras", equipo), { ordena: false, atiende: true, gestiona: true, veTodo: true, configura: false });
assert.deepStrictEqual(t.permisosDe("v@x.com", "seller", equipo), { ordena: false, atiende: false, gestiona: false, veTodo: false, configura: false });
assert.strictEqual(t.permisosDe("", "seller", [""]).atiende, false);

// Validación.
const bien = { titulo: "No abre el reporte", descripcion: "Sale una pantalla en blanco", tipo: "falla", prioridad: "alta", seccion: "Ventas · Cuota" };
assert.deepStrictEqual(t.validarTicket(bien).ticket, bien);
for (const mal of [{ titulo: "no" }, { tipo: "toString" }, { prioridad: "urgente" }, { descripcion: "nada" }]) {
  assert.ok(t.validarTicket({ ...bien, ...mal }).error, JSON.stringify(mal));
}
assert.ok(t.validarTicket(null).error);

// Tiempos.
assert.strictEqual(t.textoMs(20_000), "un momento");
assert.strictEqual(t.textoMs(45 * 60_000), "45 min");
assert.strictEqual(t.textoMs(5 * 3600_000), "5 h");
assert.strictEqual(t.textoMs(24 * 3600_000), "1 día");
const cerrado = (estado, h) => ({ estado, created_at: "2026-12-01T00:00:00Z", cerrado_at: new Date(Date.parse("2026-12-01T00:00:00Z") + h * 3600_000).toISOString() });
assert.strictEqual(t.promedioResolucion([cerrado("resuelto", 2), cerrado("resuelto", 4), cerrado("retirado", 90)]), 3 * 3600_000);
assert.strictEqual(t.promedioResolucion([]), null);

// Las tablas del SQL de referencia son las de datos.ts.
const tablas = (s) =>
  [...s.matchAll(/CREATE TABLE IF NOT EXISTS (?:supricom_panel\.)?(\w+) \(([\s\S]*?)\) ENGINE/g)].map((x) => [x[1], x[2].replace(/\s+/g, " ").trim()]);
const deDatos = tablas(leer("lib/tickets/datos.ts"));
assert.strictEqual(deDatos.length, 4);
assert.deepStrictEqual(tablas(leer("sql/tickets_panel.sql")), deDatos, "sql/tickets_panel.sql no es igual a datos.ts");

console.log("check-tickets: ok");
