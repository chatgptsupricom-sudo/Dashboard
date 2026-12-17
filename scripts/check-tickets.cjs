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

// Solo Gabriel ordena; los desarrolladores atienden; nadie más ve el tablero (tampoco el SuperAdmin).
const gabriel = t.permisosDe(" Gabriel.Camacho@supricom.com ");
assert.deepStrictEqual(gabriel, { ordena: true, atiende: false, gestiona: true, asigna: true, veTodo: true });
for (const dev of ["lino@supricom.com.ve", "WEBMASTER02@supricom.com.ve", "dmedina@supricom.com.ve"]) {
  assert.deepStrictEqual(t.permisosDe(dev), { ordena: false, atiende: true, gestiona: true, asigna: dev.toLowerCase() === "webmaster02@supricom.com.ve", veTodo: true }, dev);
}
assert.deepStrictEqual(t.permisosDe("otro@x.com"), { ordena: false, atiende: false, gestiona: false, asigna: false, veTodo: false });
assert.strictEqual(t.permisosDe("").veTodo, false);
assert.strictEqual(t.DESARROLLADORES.length, 3);

// Tipos: los tres de ahora y los de antes leídos como uno de ellos.
assert.deepStrictEqual(Object.keys(t.TIPOS), ["falla", "mejora", "implementacion"]);
assert.strictEqual(t.tipoVigente("mejora"), "mejora");
assert.strictEqual(t.tipoVigente("datos"), "falla");
assert.strictEqual(t.tipoVigente("duda"), "mejora");
assert.strictEqual(t.tipoVigente("toString"), "falla");

// Departamento por rol, sin importar mayúsculas.
assert.strictEqual(t.departamentoDe("Gerencia De Ventas"), "ventas");
assert.strictEqual(t.departamentoDe("cuentas por cobrar"), "finanzas");
assert.strictEqual(t.departamentoDe("superAdmin"), "direccion");
assert.strictEqual(t.departamentoDe("diseñador"), "marketing");
assert.strictEqual(t.departamentoDe("rol nuevo"), "otro");
assert.strictEqual(t.departamentoDe(null), "otro");
assert.strictEqual(t.departamentoDe("constructor"), "otro");

// Prioridad por reglas (la de entrada y la de respaldo de la IA).
const r = (tipo, prioridad_pedida, titulo, descripcion = "") => t.prioridadPorReglas({ tipo, prioridad_pedida, titulo, descripcion }).prioridad;
assert.strictEqual(r("falla", "alta", "No puedo facturar en Odoo"), "critica");
assert.strictEqual(r("falla", "media", "El color del botón"), "media");
assert.strictEqual(r("falla", "critica", "No carga nada"), "critica");
assert.strictEqual(r("falla", "baja", "No abre el reporte de visitas"), "baja");
assert.strictEqual(r("falla", "baja", "No deja guardar el pago del cliente"), "media");
assert.strictEqual(r("mejora", "critica", "Agregar filtro"), "alta");
assert.strictEqual(r("mejora", "media", "Agregar filtro"), "baja");
assert.strictEqual(r("implementacion", "critica", "Sección nueva"), "media");
assert.strictEqual(r("implementacion", "media", "Sección nueva"), "baja");
for (const tipo of Object.keys(t.TIPOS))
  for (const p of P) assert.ok(t.prioridadPorReglas({ tipo, prioridad_pedida: p, titulo: "x", descripcion: "" }).motivo);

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

// Tomar y asignar: los tres toman (si nadie lo tiene); solo Riccardo (y Gabriel) se lo da a otro o se lo quita.
const LINO = "lino@supricom.com.ve", RICCARDO = "webmaster02@supricom.com.ve", DARIO = "dmedina@supricom.com.ve";
const libre = { asignado_email: null, asignado_nombre: null };
const deDario = { asignado_email: DARIO, asignado_nombre: "Dario" };
const pr = (x) => t.permisosDe(x);
assert.strictEqual(t.errorAsignar(pr(LINO), LINO, libre, LINO), null, "Lino toma uno libre");
assert.strictEqual(t.errorAsignar(pr(DARIO), DARIO, libre, DARIO), null, "Dario toma uno libre");
assert.match(t.errorAsignar(pr(LINO), LINO, libre, DARIO), /Solo Riccardo/, "Lino no asigna");
assert.match(t.errorAsignar(pr(LINO), LINO, deDario, LINO), /Dario.*Riccardo/, "Lino no le quita a Dario");
assert.match(t.errorAsignar(pr(DARIO), DARIO, deDario, DARIO), /Ya lo tienes/);
assert.strictEqual(t.errorAsignar(pr(RICCARDO), RICCARDO, libre, LINO), null, "Riccardo asigna a Lino");
assert.strictEqual(t.errorAsignar(pr(RICCARDO), RICCARDO, deDario, LINO), null, "Riccardo se lo pasa a Lino");
assert.strictEqual(t.errorAsignar(pr(RICCARDO), RICCARDO, deDario, RICCARDO), null, "Riccardo lo toma");
assert.strictEqual(t.errorAsignar(pr("gabriel.camacho@supricom.com"), "gabriel.camacho@supricom.com", libre, DARIO), null, "Gabriel asigna");
assert.ok(t.errorAsignar(pr("otro@x.com"), "otro@x.com", libre, "otro@x.com"));
assert.ok(t.errorAsignar(pr(RICCARDO), RICCARDO, libre, ""));
assert.strictEqual(t.errorSoltar(pr(DARIO), DARIO, deDario), null, "Dario suelta el suyo");
assert.ok(t.errorSoltar(pr(LINO), LINO, deDario), "Lino no suelta el de Dario");
assert.strictEqual(t.errorSoltar(pr(RICCARDO), RICCARDO, deDario), null, "Riccardo lo deja sin asignar");
assert.ok(t.errorSoltar(pr(RICCARDO), RICCARDO, libre));

// Las tablas del SQL de referencia son las de datos.ts.
const tablas = (s) =>
  [...s.matchAll(/CREATE TABLE IF NOT EXISTS (?:supricom_panel\.)?(\w+) \(([\s\S]*?)\) ENGINE/g)].map((x) => [x[1], x[2].replace(/\s+/g, " ").trim()]);
// Correo al usuario: al pedirle información y al resolver, no si el cambio lo hizo él.
assert.strictEqual(t.avisaAlUsuario("esperando", "wilker@x.com", "lino@x.com"), true);
assert.strictEqual(t.avisaAlUsuario("resuelto", "Wilker@x.com ", "lino@x.com"), true);
assert.strictEqual(t.avisaAlUsuario("resuelto", "lino@x.com", "LINO@x.com"), false);
assert.strictEqual(t.avisaAlUsuario("no_procede", "wilker@x.com", "lino@x.com"), false);
assert.strictEqual(t.avisaAlUsuario("en_proceso", "wilker@x.com", "lino@x.com"), false);

// Adjuntos: .zip y .html entran; el .html nunca se sirve como página.
assert.strictEqual(t.EXTENSIONES_ADJUNTO.zip, "application/zip");
assert.strictEqual(t.EXTENSIONES_ADJUNTO.html, "text/html");
assert.strictEqual(t.EXTENSIONES_ADJUNTO.htm, "text/html");
assert.strictEqual(t.EXTENSIONES_ADJUNTO.svg, undefined);
assert.deepStrictEqual(t.descargaAdjunto("text/html"), { tipo: "application/octet-stream", enLinea: false });
assert.deepStrictEqual(t.descargaAdjunto("application/zip"), { tipo: "application/zip", enLinea: false });
assert.deepStrictEqual(t.descargaAdjunto("image/png"), { tipo: "image/png", enLinea: true });
assert.deepStrictEqual(t.descargaAdjunto("application/pdf"), { tipo: "application/pdf", enLinea: true });

const deDatos = tablas(leer("lib/tickets/datos.ts"));
assert.strictEqual(deDatos.length, 3);
assert.deepStrictEqual(tablas(leer("sql/tickets_panel.sql")), deDatos, "sql/tickets_panel.sql no es igual a datos.ts");

console.log("check-tickets: ok");
