// Chequeo de las reglas del inventario físico por grupos:
//   node scripts/check-inventario-fisico.cjs
// Transpila lib/inventario-fisico/tipos.ts con TypeScript (no usa la base ni Odoo).
const fs = require("fs");
const path = require("path");
const ts = require("typescript");
const assert = require("assert");
// Pruebas que tienen que esperar (el Excel se escribe y se vuelve a leer).
const pendientes = [];

const fuente = fs.readFileSync(path.join(__dirname, "..", "lib/inventario-fisico/tipos.ts"), "utf8");
const js = ts.transpileModule(fuente, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const m = { exports: {} };
new Function("require", "module", "exports", js)(require, m, m.exports);
const t = m.exports;

// ─── Estados de la jornada ───────────────────────────────────────────────
assert.strictEqual(t.transicion("preparacion", "corte"), "corte");
assert.strictEqual(t.transicion("conteo", "corte"), null, "no se corta dos veces");
assert.strictEqual(t.transicion("conteo", "terminar_conteo"), "revision");
assert.strictEqual(t.transicion("preparacion", "terminar_conteo"), null);
assert.strictEqual(t.transicion("revision", "reabrir_conteo"), "conteo");
assert.strictEqual(t.transicion("corte", "cancelar"), null, "mientras se lee la foto no se cancela");
assert.strictEqual(t.transicion("conteo", "cancelar"), "cancelada");
assert.strictEqual(t.transicion("cancelada", "cancelar"), null);
assert.strictEqual(t.transicion("revision", "cerrar"), "cerrada");
assert.strictEqual(t.transicion("conteo", "cerrar"), null, "se cierra con el conteo terminado");
assert.strictEqual(t.transicion("cerrada", "cancelar"), null);
assert.ok(!t.ESTADOS_ABIERTOS.includes("cerrada"));
for (const e of t.ESTADOS_CONGELAN) assert.ok(t.ESTADOS_ABIERTOS.includes(e), `${e} congela y está abierta`);
assert.ok(!t.ESTADOS_CONGELAN.includes("preparacion"), "la preparación no congela");

// ─── Llaves y roles ──────────────────────────────────────────────────────
assert.strictEqual(t.tokenRegistroValido("a".repeat(19)), false);
assert.strictEqual(t.tokenRegistroValido("aB3_-".repeat(4)), true);
assert.strictEqual(t.tokenRegistroValido("a".repeat(20) + "!"), false);
assert.strictEqual(t.tokenRegistroValido(12345678901234567890), false);
assert.strictEqual(t.tokenTelefonoValido("0f".repeat(32)), true);
assert.strictEqual(t.tokenTelefonoValido("0F".repeat(32)), false, "en minúsculas");
assert.strictEqual(t.tokenTelefonoValido("0f".repeat(31)), false);
assert.strictEqual(t.esRolPersona("contador"), true);
assert.strictEqual(t.esRolPersona("almacenista"), true);
assert.strictEqual(t.esRolPersona("supervisor"), false);

// ─── Registro: lo que falta para armar los grupos ────────────────────────
const P = (id, nombre, rol = "contador", activa = true, grupo_id = null) => ({ id, nombre, rol, activa, grupo_id });
const equipo = [
  P(1, "Ana", "almacenista"),
  P(2, "Luis"),
  P(3, "Pedro", "almacenista"),
  P(4, "María"),
  P(5, "Rosa"),
  P(6, "Juan"),
];
let rv = t.revisarRegistro(equipo, 2, 6);
assert.deepStrictEqual(rv.errores, []);
assert.deepStrictEqual(rv.avisos, []);
assert.deepStrictEqual([rv.registradas, rv.sinNombre, rv.almacenistas, rv.contadores], [6, 0, 2, 4]);
rv = t.revisarRegistro([...equipo, P(7, null)], 2, null);
assert.strictEqual(rv.sinNombre, 1);
assert.ok(rv.errores.some((e) => e.includes("todavía no pone su nombre")), "frena a quien no puso nombre");
rv = t.revisarRegistro([...equipo, P(7, null, "contador", false)], 2, null);
assert.deepStrictEqual(rv.errores, [], "a quien sacaron no cuenta");
rv = t.revisarRegistro(equipo, 3, null);
assert.ok(rv.errores.some((e) => e.includes("falta 1")), "un almacenista por grupo");
rv = t.revisarRegistro(equipo, 1, null);
assert.ok(rv.errores.some((e) => e.includes("sobra 1")), "solo uno por grupo");
rv = t.revisarRegistro([P(1, "Ana", "almacenista"), P(2, "Luis", "almacenista"), P(3, "Rosa")], 2, null);
assert.ok(rv.errores.some((e) => e.includes("al menos un contador")));
assert.ok(t.revisarRegistro(equipo, "", null).errores.includes("Escribe cuántos grupos quieres"));
assert.ok(t.revisarRegistro(equipo, 2.5, null).errores.includes("Escribe cuántos grupos quieres"));
assert.ok(t.revisarRegistro(equipo, 0, null).errores.includes("Escribe cuántos grupos quieres"));
assert.ok(t.revisarRegistro(equipo, t.MAX_GRUPOS + 1, null).errores.some((e) => e.includes("demasiados")));
rv = t.revisarRegistro([...equipo, P(8, "  maría ")], 2, null);
assert.deepStrictEqual(rv.errores, []);
assert.ok(rv.avisos.some((a) => a.includes("repetidos") && a.includes("María")), "repetido sin acentos ni mayúsculas");
assert.ok(t.revisarRegistro(equipo, 2, 8).avisos.some((a) => a.includes("faltan 2")));
assert.ok(t.revisarRegistro(equipo, 2, 5).avisos.some((a) => a.includes("de más")));
assert.deepStrictEqual(t.revisarRegistro(equipo, 2, 0).avisos, [], "sin personas esperadas no avisa");

// Armar los grupos: un almacenista por grupo, contadores parejos.
const conGrupo = [...equipo, P(7, "Elena"), P(9, null), P(10, "Sacado", "contador", false)];
let gr = t.armarGrupos(conGrupo, 2, [6, 2, 99, 5]);
assert.strictEqual(gr.get(1), 0, "el almacenista de menor id al primer grupo");
assert.strictEqual(gr.get(3), 1);
assert.ok(!gr.has(9) && !gr.has(10), "sin nombre o sacados no van a ningún grupo");
assert.deepStrictEqual([6, 2, 5, 4, 7].map((id) => gr.get(id)), [0, 1, 0, 1, 0], "el orden barajado manda y el resto va por id");
{
  const n = [0, 1].map((g) => [...gr.entries()].filter(([id, x]) => x === g && id !== 1 && id !== 3).length);
  assert.ok(Math.abs(n[0] - n[1]) <= 1, "contadores parejos");
}
gr = t.armarGrupos(conGrupo, 2, []);
assert.deepStrictEqual([2, 4, 5, 6, 7].map((id) => gr.get(id)), [0, 1, 0, 1, 0], "sin orden, por id");

// ─── Reparto de productos por marca ──────────────────────────────────────
assert.strictEqual(t.pesoProducto(0), 1);
assert.strictEqual(t.pesoProducto(1), 2);
assert.strictEqual(t.pesoProducto(15), 5);
assert.strictEqual(t.pesoProducto(255), 9);
assert.strictEqual(t.pesoProducto(-3), 1, "un negativo pesa como vacío");
assert.strictEqual(t.pesoProducto(NaN), 1);
assert.ok(t.pesoProducto(2000) > t.pesoProducto(255) && t.pesoProducto(2000) < 13);
assert.strictEqual(t.categoriaCorta("All / Saleable / Accesorios / Mouse"), "Mouse");
assert.strictEqual(t.categoriaCorta(""), "Sin categoría");

const PR = (product_id, marca, categoria, peso = 2, codigo = `C${String(product_id).padStart(3, "0")}`) => ({ product_id, codigo, marca, categoria, peso });
const productos = [
  PR(1, "HP", "All / Impresoras"),
  PR(2, "HP", "All / Impresoras"),
  PR(3, "HP", "All / Impresoras"),
  PR(4, "HP", "All / Tintas"),
  PR(5, "HP", "All / Tintas"),
  PR(6, "HP", "All / Tintas"),
  PR(7, "EPSON", "All / Tintas"),
  PR(8, "EPSON", "All / Tintas"),
  PR(9, "  ", "All / Varios"),
];
let bl = t.bloquesDeReparto(productos, 2);
assert.deepStrictEqual(
  bl.map((b) => [b.nombre, b.peso, b.productos.length]),
  [["HP · Impresoras", 6, 3], ["HP · Tintas", 6, 3], ["EPSON", 4, 2], [t.SIN_MARCA, 2, 1]],
  "la marca que pasa lo de un grupo se parte por categoría",
);
bl = t.bloquesDeReparto(productos, 1);
assert.deepStrictEqual(bl.map((b) => b.nombre), ["HP", "EPSON", t.SIN_MARCA], "un solo grupo: sin partir");
let rp = t.repartirProductos(productos, [10, 20]);
assert.deepStrictEqual(
  rp.cargas.map((c) => [c.grupo_id, c.peso, c.productos, c.bloques]),
  [[10, 10, 5, ["HP · Impresoras", "EPSON"]], [20, 8, 4, ["HP · Tintas", t.SIN_MARCA]]],
);
assert.deepStrictEqual(rp.asignacion.get(9), { grupo_id: 20, bloque: t.SIN_MARCA });
assert.deepStrictEqual(t.repartirProductos(productos, []).cargas, [], "sin grupos no reparte");

// Una categoría que sola pesa más que lo de un grupo va en partes seguidas por código.
const papel = Array.from({ length: 10 }, (_, i) => PR(100 + i, "HP OFFICE", "All / Papel", 2, `P${10 - i}`));
bl = t.bloquesDeReparto(papel, 4);
assert.strictEqual(bl.length, 5);
assert.deepStrictEqual(bl[0].productos.map((p) => p.codigo), ["P1", "P2"], "orden numérico del código");
assert.strictEqual(bl[4].nombre, "HP OFFICE · Papel (parte 5)");
// Un producto que solo ya pesa más que lo de un grupo va solo en su parte.
bl = t.bloquesDeReparto([PR(1, "A", "X", 50), PR(2, "A", "X", 1), PR(3, "B", "Y", 1)], 3);
assert.ok(bl.some((b) => b.productos.length === 1 && b.productos[0].product_id === 1));

// Un galpón inventado: todo asignado una vez, las cargas parejas, siempre igual.
{
  let semilla = 7;
  const azar = () => ((semilla = (semilla * 1103515245 + 12345) % 2147483648) / 2147483648);
  const marcas = ["HP", "EPSON", "REDRAGON", "TP-LINK", "LOGITECH", "ASTA", "BLUETTI", "KINGSTON", "", "XEROX"];
  const cats = ["All / A", "All / B", "All / C", "All / D"];
  const galpon = [];
  for (let i = 1; i <= 600; i++) {
    const marca = marcas[Math.floor(azar() ** 2 * marcas.length)]; // pocas marcas grandes
    galpon.push(PR(i, marca, cats[Math.floor(azar() * cats.length)], t.pesoProducto(Math.floor(azar() ** 3 * 3000))));
  }
  for (const grupos of [[1], [1, 2], [1, 2, 3], [1, 2, 3, 4, 5, 6, 7]]) {
    const r1 = t.repartirProductos(galpon, grupos);
    const r2 = t.repartirProductos(galpon, grupos);
    assert.deepStrictEqual([...r1.asignacion], [...r2.asignacion], "mismo reparto con los mismos datos");
    assert.strictEqual(r1.asignacion.size, galpon.length, "cada producto en un grupo");
    assert.strictEqual(r1.cargas.reduce((s, c) => s + c.productos, 0), galpon.length);
    const total = galpon.reduce((s, p) => s + p.peso, 0);
    assert.ok(Math.abs(r1.cargas.reduce((s, c) => s + c.peso, 0) - total) < 0.01);
    const bloques = t.bloquesDeReparto(galpon, grupos.length);
    const meta = total / grupos.length;
    if (grupos.length > 1) {
      for (const b of bloques) assert.ok(b.peso <= meta + 1e-6 || b.productos.length === 1, `${b.nombre} pasa lo de un grupo`);
    }
    const pesos = r1.cargas.map((c) => c.peso);
    const mayorBloque = Math.max(...bloques.map((b) => b.peso));
    assert.ok(Math.max(...pesos) - Math.min(...pesos) <= mayorBloque + 1e-6, `parejo con ${grupos.length} grupos`);
    for (const [pid, a] of r1.asignacion) {
      const b = bloques.find((x) => x.nombre === a.bloque);
      assert.ok(b && b.productos.some((p) => p.product_id === pid), `producto ${pid} en su bloque`);
    }
  }
}

// ─── Tomar un producto ───────────────────────────────────────────────────
const tarea = (estado = "pendiente", tipo = "conteo", persona_id = null, grupo_id = 1) => ({ estado, tipo, persona_id, grupo_id });
const yo = { id: 5, rol: "contador", grupo_id: 1, activa: true };
assert.strictEqual(t.errorTomar(tarea(), yo, null), null);
assert.ok(t.errorTomar(tarea(), { ...yo, activa: false }, null).includes("sacaron"));
assert.ok(t.errorTomar(tarea(), { ...yo, rol: "almacenista" }, null).includes("almacenista"), "el almacenista no anota");
assert.strictEqual(t.errorTomar(tarea(), { ...yo, grupo_id: 2 }, null), "Ese producto no es de tu grupo");
assert.strictEqual(t.errorTomar(tarea(), { ...yo, grupo_id: null }, null), "Ese producto no es de tu grupo");
assert.strictEqual(t.errorTomar(tarea("lista"), yo, null), "Ese producto ya está listo");
assert.strictEqual(t.errorTomar(tarea("tomada", "conteo", 5), yo, null), null, "lo que ya tengo");
assert.strictEqual(t.errorTomar(tarea("tomada", "conteo", 6), yo, null), "Ese producto ya lo está contando otra persona");
assert.ok(t.errorTomar(tarea("pendiente", "reconteo"), yo, 5), "el reconteo lo hace otra persona");
assert.strictEqual(t.errorTomar(tarea("pendiente", "reconteo"), yo, 6), null);

assert.strictEqual(t.grupoParaReconteo(1, [{ grupo_id: 1, pendiente: 0 }, { grupo_id: 2, pendiente: 5 }, { grupo_id: 3, pendiente: 2 }]), 3, "otro grupo, el más libre");
assert.strictEqual(t.grupoParaReconteo(1, [{ grupo_id: 2, pendiente: 3 }, { grupo_id: 3, pendiente: 3 }]), 2, "empate: el primero");
assert.strictEqual(t.grupoParaReconteo(1, [{ grupo_id: 1, pendiente: 9 }]), 1, "un solo grupo: el mismo");
assert.strictEqual(t.grupoParaReconteo(4, []), 4);

// ─── Resultado de cada producto ──────────────────────────────────────────
assert.strictEqual(t.necesitaReconteo(10, 10), false);
assert.strictEqual(t.necesitaReconteo(10, 9), true, "aunque sea 1 unidad");
assert.strictEqual(t.necesitaReconteo(0, 0), false);
const res = (odoo, conteo, reconteo = null, decision = null, conteoEstado = "lista") =>
  t.resolverProducto({ odoo, conteo, conteoEstado, reconteo, decision });
assert.deepStrictEqual(res(10, null, null, null, "pendiente"), { estado: "pendiente", resultado: null, diferencia: null });
assert.strictEqual(res(10, null, null, null, "tomada").estado, "contando");
assert.deepStrictEqual(res(10, 10), { estado: "cuadra", resultado: 10, diferencia: 0 });
assert.deepStrictEqual(res(10, 8), { estado: "en_reconteo", resultado: null, diferencia: null });
assert.deepStrictEqual(res(10, 8, 8), { estado: "confirmado", resultado: 8, diferencia: -2 }, "el reconteo confirma lo contado");
assert.deepStrictEqual(res(10, 8, 10), { estado: "corregido", resultado: 10, diferencia: 0 }, "el reconteo da Odoo");
assert.deepStrictEqual(res(10, 8, 9), { estado: "decidir", resultado: null, diferencia: null }, "los tres distintos");
assert.deepStrictEqual(res(10, 8, 9, 9), { estado: "decidido", resultado: 9, diferencia: -1 });
assert.deepStrictEqual(res(10, 8, 9, 0), { estado: "decidido", resultado: 0, diferencia: -10 }, "decidir 0 se puede");
assert.deepStrictEqual(res(0, 3, 3), { estado: "confirmado", resultado: 3, diferencia: 3 }, "encontrado que Odoo no tenía");
assert.strictEqual(res(5, 0).estado, "en_reconteo", "no encontrado también se recuenta");
for (const e of t.ESTADOS_SIN_ODOO) assert.ok(t.ESTADOS_PRODUCTO.includes(e));
assert.ok(!t.ESTADOS_SIN_ODOO.includes("decidir"), "para decidir hay que ver Odoo");
assert.ok(t.ESTADOS_SIN_ODOO.includes("pendiente") && t.ESTADOS_SIN_ODOO.includes("contando"), "mientras se cuenta, Odoo no se ve");
assert.ok(!t.ESTADOS_SIN_ODOO.includes("en_reconteo"), "quien dirige compara lo contado con Odoo aunque se esté recontando");

// Detalle de un grupo: lo contado contra Odoo.
const cmp = (contado, odoo, estado = "lista", product_id = 1) => t.comparacion({ product_id, contado, estado, odoo });
assert.strictEqual(cmp(null, null, "pendiente"), "sin_contar");
assert.strictEqual(cmp(null, null, "tomada"), "contando", "lo que lleva no se compara todavía");
assert.strictEqual(cmp(5, 5), "coincide");
assert.strictEqual(cmp(0, 0), "coincide", "cero contra cero coincide");
assert.strictEqual(cmp(4, 5), "no_coincide");
assert.strictEqual(cmp(3, null, "lista", null), "sin_odoo", "sin código no se compara");
const rc = t.resumenComparacion([
  { product_id: 1, contado: 5, estado: "lista", odoo: 5 },
  { product_id: 2, contado: 4, estado: "lista", odoo: 6 },
  { product_id: 3, contado: null, estado: "tomada", odoo: null },
  { product_id: 4, contado: null, estado: "pendiente", odoo: null },
  { product_id: null, contado: 2, estado: "lista", odoo: null },
]);
assert.deepStrictEqual(
  { ...rc },
  { total: 5, sin_contar: 1, contando: 1, coincide: 1, no_coincide: 1, sin_odoo: 1, unidades_contadas: 9, unidades_odoo: 11 },
  "las unidades solo suman lo que se puede comparar",
);
for (const c of ["sin_contar", "contando", "coincide", "no_coincide", "sin_odoo"]) assert.ok(t.ETIQUETA_COMPARACION[c]);

// Teléfono: solo se cuenta por unidades (dic-2026).
{
  const tel = fs.readFileSync(path.join(__dirname, "..", "components/inventario-fisico/PantallaTelefono.tsx"), "utf8");
  assert.ok(!/Por cajas|Unid\. por caja|totalCajas/.test(tel), "el teléfono no ofrece contar por cajas");
}
for (const e of t.ESTADOS_PRODUCTO) assert.ok(t.ETIQUETA_PRODUCTO[e], `${e} sin etiqueta`);

assert.strictEqual(t.errorDecision(""), "Escribe la cantidad que queda");
assert.strictEqual(t.errorDecision("0"), null);
assert.strictEqual(t.errorDecision(12), null);
assert.ok(t.errorDecision("3,5"));
assert.ok(t.errorDecision(-1));
assert.ok(t.errorDecision(t.MAX_CANTIDAD + 1));

assert.deepStrictEqual(
  t.progresoTareas([{ estado: "lista" }, { estado: "tomada" }, { estado: "pendiente" }, { estado: "pendiente" }]),
  { total: 4, listas: 1, tomadas: 1, pendientes: 2 },
);

// «Listo»: el servidor tiene que tener todo lo que el teléfono creó y anuló.
let f = t.revisarCierre({ creadas: ["a", "b", "c"], anuladas: ["b"] }, { creadas: ["a", "b", "c"], anuladas: ["b"] });
assert.ok(t.cuadraCierre(f));
f = t.revisarCierre({ creadas: ["a", "b", "c"], anuladas: [] }, { creadas: ["a", "c"], anuladas: [] });
assert.deepStrictEqual(f, { faltanCrear: ["b"], faltanAnular: [], sobran: [] }, "falta una por llegar");
assert.ok(!t.cuadraCierre(f));
f = t.revisarCierre({ creadas: ["a"], anuladas: ["a"] }, { creadas: ["a"], anuladas: [] });
assert.deepStrictEqual(f.faltanAnular, ["a"], "la anulación no llegó");
f = t.revisarCierre({ creadas: ["a"], anuladas: [] }, { creadas: ["a"], anuladas: ["a"] });
assert.ok(t.cuadraCierre(f), "lo que anuló quien dirige no es una falta");
f = t.revisarCierre({ creadas: ["a"], anuladas: [] }, { creadas: ["a", "z"], anuladas: [] });
assert.deepStrictEqual(f.sobran, ["z"], "el teléfono perdió su registro");
assert.ok(t.cuadraCierre(f), "lo que sobra se acepta");

// ─── Cantidades ──────────────────────────────────────────────────────────
assert.strictEqual(t.errorCantidad(""), "Escribe la cantidad");
assert.strictEqual(t.errorCantidad("12"), null);
assert.strictEqual(t.errorCantidad(12), null);
assert.strictEqual(t.errorCantidad("1,5"), "La cantidad va sin decimales");
assert.strictEqual(t.errorCantidad("0"), "La cantidad tiene que ser mayor que 0");
assert.strictEqual(t.errorCantidad(-3), "La cantidad tiene que ser mayor que 0");
assert.strictEqual(t.errorCantidad("abc"), "La cantidad no es un número");
assert.ok(t.errorCantidad(1_000_001));
assert.strictEqual(t.aCantidad("40"), 40);
assert.strictEqual(t.aCantidad("4.5"), null);

assert.deepStrictEqual(t.totalCajas(3, 24, 5), { total: 77 });
assert.deepStrictEqual(t.totalCajas("", "", 7), { total: 7 });
assert.deepStrictEqual(t.totalCajas(2, "", ""), { error: "Falta cuántas unidades trae cada caja" });
assert.deepStrictEqual(t.totalCajas(0, 10, 0), { error: "No hay nada que sumar" });
assert.ok("error" in t.totalCajas(1.5, 10, 0));

assert.strictEqual(t.pideConfirmar(499, "none"), false);
assert.strictEqual(t.pideConfirmar(500, "none"), true);
assert.strictEqual(t.pideConfirmar(50, "serial"), true);
assert.strictEqual(t.pideConfirmar(49, "serial"), false);

// ─── Textos ──────────────────────────────────────────────────────────────
assert.strictEqual(t.errorMotivo("ok"), "Escribe el motivo");
assert.strictEqual(t.errorMotivo("se contó mal"), null);
assert.ok(t.errorDescripcion("ab"));
assert.strictEqual(t.errorPersona("Ana"), null);
assert.ok(t.errorPersona(" a "), "nombre de una letra");
assert.strictEqual(t.texto("  dos   espacios ", 50), "dos espacios");
assert.strictEqual(t.texto("   ", 50), null);

// Seriales: sin espacios ni guiones y en mayúsculas (Odoo tiene "250442530076    ").
assert.strictEqual(t.normalizarSerial("250442530076    "), "250442530076");
assert.strictEqual(t.normalizarSerial("th556bt2Sw"), "TH556BT2SW");
assert.strictEqual(t.normalizarSerial("AB-12 34"), "AB1234");
assert.strictEqual(t.uuidValido("3f1c2a9e-1b2c-4d3e-8f4a-0123456789ab"), true);
assert.strictEqual(t.uuidValido("3F1C2A9E-1B2C-4D3E-8F4A-0123456789AB"), false);

// ─── Fechas ──────────────────────────────────────────────────────────────
assert.strictEqual(t.aFechaOdoo(new Date("2026-12-07T14:05:09.987Z")), "2026-12-07 14:05:09");
assert.strictEqual(t.utcAIso("2026-12-07 14:05:09"), "2026-12-07T14:05:09Z");
assert.strictEqual(t.utcAIso("2026-12-07T14:05:09Z"), "2026-12-07T14:05:09Z");
assert.strictEqual(t.utcAIso(null), null);

// ─── Búsqueda en el teléfono ─────────────────────────────────────────────
const catalogo = [
  { id: 1, c: "3ED58A", n: "HP 713 DESIGNJET KIT DE REPUESTO DE CABEZAL", b: "", t: "none", a: true, u: "", m: "HP", g: 1 },
  { id: 2, c: "1F3Y2A", n: "IMPRESORA HP MULTIFUNCIONAL SMART TANK 580 W", b: "", t: "serial", a: true, u: "", m: "HP", g: 1 },
  { id: 3, c: "SGSCH-COC-VNZL", n: "HP OFFICE - PAPEL BOND, 8,5\" X 11\" CARTA", b: "", t: "none", a: true, u: "1 = un bulto de 10 resmas", m: "HP OFFICE", g: 2 },
  { id: 4, c: "PS001", n: "REDRAGON PS001 - FUENTE DE PODER 500W, BRONCE", b: "", t: "serial", a: false, u: "", m: "REDRAGON", g: 0 },
  { id: 5, c: "PS0011", n: "OTRA FUENTE", b: "7501234567890", t: "none", a: true, u: "", m: "", g: 2 },
  { id: 6, c: "TL-SF1016D", n: "SWITCH 16 PUERTOS 10/100MBPS", b: "", t: "serial", a: true, u: "", m: "TP-LINK", g: 1 },
];
const indice = t.indexarCatalogo(catalogo);
const ids = (q) => t.buscarProductos(indice, q).map((p) => p.id);
assert.deepStrictEqual(ids("3ed58a"), [1], "código exacto sin importar mayúsculas");
assert.deepStrictEqual(ids("ps001"), [4, 5], "exacto primero (aunque esté archivado), luego el que empieza igual");
assert.deepStrictEqual(ids("tlsf1016d"), [6], "código sin guiones");
assert.deepStrictEqual(ids("7501234567890"), [5], "código de barras");
assert.deepStrictEqual(ids("papel carta"), [3], "palabras del nombre en cualquier orden");
assert.deepStrictEqual(ids("tank smart"), [2]);
assert.deepStrictEqual(ids("impresóra"), [2], "sin acentos");
assert.deepStrictEqual(ids("tp-link switch"), [6], "la marca también se busca");
assert.deepStrictEqual(ids("   "), []);
assert.deepStrictEqual(ids("hp").slice(0, 3).sort(), [1, 2, 3], "todos los HP");
assert.ok(!indice.some((p) => p._texto.includes("undefined")), "un producto sin marca no se indexa con «undefined»");

// ─── Chequeo previo ──────────────────────────────────────────────────────
const it = (nivel) => ({ id: nivel, titulo: nivel, nivel, detalle: "" });
assert.deepStrictEqual(t.resumenChequeo([it("ok"), it("aviso"), it("info")]), { bloqueos: 0, avisos: 1, puedeCortar: true });
assert.deepStrictEqual(t.resumenChequeo([it("bloquea"), it("aviso")]), { bloqueos: 1, avisos: 1, puedeCortar: false });
assert.strictEqual(t.nivelSegunJornada("bloquea", true), "aviso", "en práctica no bloquea");
assert.strictEqual(t.nivelSegunJornada("bloquea", false), "bloquea");
assert.strictEqual(t.nivelSegunJornada("ok", true), "ok");

// ─── Entradas ────────────────────────────────────────────────────────────
const ahora = new Date("2026-12-12T15:00:00Z");
const U = "3f1c2a9e-1b2c-4d3e-8f4a-0123456789ab";
let r = t.validarEntrada({ uuid: U, product_id: 25, cantidad: "12", contado_at: "2026-12-12T14:59:00Z" }, ahora);
assert.ok("entrada" in r);
assert.strictEqual(r.entrada.cantidad, 12);
assert.strictEqual(r.entrada.danado, false);
assert.strictEqual(r.entrada.contado_at, "2026-12-12T14:59:00.000Z");
r = t.validarEntrada({ uuid: U, product_id: 25, cantidad: 3, contado_at: "2026-12-20T10:00:00Z" }, ahora);
assert.strictEqual(r.entrada.contado_at, null, "reloj del teléfono muy desfasado: se ignora la hora");
r = t.validarEntrada({ uuid: "x", product_id: 25, cantidad: 3 }, ahora);
assert.ok("error" in r);
r = t.validarEntrada({ uuid: U, product_id: null, descripcion: "", cantidad: 3 }, ahora);
assert.ok("error" in r, "sin producto hay que describirlo");
r = t.validarEntrada({ uuid: U, product_id: null, descripcion: "  Caja HP sin etiqueta ", cantidad: 3, danado: true }, ahora);
assert.strictEqual(r.entrada.descripcion, "Caja HP sin etiqueta");
assert.strictEqual(r.entrada.danado, true);
r = t.validarEntrada({ uuid: U, product_id: 9, cantidad: 77, cajas: 3, por_caja: 24, sueltas: 5 }, ahora);
assert.ok("entrada" in r);
r = t.validarEntrada({ uuid: U, product_id: 9, cantidad: 70, cajas: 3, por_caja: 24, sueltas: 5 }, ahora);
assert.deepStrictEqual(r, { error: "Las cajas no suman la cantidad" });
r = t.validarEntrada({ uuid: U, product_id: 9, cantidad: 0 }, ahora);
assert.ok("error" in r);
r = t.validarEntrada({ uuid: U, product_id: -2, cantidad: 1 }, ahora);
assert.ok("error" in r);

const tot = t.totalesPorProducto([
  { product_id: 1, descripcion: null, cantidad: 10, danado: false, anulada: false },
  { product_id: 1, descripcion: null, cantidad: 5, danado: true, anulada: false },
  { product_id: 1, descripcion: null, cantidad: 99, danado: false, anulada: true },
  { product_id: null, descripcion: "Caja sin etiqueta", cantidad: 2, danado: false, anulada: false },
  { product_id: null, descripcion: "caja  SIN etiqueta", cantidad: 1, danado: false, anulada: false },
]);
assert.deepStrictEqual(
  tot.map((x) => [x.clave, x.cantidad, x.danadas, x.entradas]),
  [["p1", 15, 5, 2], ["d:caja sin etiqueta", 3, 0, 2]],
);

// El bombillo: 15 s sin señal (14-dic-2026); la alerta del monitor, 10 min.
{
  const ya = new Date("2026-12-14T15:00:00Z");
  assert.strictEqual(t.SEGUNDOS_SIN_SENAL, 15);
  assert.strictEqual(t.sinSenal(null, ya), true);
  assert.strictEqual(t.sinSenal("2026-12-14T14:59:50Z", ya), false, "10 s: sigue prendido");
  assert.strictEqual(t.sinSenal("2026-12-14T14:59:45Z", ya), false, "justo 15 s: todavía prendido");
  assert.strictEqual(t.sinSenal("2026-12-14T14:59:44Z", ya), true, "16 s: se apaga");
  assert.strictEqual(t.sinSenal("2026-12-14T14:55:00Z", ya, t.MINUTOS_SIN_SENAL * 60), false, "la alerta de 10 min no salta a los 5");
  assert.strictEqual(t.sinSenal("2026-12-14T14:40:00Z", ya, t.MINUTOS_SIN_SENAL * 60), true);
  assert.strictEqual(t.sinSenal("no es fecha", ya), true);
  assert.strictEqual(t.textoDuracion(42), "42 s");
  assert.strictEqual(t.textoDuracion(185), "3 min 5 s");
  assert.strictEqual(t.textoDuracion(120), "2 min");
  assert.strictEqual(t.textoDuracion(3600 + 12 * 60 + 30), "1 h 12 min");
  assert.strictEqual(t.textoDuracion(-3), "0 s");
}

// ─── Quién dirige (middleware, menú y APIs) ──────────────────────────────
// Los que cuentan no pasan por aquí: entran con el QR a /conteo-inventario.
// Mientras se desarrolla: solo los correos de la lista, con cualquier rol o sede.
const enDesarrollo = [...t.CORREOS_EN_DESARROLLO];
if (enDesarrollo.length) {
  const dev = enDesarrollo[0];
  assert.strictEqual(t.seccionEnDesarrollo(), true);
  assert.strictEqual(t.puedeEntrarInventario("vendedor", 10, dev), true, "quien desarrolla entra con cualquier rol");
  assert.strictEqual(t.puedeEntrarInventario(null, null, ` ${dev.toUpperCase()} `), true, "el correo sin mayúsculas ni espacios");
  assert.strictEqual(t.puedeEntrarInventario("superadmin", null, "otro@supricom.com.ve"), false, "ni el SuperAdmin");
  assert.strictEqual(t.puedeEntrarInventario("gerente de operaciones", 9, "otro@supricom.com.ve"), false);
  assert.strictEqual(t.puedeEntrarInventario("superadmin", 9, undefined), false, "sin correo no");
  assert.strictEqual(t.esDesarrolladorInventario(""), false);
}
// Las tres sedes: cada una su almacén (ids de Odoo revisados el 11-dic-2026).
{
  assert.deepStrictEqual(Object.keys(t.SEDES_INVENTARIO).map(Number).sort((a, b) => a - b), [7, 9, 10]);
  assert.deepStrictEqual([...t.ORDEN_SEDES_INVENTARIO], [9, 10, 7]);
  const v = t.SEDES_INVENTARIO[9], c = t.SEDES_INVENTARIO[10], pa = t.SEDES_INVENTARIO[7];
  // En Valencia la Entrada cuelga de Existencia; en Caracas y Panamá es hermana: van las dos.
  assert.deepStrictEqual(v.raices, [92]);
  assert.deepStrictEqual(c.raices, [102, 103]);
  assert.deepStrictEqual(pa.raices, [72, 73]);
  for (const sd of [v, c, pa]) {
    assert.ok(sd.raices.includes(sd.existencia), `${sd.nombre}: la Existencia en sus raíces`);
    assert.ok(sd.raices.includes(sd.entrada) || sd.raices.includes(sd.existencia), `${sd.nombre}: la Entrada se lee`);
  }
  // Colón (302) no entra en Panamá (decidido 11-dic-2026).
  assert.ok(!pa.raices.includes(302), "Colón no se cuenta");
  assert.strictEqual(pa.zona, "America/Panama");
  assert.strictEqual(c.zona, "America/Caracas");
  assert.strictEqual(t.sedeInventario(1), null);
  assert.strictEqual(t.nombreAlmacen(10), "Principal de Caracas");
  assert.strictEqual(t.zonaSede(7), "America/Panama");
  assert.throws(() => t.sedeDeJornada({ company_id: 1 }));
}
// Las salas del aviso en vivo (server.js) conocen las mismas sedes.
{
  const server = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
  const m = server.match(/const SEDES_INVENTARIO_FISICO = (\[[^\]]*\]);/);
  assert.ok(m, "server.js no tiene SEDES_INVENTARIO_FISICO");
  assert.deepStrictEqual(JSON.parse(m[1]).sort((a, b) => a - b), [7, 9, 10], "server.js y tipos.ts con sedes distintas");
}
// La copia de server.js (salas de Socket.io) tiene que ser la misma lista.
{
  const server = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
  const m2 = server.match(/const CORREOS_INVENTARIO_EN_DESARROLLO = (\[[^\]]*\]);/);
  assert.ok(m2, "server.js no tiene CORREOS_INVENTARIO_EN_DESARROLLO");
  assert.deepStrictEqual(JSON.parse(m2[1].replace(/'/g, '"').replace(/,\s*]/, "]")), enDesarrollo, "server.js y tipos.ts con correos distintos");
  const m3 = server.match(/const CORREOS_INVENTARIO_ELIGEN_SEDE = (\[[^\]]*\]);/);
  assert.ok(m3, "server.js no tiene CORREOS_INVENTARIO_ELIGEN_SEDE");
  assert.deepStrictEqual(
    JSON.parse(m3[1].replace(/'/g, '"').replace(/,\s*]/, "]")),
    t.CORREOS_ELIGEN_SEDE,
    "server.js y tipos.ts con correos distintos para elegir sede",
  );
}
// Solo los de CORREOS_ELIGEN_SEDE eligen sede (la inducción, 11-dic-2026).
assert.deepStrictEqual(t.CORREOS_ELIGEN_SEDE, ["lino@supricom.com.ve"]);
assert.strictEqual(t.eligeSedeInventario(" LINO@supricom.com.ve "), true);
assert.strictEqual(t.eligeSedeInventario("otro@supricom.com.ve"), false);
assert.strictEqual(t.eligeSedeInventario(""), false);

// Abierta (lista vacía): por rol y sede.
t.CORREOS_EN_DESARROLLO.length = 0;
assert.strictEqual(t.seccionEnDesarrollo(), false);
assert.strictEqual(t.puedeEntrarInventario("superadmin", 9, ""), true, "el SuperAdmin entra con su sede");
assert.strictEqual(t.puedeEntrarInventario("superadmin", 7, ""), true);
assert.strictEqual(t.puedeEntrarInventario("superadmin", null, ""), false, "sin sede no hay almacén que contar, tampoco el SuperAdmin");
assert.strictEqual(t.puedeEntrarInventario("superadmin", 1, ""), false);
assert.strictEqual(t.puedeEntrarInventario("Gerente de Operaciones", 9, ""), true, "mayúsculas no importan");
assert.strictEqual(t.puedeEntrarInventario("gerente de operaciones", "9", ""), true);
assert.strictEqual(t.puedeEntrarInventario("gerente de operaciones", 10, ""), true, "el de Caracas también (dic-2026)");
assert.strictEqual(t.puedeEntrarInventario("gerente de operaciones", 7, ""), true, "el de Panamá también");
assert.strictEqual(t.puedeEntrarInventario("gerente de operaciones", 1, ""), false, "una compañía sin inventario no");
assert.strictEqual(t.puedeEntrarInventario("gerente de operaciones", null, ""), false, "sin sede no");
assert.strictEqual(t.puedeEntrarInventario("almacen", 9, ""), false, "Almacén cuenta con el QR, no dirige");
assert.strictEqual(t.puedeEntrarInventario("", 9, ""), false);
assert.strictEqual(t.puedeEntrarInventario("vendedor", null, "lino@supricom.com.ve"), true, "quien elige sede entra sin sede propia");
t.CORREOS_EN_DESARROLLO.push(...enDesarrollo);

// ─── La página del teléfono es pública (sin usuario del panel) ───────────
{
  const leer = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
  assert.ok(/RUTAS_PUBLICAS = \[[^\]]*"\/conteo-inventario"/.test(leer("components/providers/auth-provider.tsx")), "/conteo-inventario en RUTAS_PUBLICAS");
  const protegidas = leer("middleware.ts").match(/const isProtectedPath =[\s\S]*?if \(isProtectedPath\)/);
  assert.ok(protegidas && protegidas[0].includes("inventario-fisico"), "no encontré isProtectedPath en el middleware");
  const sinComentarios = protegidas[0].replace(/^\s*\/\/.*$/gm, "");
  assert.ok(!sinComentarios.includes("conteo-inventario"), "el middleware no la protege");
  assert.ok(fs.existsSync(path.join(__dirname, "..", "app/[locale]/conteo-inventario/page.tsx")));
}

// ─── sql/inventario_fisico.sql = las tablas que crea datos.ts ────────────
{
  const leer = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
  const plano = (s) => s.replace(/supricom_panel\./g, "").replace(/\s+/g, " ").replace(/ ?([(),]) ?/g, "$1").trim();
  const enCodigo = [...leer("lib/inventario-fisico/datos.ts").matchAll(/`(CREATE TABLE IF NOT EXISTS [\s\S]*?)`/g)].map((x) => plano(x[1]));
  const enSql = leer("sql/inventario_fisico.sql")
    .replace(/^\s*--.*$/gm, "")
    .split(";")
    .filter((x) => x.includes("CREATE TABLE"))
    .map(plano);
  assert.ok(enCodigo.length >= 10, "no encontré las tablas en datos.ts");
  assert.deepStrictEqual(enSql, enCodigo, "sql/inventario_fisico.sql no es igual a las tablas de datos.ts");
  assert.ok(leer("sql/inventario_fisico.sql").includes(`tienen que salir ${enCodigo.length}`));
}

// ─── El candado del envío de la cola del teléfono ────────────────────────
// Con la cola vacía la función async termina sin esperar nada: un finally
// adentro que suelta el candado corre antes de guardar la promesa, que queda
// puesta para siempre y el teléfono ya no envía nada (dic-2026).
{
  const cola = fs.readFileSync(path.join(__dirname, "..", "lib/inventario-fisico/cola.ts"), "utf8").replace(/\r\n/g, "\n");
  const envio = cola.match(/export function enviarCola[\s\S]*?\n}\n/);
  assert.ok(envio, "no encontré enviarCola");
  assert.ok(!/finally\s*{\s*enCurso = null/.test(envio[0]), "enviarCola no puede soltar el candado en un finally dentro del async");
  assert.ok(/enCurso = envio;[\s\S]*envio\.then\(soltar, soltar\)/.test(envio[0]), "enviarCola guarda la promesa y la suelta al terminar");
  assert.ok(cola.includes("c.corte_at !== corteAt"), "el catálogo guardado solo sirve para su corte");
}

// ─── Sala del registro (quién se sienta en qué silla) ─────────────────────
{
  const fuenteSala = fs.readFileSync(path.join(__dirname, "..", "lib/inventario-fisico/sala.ts"), "utf8");
  const jsSala = ts.transpileModule(fuenteSala, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const ms = { exports: {} };
  new Function("require", "module", "exports", jsSala)(require, ms, ms.exports);
  const s = ms.exports;
  const per = (id, extra = {}) => ({ id, nombre: `P${id}`, activa: true, grupo_numero: null, nombre_at: `2026-12-08T10:00:0${id}Z`, ...extra });

  assert.deepStrictEqual(s.sillasPorGrupo(8, 4), [2, 2, 2, 2]);
  assert.deepStrictEqual(s.sillasPorGrupo(7, 3), [3, 2, 2]);
  assert.deepStrictEqual(s.sillasPorGrupo(5, 0), []);

  // Sin grupos todavía: una silla por persona esperada, en orden de llegada.
  let sala = s.armarSala({ personas: [per(2), per(1)], grupos: [], armados: false, esperadas: 4, numGrupos: null });
  assert.strictEqual(sala.sillas.length, 4);
  assert.ok(sala.sillas.every((x) => x.grupo === null));
  assert.deepStrictEqual(sala.asiento, { 1: 0, 2: 1 }, "se sientan en el orden en que pusieron el nombre");

  // Sin nombre o sacada: no se sienta. Más personas que las esperadas: más sillas.
  sala = s.armarSala({
    personas: [per(1), per(2, { nombre: null }), per(3, { activa: false }), per(4), per(5)],
    grupos: [],
    armados: false,
    esperadas: 2,
    numGrupos: null,
  });
  assert.strictEqual(sala.sillas.length, 3);
  assert.deepStrictEqual(Object.keys(sala.asiento).map(Number).sort(), [1, 4, 5]);

  // 4 grupos de 2: las sillas salen de 4 colores, 2 de cada uno, y los que llegan van en ronda.
  sala = s.armarSala({ personas: [1, 2, 3, 4, 5].map((i) => per(i)), grupos: [], armados: false, esperadas: 8, numGrupos: 4 });
  assert.ok(sala.previsto);
  assert.deepStrictEqual(sala.sillas.map((x) => x.grupo), [1, 1, 2, 2, 3, 3, 4, 4]);
  assert.deepStrictEqual(sala.asiento, { 1: 0, 2: 2, 3: 4, 4: 6, 5: 1 });
  assert.deepStrictEqual(sala.grupos, [1, 2, 3, 4].map((numero) => ({ numero, sillas: 2 })));

  // Grupos armados: cada uno en las sillas de su grupo, el almacenista primero;
  // el que llegó después sin color y las sillas de sobra al final.
  sala = s.armarSala({
    personas: [1, 2, 3, 4, 5].map((i) => per(i)),
    grupos: [
      { numero: 2, almacenista: { id: 4 }, contadores: [{ id: 1 }] },
      { numero: 1, almacenista: { id: 2 }, contadores: [{ id: 3 }, { id: 9 }] },
    ],
    armados: true,
    esperadas: 7,
    numGrupos: 2,
  });
  assert.ok(!sala.previsto);
  assert.deepStrictEqual(sala.sillas.map((x) => x.grupo), [1, 1, 2, 2, null, null, null]);
  assert.deepStrictEqual(sala.asiento, { 2: 0, 3: 1, 4: 2, 1: 3, 5: 4 }, "el 9 no está presente: no ocupa silla");
  const ocupadas = Object.values(sala.asiento);
  assert.strictEqual(new Set(ocupadas).size, ocupadas.length, "nadie comparte silla");
}

// ─── Chat de cada grupo con quien dirige ─────────────────────────────────
{
  assert.strictEqual(t.limpiarTextoChat("  hola   mundo  "), "hola mundo");
  assert.strictEqual(t.limpiarTextoChat("a\r\n\r\n\r\n\r\nb"), "a\n\nb", "como mucho una línea en blanco");
  assert.strictEqual(t.limpiarTextoChat("uno\n dos "), "uno\ndos", "respeta los saltos de línea");
  assert.strictEqual(t.limpiarTextoChat(null), "");
  assert.strictEqual(t.errorTextoChat("   \n  "), "Escribe el mensaje");
  assert.strictEqual(t.errorTextoChat("Necesito ayuda"), null);
  assert.strictEqual(t.errorTextoChat("x".repeat(t.MAX_TEXTO_CHAT)), null);
  assert.ok(t.errorTextoChat("x".repeat(t.MAX_TEXTO_CHAT + 1)));
  for (const f of t.FRASES_CHAT) assert.strictEqual(t.errorTextoChat(f), null, `la frase «${f}» se puede mandar`);
  assert.strictEqual(t.nombreResponsable("Dev SA (lino@supricom.com.ve)"), "Dev SA", "el teléfono no ve el correo");
  assert.strictEqual(t.nombreResponsable("María (Almacén)"), "María (Almacén)", "un paréntesis sin correo se queda");
  assert.strictEqual(t.nombreResponsable(null), "Responsable del inventario");
  assert.strictEqual(t.tituloSala(3), "Grupo 3");
  assert.strictEqual(t.tituloSala(0), "Sin grupo");
  assert.notStrictEqual(t.lectorPanel, t.lectorTelefono(1));

  const leer = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
  const chat = leer("lib/inventario-fisico/chat.ts");
  assert.ok(/avisar\(\{ jornada_id: jornadaId, tipo: "chat" \}\)/.test(chat), "cada mensaje avisa en vivo");
  assert.ok(chat.includes("uuidValido(uuid)"), "un reenvío no duplica el mensaje");
  // El monitor y el historial no se recargan por un mensaje del chat.
  const monitor = leer("components/inventario-fisico/Monitor.tsx");
  assert.strictEqual((monitor.match(/a\.tipo !== "chat"/g) || []).length, 2, "el monitor y el historial ignoran el chat");
  // El teléfono manda a su ruta con la llave; la del panel pide quien dirige.
  assert.ok(leer("app/api/inventario-fisico/telefono/chat/route.ts").includes("requireTelefono"));
  assert.ok(leer("app/api/inventario-fisico/chat/route.ts").includes("requireSupervisor"));
}

// ─── Resultado final (no se pasa a Odoo, se ve en el panel) ──────────────
{
  const f = (estado, odoo, resultado, extra = {}) => ({ estado, odoo, resultado, costo: 10, danadas: 0, encontrada: false, ...extra });
  const filas = [
    f("cuadra", 5, 5),
    f("corregido", 8, 8),
    f("confirmado", 10, 12), // sobran 2
    f("decidido", 4, 1, { costo: null }), // faltan 3, sin costo
    f("confirmado", 3, 0, { danadas: 1 }), // faltan 3
    f("decidir", 6, null),
    f("en_reconteo", 2, null),
    f("pendiente", null, null),
    f("sin_codigo", null, 7, { costo: null, encontrada: true }),
  ];
  const r = t.resumenResultado(filas);
  assert.strictEqual(r.productos, 9);
  assert.strictEqual(r.resueltos, 5, "cuadra, corregido, confirmado y decidido");
  assert.strictEqual(r.cuadran, 2, "corregido cuenta como igual a Odoo");
  assert.strictEqual(r.con_diferencia, 3);
  assert.strictEqual(r.exactitud, 40);
  assert.strictEqual(r.por_decidir, 1);
  assert.strictEqual(r.pendientes, 2, "en reconteo y sin contar");
  assert.strictEqual(r.sin_codigo, 1);
  assert.strictEqual(r.unidades_sin_codigo, 7);
  assert.deepStrictEqual(r.sobrantes, { productos: 1, unidades: 2, valor: 20 });
  assert.deepStrictEqual(r.faltantes, { productos: 2, unidades: 6, valor: 30 }, "el sin costo suma unidades, no valor");
  assert.strictEqual(r.unidades_odoo, 30);
  assert.strictEqual(r.unidades_final, 26);
  assert.strictEqual(r.sin_costo, 1);
  assert.strictEqual(r.valor_odoo, 260);
  assert.strictEqual(r.valor_final, 250);
  assert.strictEqual(r.danadas, 1);
  assert.strictEqual(r.encontrados, 1);
  assert.strictEqual(t.resumenResultado([]).exactitud, null, "sin resueltos no hay exactitud");
  assert.strictEqual(t.diferenciaFinal(f("confirmado", 0.1, 0.3)), 0.2, "redondea los decimales");
  assert.strictEqual(t.diferenciaFinal(f("decidir", 6, null)), null);

  const cuantos = (filtro) => filas.filter((x) => t.pasaFiltroResultado(x, filtro)).length;
  assert.strictEqual(cuantos("todos"), 9);
  assert.strictEqual(cuantos("diferencias"), 3);
  assert.strictEqual(cuantos("sobrantes"), 1);
  assert.strictEqual(cuantos("faltantes"), 2);
  assert.strictEqual(cuantos("danadas"), 1);
  assert.strictEqual(cuantos("encontrados"), 1);
  assert.strictEqual(cuantos("sin_codigo"), 1);
  assert.strictEqual(cuantos("sin_terminar"), 3, "por decidir, en reconteo y sin contar");
  for (const x of t.FILTROS_RESULTADO) assert.ok(t.ETIQUETA_FILTRO_RESULTADO[x], `etiqueta del filtro ${x}`);

  const leer = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
  assert.ok(!leer("lib/inventario-fisico/datos.ts").includes("cerrar_real"), "un inventario real se cierra sin pasar por Odoo");
  const ruta = leer("app/api/inventario-fisico/resultado/route.ts");
  assert.ok(ruta.includes("requireSupervisor"), "el resultado lo ve quien dirige");
  assert.ok(ruta.includes('sesion!.rol === "superadmin"'), "el costo, solo el SuperAdmin");
}

// ─── Movidos en Odoo durante el conteo (solo se lee Odoo) ────────────────
{
  const U = [92, 93];
  const mv = (product_id, cantidad, desde_id, hacia_id, referencia = "WH/X") => ({ product_id, cantidad, desde_id, hacia_id, referencia });
  const e = t.efectoMovimientos(
    [
      mv(1, 5, 8, 92, "WH/IN/1"), // entra
      mv(1, 2, 92, 5, "WH/OUT/1"), // sale
      mv(1, 2, 93, 5, "WH/OUT/1"), // sale desde la Entrada (misma referencia)
      mv(2, 3, 93, 92), // Entrada → Existencia: no cambia nada
      mv(3, 4, 92, 9), // sale
      mv(3, 4, 9, 93), // vuelve: neto 0, pero se movió
      mv(null, 7, 92, 5), // sin producto
      mv(4, 0, 92, 5), // cantidad 0
      mv(5, 1, 7, 8), // no toca el Central
    ],
    U,
  );
  assert.deepStrictEqual(Object.keys(e).sort(), ["1", "3"]);
  assert.deepStrictEqual(e[1], { neto: 1, entradas: 5, salidas: 4, movimientos: 3, referencias: ["WH/IN/1", "WH/OUT/1"] });
  assert.strictEqual(e[3].neto, 0);
  assert.strictEqual(e[3].movimientos, 2);
  assert.strictEqual(t.textoMovido(e[1]), "+1");
  assert.strictEqual(t.textoMovido({ ...e[1], neto: -3 }), "−3");
  assert.strictEqual(t.textoMovido(e[3]), "entró 4 y salió 4");
  const refs = t.efectoMovimientos(
    Array.from({ length: 9 }, (_, i) => mv(6, 1, 1, 92, `R${i}`)),
    U,
  )[6];
  assert.strictEqual(refs.referencias.length, 6, "a lo sumo 6 referencias");
  assert.strictEqual(refs.neto, 9);

  const j = (estado, extra = {}) => ({ estado, corte_at: "2026-12-08T13:00:00.000Z", terminado_at: null, cancelada_at: null, ...extra });
  assert.strictEqual(t.ventanaMovidos({ ...j("preparacion"), corte_at: null }), null, "sin corte no hay ventana");
  assert.deepStrictEqual(t.ventanaMovidos(j("conteo")), { desde: "2026-12-08T13:00:00.000Z", hasta: null });
  assert.deepStrictEqual(
    t.ventanaMovidos(j("conteo", { terminado_at: "2026-12-08T15:00:00.000Z" })).hasta,
    null,
    "un conteo reabierto mira hasta ahora",
  );
  assert.strictEqual(t.ventanaMovidos(j("revision", { terminado_at: "2026-12-08T15:00:00.000Z" })).hasta, "2026-12-08T15:00:00.000Z");
  assert.strictEqual(t.ventanaMovidos(j("cerrada", { terminado_at: "2026-12-08T15:00:00.000Z" })).hasta, "2026-12-08T15:00:00.000Z");
  assert.strictEqual(t.ventanaMovidos(j("cancelada", { cancelada_at: "2026-12-08T14:00:00.000Z" })).hasta, "2026-12-08T14:00:00.000Z");

  const odoo = fs.readFileSync(path.join(__dirname, "..", "lib/inventario-fisico/odoo.ts"), "utf8");
  for (const metodo of odoo.matchAll(/callOdooRPC\w*<[^>]*>\(\s*\w+,\s*"([a-z_]+)"/g)) {
    assert.ok(["search_read", "search_count", "read"].includes(metodo[1]), `el inventario solo lee Odoo (usa ${metodo[1]})`);
  }
  assert.ok(!/callOdooRPC\w*(Como)?\([^)]*"(write|create|unlink)"/.test(odoo), "el inventario no escribe en Odoo");
}

// ─── Acta para firmar ────────────────────────────────────────────────────
{
  const fuenteActa = fs.readFileSync(path.join(__dirname, "..", "lib/inventario-fisico/acta.ts"), "utf8");
  const jsActa = ts.transpileModule(fuenteActa, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const ma = { exports: {} };
  new Function("require", "module", "exports", jsActa)((r) => (r === "@/lib/inventario-fisico/tipos" ? t : require(r)), ma, ma.exports);
  const a = ma.exports;

  const fila = (extra) => ({
    codigo: null,
    nombre: null,
    descripcion: null,
    marca: null,
    product_id: null,
    estado: "cuadra",
    odoo: 0,
    conteo: null,
    reconteo: null,
    resultado: 0,
    costo: null,
    danadas: 0,
    encontrada: false,
    conteo_grupo: null,
    conteo_persona: null,
    reconteo_grupo: null,
    reconteo_persona: null,
    decision: null,
    ...extra,
  });
  const filas = [
    fila({ codigo: "A1", nombre: "Cuadra", product_id: 1, odoo: 5, conteo: 5, resultado: 5 }),
    fila({ codigo: "B2", nombre: "Sobra poco caro", product_id: 2, estado: "confirmado", odoo: 1, conteo: 2, reconteo: 2, resultado: 2, costo: 100, conteo_persona: "Ana", conteo_grupo: 1, reconteo_persona: "Luis", reconteo_grupo: 2 }),
    fila({ codigo: "C3", nombre: "Faltan muchos baratos", product_id: 3, estado: "decidido", odoo: 50, conteo: 40, reconteo: 45, resultado: 42, costo: 1, decision: { cantidad: 42, motivo: "Se vio la caja <rota>", por: "Jefe Uno (jefe@x.com)" }, danadas: 3 }),
    fila({ codigo: "D4", nombre: "Corregido", product_id: 4, estado: "corregido", odoo: 7, conteo: 6, reconteo: 7, resultado: 7 }),
    fila({ descripcion: "Caja sin etiqueta", estado: "sin_codigo", odoo: null, conteo: 3, resultado: 3, encontrada: true, conteo_persona: "Ana", conteo_grupo: 1 }),
  ];
  const difs = a.diferenciasActa(filas, false).map((f) => f.codigo);
  assert.deepStrictEqual(difs, ["C3", "B2"], "sin costo, la diferencia más grande en unidades primero");
  assert.deepStrictEqual(a.diferenciasActa(filas, true).map((f) => f.codigo), ["B2", "C3"], "con costo, la más cara primero");
  assert.strictEqual(a.resolucion(filas[2]), "Decidido por Jefe Uno: Se vio la caja <rota>");
  assert.strictEqual(a.resolucion(filas[1]), "El reconteo dio lo mismo que el conteo");
  assert.strictEqual(a.situacionActa("revision"), "borrador");
  assert.strictEqual(a.situacionActa("cerrada"), "cerrada");
  assert.strictEqual(a.situacionActa("cancelada"), "cancelada");

  const resumen = t.resumenResultado(filas);
  const jornada = (extra = {}) => ({
    id: 9,
    nombre: "Inventario <diciembre>",
    estado: "cerrada",
    es_prueba: false,
    congelar: true,
    congelar_motivo: null,
    creada_por: "Jefe Uno (jefe@x.com)",
    corte_at: "2026-12-08T13:00:00.000Z",
    corte_por: "Jefe Uno (jefe@x.com)",
    terminado_at: "2026-12-08T17:30:00.000Z",
    terminado_por: "Jefe Uno (jefe@x.com)",
    cerrada_at: "2026-12-08T18:00:00.000Z",
    cerrada_por: "Jefe Uno (jefe@x.com)",
    cancelada_at: null,
    cancelada_por: null,
    motivo_cancelacion: null,
    ...extra,
  });
  const datos = (extra = {}) => ({
    jornada: jornada(),
    resumen,
    filas,
    participantes: [
      { grupo: 1, nombre: "Pedro", rol: "almacenista" },
      { grupo: 1, nombre: "Ana", rol: "contador" },
      { grupo: 2, nombre: "Luis", rol: "contador" },
    ],
    conCosto: false,
    firmaParticipantes: true,
    firmantes: [
      { cargo: "Dirigió el inventario", nombre: "Jefe Uno" },
      { cargo: "Auditoría", nombre: "" },
      { cargo: "", nombre: "" },
    ],
    observaciones: "",
    movidos: { 3: { neto: -2, entradas: 0, salidas: 2, movimientos: 1, referencias: ["WH/OUT/77"] } },
    generada: { por: "Jefe Uno (jefe@x.com)", at: "2026-12-08T18:05:00.000Z" },
    ...extra,
  });

  const html = a.htmlActa(datos());
  assert.ok(html.startsWith("<!DOCTYPE html>"));
  assert.ok(html.includes("ACTA DE INVENTARIO FÍSICO"));
  assert.ok(html.includes("Inventario &lt;diciembre&gt;") && !html.includes("<diciembre>"), "escapa el nombre");
  assert.ok(html.includes("Se vio la caja &lt;rota&gt;"), "escapa el motivo");
  assert.ok(!html.includes("jefe@x.com"), "sin correos en el acta");
  assert.ok(!html.includes("BORRADOR") && !html.includes("PRÁCTICA") && !html.includes("CANCELADO"), "cerrada y real: sin sellos");
  assert.ok(html.includes("Diferencias contra Odoo (2)"));
  assert.ok(html.includes("Se movió en Odoo durante el conteo: −2 (WH/OUT/77)"), "marca lo movido en Odoo");
  assert.ok(html.includes("1 producto se movió en Odoo; 1 con diferencia"), "dice cuántos se movieron y cuántos quedaron con diferencia");
  assert.ok(html.includes("Movidos en Odoo durante el conteo (1)") && html.includes("Diferencia −8"), "tabla de los movidos");
  const movidoSinDif = a.htmlActa(datos({ movidos: { 1: { neto: 2, entradas: 2, salidas: 0, movimientos: 1, referencias: ["WH/IN/5"] } } }));
  assert.ok(movidoSinDif.includes("ninguno quedó con diferencia") && movidoSinDif.includes("Igual que Odoo"));
  assert.ok(html.includes("Unidades dañadas (3)"));
  assert.ok(html.includes("Productos sin código: no están en Odoo (1)") && html.includes("Caja sin etiqueta"));
  assert.ok(html.includes("Este inventario no modifica Odoo"));
  assert.ok(!html.includes("Valor según Odoo") && !html.includes("$"), "sin costo no salen valores");
  assert.strictEqual((html.match(/class="firma"/g) || []).length, 2, "una firma vacía (sin cargo ni nombre) no sale");
  assert.ok(html.includes("Nombre: ____"), "firma sin nombre: se escribe a mano");
  assert.ok(html.includes("<th>Firma</th>") || html.includes(">Firma</th>"), "lista de participantes para firmar");
  assert.ok(html.includes("obs vacia"), "sin observaciones salen líneas para escribir");

  const conCosto = a.htmlActa(datos({ conCosto: true, observaciones: "Todo <bien>" }));
  assert.ok(conCosto.includes("Valor según Odoo") && conCosto.includes("$100,00"), "con costo salen los valores");
  assert.ok(conCosto.includes("Todo &lt;bien&gt;") && !conCosto.includes("obs vacia"));

  const sinFirmas = a.htmlActa(datos({ firmaParticipantes: false, movidos: null }));
  assert.ok(!sinFirmas.includes(">Firma</th>") && sinFirmas.includes("<b>Grupo 1:</b> Pedro (almacenista), Ana"));
  assert.ok(!sinFirmas.includes("Se movió en Odoo") && !sinFirmas.includes("Movimientos en Odoo"), "sin lectura de Odoo no lo menciona");
  assert.ok(a.htmlActa(datos({ movidos: {} })).includes("Ninguno"), "nada movido en Odoo: «Ninguno»");

  const borrador = a.htmlActa(datos({ jornada: jornada({ estado: "revision", es_prueba: true }) }));
  assert.ok(borrador.includes("BORRADOR") && borrador.includes("PRÁCTICA"));
  const cancelada = a.htmlActa(datos({ jornada: jornada({ estado: "cancelada", cancelada_at: "2026-12-08T16:00:00.000Z", motivo_cancelacion: "Se fue la luz" }) }));
  assert.ok(cancelada.includes("INVENTARIO CANCELADO") && cancelada.includes("Se fue la luz"));

  // ── Excel del resultado (lib/inventario-fisico/excel.ts)
  const fuenteExcel = fs.readFileSync(path.join(__dirname, "..", "lib/inventario-fisico/excel.ts"), "utf8");
  const jsExcel = ts.transpileModule(fuenteExcel, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText;
  const mx = { exports: {} };
  new Function("require", "module", "exports", jsExcel)(
    (r) => (r === "@/lib/inventario-fisico/tipos" ? t : r === "@/lib/inventario-fisico/acta" ? a : require(r)),
    mx,
    mx.exports,
  );
  const x = mx.exports;
  const filasX = filas.map((f) => ({ ...f, categoria: f.product_id ? "Impresoras" : null }));
  filasX.push({ ...fila({ codigo: "E5", nombre: "Sin terminar", product_id: 5, estado: "contando", odoo: null, resultado: null }), categoria: null });
  filasX[1].marca = "Zeta";
  filasX[2].marca = "Alfa";
  const datosX = (extra = {}) => ({
    jornada: jornada(),
    resumen: t.resumenResultado(filasX),
    filas: filasX,
    participantes: [{ grupo: 1 }, { grupo: 1 }, { grupo: 2 }, { grupo: null }],
    conCosto: false,
    movidos: { 3: { neto: -4, entradas: 0, salidas: 4, movimientos: 1, referencias: ["CENT1/OUT/1"] } },
    generada: { por: "Jefe Uno (jefe@x.com)", at: "2026-12-08T19:00:00.000Z" },
    ...extra,
  });

  assert.strictEqual(x.estadoExcel(filasX[0]), "Igual que Odoo");
  assert.strictEqual(x.estadoExcel(filasX[1]), "Sobra");
  assert.strictEqual(x.estadoExcel(filasX[2]), "Falta");
  assert.strictEqual(x.estadoExcel(filasX[4]), "Sin código");
  assert.strictEqual(x.estadoExcel(filasX[5]), "Sin terminar");
  assert.strictEqual(x.estadoExcel({ estado: "decidir", odoo: 1, resultado: null }), "Por decidir");
  assert.strictEqual(x.quienConto(filasX[1]), "Grupo 1 · Ana / reconteo: Grupo 2 · Luis");
  assert.strictEqual(x.quienConto(filasX[0]), "");
  assert.strictEqual(
    x.observacion(filasX[2], datosX().movidos[3], true),
    "Incluye 3 dañadas. Se movió en Odoo durante el conteo: −4 (CENT1/OUT/1)",
  );
  assert.strictEqual(x.observacion(filasX[4], null, true), "Lo encontraron fuera de su lista. Sin costo en Odoo");
  // Primero lo que falta y después lo que sobra (aunque lo que sobra valga más).
  assert.deepStrictEqual(x.ordenDiferencias(filasX, true).map((f) => f.codigo), ["C3", "B2"]);
  const masFaltas = [...filasX, { ...fila({ codigo: "F6", nombre: "Falta 1", product_id: 6, estado: "confirmado", odoo: 2, conteo: 1, reconteo: 1, resultado: 1 }), categoria: null }];
  assert.deepStrictEqual(x.ordenDiferencias(masFaltas, false).map((f) => f.codigo), ["C3", "F6", "B2"]);

  const plan = x.armarExcel(datosX());
  assert.strictEqual(plan.archivo, "inventario-fisico-valencia-2026-12-08.xlsx");
  assert.deepStrictEqual(plan.tablas.map((tb) => tb.nombre), ["Diferencias", "Inventario completo"]);
  const [dif, inv] = plan.tablas;
  const titulos = (tb) => tb.columnas.map((c) => c.titulo);
  assert.deepStrictEqual(titulos(dif), ["Código", "Producto", "Marca", "Según Odoo", "Contado", "Diferencia", "Cómo se resolvió", "Quién contó", "Observación"]);
  assert.ok(!titulos(inv).some((c) => /costo|valor/i.test(c)), "sin costo no hay columnas de plata");
  assert.ok(titulos(inv).includes("Dañadas"), "hay dañadas: sale la columna");
  assert.deepStrictEqual(dif.filas.map((f) => f[0]), ["C3", "B2"]);
  assert.deepStrictEqual(dif.filas[0].slice(3, 6), [50, 42, -8]);
  assert.strictEqual(dif.filas[0][6], "Decidido por Jefe Uno: Se vio la caja <rota>");
  // Inventario completo: por marca (sin marca al final) y los sin código de últimos.
  assert.deepStrictEqual(inv.filas.map((f) => f[0]), ["C3", "B2", "D4", "A1", "E5", "Sin código"]);
  assert.deepStrictEqual(inv.filas.find((f) => f[0] === "E5").slice(4, 8), [null, null, null, "Sin terminar"]);
  const textoResumen = JSON.stringify(plan.resumen);
  assert.ok(textoResumen.includes("Productos contados") && textoResumen.includes("50 % de exactitud"), textoResumen);
  assert.ok(textoResumen.includes("Productos sin terminar") && textoResumen.includes("Productos sin código (para revisar)"));
  assert.ok(textoResumen.includes("1 con diferencia: revisar si la diferencia viene de ahí"));
  assert.ok(textoResumen.includes("4 personas en 2 grupos"));
  assert.ok(textoResumen.includes("Este inventario no modifica Odoo"));
  assert.ok(!textoResumen.includes(".."), "sin puntos dobles");
  assert.ok(!textoResumen.includes("@") && !JSON.stringify(plan.tablas).includes("@"), "el Excel no lleva correos");
  assert.ok(!textoResumen.includes("Al costo") && !textoResumen.includes("BORRADOR"));

  const conCostoX = x.armarExcel(datosX({ conCosto: true }));
  assert.ok(JSON.stringify(conCostoX.resumen).includes("Al costo de Odoo (USD)"));
  assert.ok(titulos(conCostoX.tablas[0]).includes("Valor de la diferencia (USD)"));
  assert.strictEqual(conCostoX.tablas[0].filas[1][6], 100, "B2: sobra 1 a $100");
  assert.deepStrictEqual(titulos(conCostoX.tablas[1]).slice(-2), ["Costo unitario (USD)", "Valor contado (USD)"]);

  const sinLectura = JSON.stringify(x.armarExcel(datosX({ movidos: null })).resumen);
  assert.ok(sinLectura.includes("No se pudo revisar"));
  assert.ok(!JSON.stringify(x.armarExcel(datosX({ movidos: {} })).resumen).includes("Movidos en Odoo"), "nada movido: no se menciona");
  const practica = x.armarExcel(datosX({ jornada: jornada({ estado: "revision", es_prueba: true }) }));
  assert.strictEqual(practica.archivo, "inventario-fisico-valencia-2026-12-08-practica-borrador.xlsx");
  assert.ok(JSON.stringify(practica.resumen).includes("PRÁCTICA") && JSON.stringify(practica.resumen).includes("BORRADOR"));
  // Otra sede: su almacén en el título y el nombre del archivo, y su hora (Panamá, UTC−5).
  {
    const corte = "2026-12-08T04:30:00.000Z"; // 00:30 del 8 en Venezuela, 23:30 del 7 en Panamá
    const pa = x.armarExcel(datosX({ jornada: jornada({ company_id: 7, corte_at: corte }) }));
    assert.strictEqual(pa.archivo, "inventario-fisico-panama-2026-12-07.xlsx");
    const txt = JSON.stringify(pa.resumen);
    assert.ok(txt.includes("Central de Panamá") && txt.includes("CENT1/Existencias y CENT1/Entrada"), "título de Panamá");
    assert.ok(txt.includes("07/12/2026") && !txt.includes("Central de Valencia"), "hora de Panamá");
    const cc = x.armarExcel(datosX({ jornada: jornada({ company_id: 10, corte_at: corte }) }));
    assert.strictEqual(cc.archivo, "inventario-fisico-caracas-2026-12-08.xlsx");
    assert.ok(JSON.stringify(cc.resumen).includes("Principal de Caracas"));
    const actaPa = a.htmlActa(datos({ jornada: jornada({ company_id: 7, corte_at: corte }) }));
    assert.ok(actaPa.includes("Central de Panamá") && actaPa.includes("En Panamá,") && actaPa.includes("7 de diciembre de 2026"), "acta de Panamá");
    assert.ok(!actaPa.includes("Valencia"), "el acta de Panamá no dice Valencia");
  }
  const todoIgual = x.armarExcel(datosX({ filas: [filasX[0]], resumen: t.resumenResultado([filasX[0]]) }));
  assert.strictEqual(todoIgual.tablas[0].filas.length, 0);
  assert.ok(todoIgual.tablas[0].vacia.includes("No hubo diferencias"));

  // El archivo se escribe y se vuelve a leer con exceljs.
  pendientes.push(
    (async () => {
      const ExcelJS = require("exceljs");
      const buf = await x.libroExcel(x.armarExcel(datosX({ conCosto: true })));
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(buf);
      assert.deepStrictEqual(wb.worksheets.map((w) => w.name), ["Resumen", "Diferencias", "Inventario completo"]);
      const hd = wb.getWorksheet("Diferencias");
      assert.strictEqual(hd.getCell("A1").value, "Código");
      assert.strictEqual(hd.getCell("A2").value, "C3");
      assert.strictEqual(hd.getCell("F2").value, -8);
      assert.ok(String(hd.getCell("F2").numFmt).startsWith("+"), "la diferencia lleva signo");
      const hi = wb.getWorksheet("Inventario completo");
      const igual = [...Array(hi.rowCount).keys()].map((i) => hi.getRow(i + 1)).find((r) => r.getCell(7).value === 0);
      assert.ok(igual && igual.getCell(7).numFmt === "0", "una diferencia de 0 sale «0», sin signo");
      assert.ok(hd.autoFilter, "la tabla tiene filtros");
      assert.strictEqual(hd.views[0].state, "frozen", "el encabezado queda fijo");
      const hr = wb.getWorksheet("Resumen");
      assert.ok(String(hr.getCell("A1").value).startsWith("Inventario físico"));
      const vacio = await x.libroExcel(todoIgual);
      const wb2 = new ExcelJS.Workbook();
      await wb2.xlsx.load(vacio);
      assert.ok(String(wb2.getWorksheet("Diferencias").getCell("A2").value).includes("No hubo diferencias"));
    })(),
  );

  const rutaExcel = fs.readFileSync(path.join(__dirname, "..", "app/api/inventario-fisico/resultado/excel/route.ts"), "utf8");
  assert.ok(rutaExcel.includes("requireSupervisor"), "el Excel pide sesión de quien dirige");
  assert.ok(/rol === "superadmin" && params\.get\("costo"\) === "1"/.test(rutaExcel), "los valores al costo, solo el SuperAdmin y si los pide");

  const ruta = fs.readFileSync(path.join(__dirname, "..", "app/api/inventario-fisico/resultado/route.ts"), "utf8");
  assert.ok(ruta.includes("movidosDurante"), "la ruta del resultado sirve lo movido en Odoo");
}

Promise.all(pendientes)
  .then(() => console.log("check-inventario-fisico: todo bien"))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
