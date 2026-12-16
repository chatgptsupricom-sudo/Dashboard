// Chequeo del tablero de Inteligencia Comercial (consultas permitidas y puente):
//   node scripts/check-inteligencia-comercial.cjs
// Transpila la lógica pura de lib/inteligencia-negocio/comercial con TypeScript
// y la prueba. No usa la base, Odoo ni internet.
const fs = require("fs");
const path = require("path");
const ts = require("typescript");
const vm = require("vm");
const assert = require("assert");

const DIR = path.join(__dirname, "..", "lib/inteligencia-negocio/comercial");
function cargar(archivo, falsos = {}) {
  const js = ts.transpileModule(fs.readFileSync(path.join(DIR, archivo), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true, resolveJsonModule: true },
  }).outputText;
  const m = { exports: {} };
  const req = (id) => (falsos[id] ? falsos[id] : id.startsWith("./") ? require(path.join(DIR, id)) : require(id));
  new Function("require", "module", "exports", js)(req, m, m.exports);
  return m.exports;
}
const { sqlCambiosPrecio } = cargar("cambiosPrecio.ts");
const { consultaPermitida } = cargar("consultas.ts", { "./cambiosPrecio": { sqlCambiosPrecio } });
const P = cargar("puente.ts");
const plantillas = require(path.join(DIR, "consultas.json"));

// ── Consultas: solo las del tablero, y solo cambian fechas e ids ────────────
const llena = (sql) =>
  sql
    .replace(/\{f\}/g, "2026-04-01")
    .replace(/\{fs\}/g, "'2026-10-30','2026-11-30'")
    .replace(/\{vs\}/g, "(82437,'2026-10-25'::date,34,100),(82437,'2026-10-25'::date,34,101)");
assert.strictEqual(Object.keys(plantillas).length, 16);
for (const [nombre, sql] of Object.entries(plantillas)) {
  assert.ok(/^SELECT /.test(sql), `${nombre} empieza con SELECT`);
  assert.ok(!/\b(INSERT INTO|UPDATE \w+ SET|DELETE FROM|DROP|ALTER|GRANT|COPY|pg_sleep|pg_read)\b/i.test(sql), `${nombre} solo lee`);
  const q = llena(sql);
  assert.strictEqual(consultaPermitida(q)?.nombre, nombre);
  assert.strictEqual(consultaPermitida(q.replace(/ FROM /g, "\n  FROM ")).nombre, nombre, "los saltos de línea no importan");
  assert.strictEqual(consultaPermitida(q + "; SELECT 1"), null);
  assert.strictEqual(consultaPermitida(q + " --"), null);
  assert.strictEqual(consultaPermitida(q.replace("SELECT", "SELECT /* */")), null);
  if (q.includes("2026-04-01")) assert.strictEqual(consultaPermitida(q.replace("2026-04-01", "2026-04-01' OR '1'='1")), null);
}
for (const mala of [null, 5, {}, "", "SELECT login, password FROM res_users", "SELECT 1"]) assert.strictEqual(consultaPermitida(mala), null);
assert.strictEqual(consultaPermitida(llena(plantillas.cambios_pares).replace(",34,100)", ",34,(SELECT 1))")), null);

// «cambios_precio» se ejecuta con su versión rápida, con las fechas del tablero
{
  const total = plantillas.cambios_precio.split("{f}").length - 1;
  let n = 0;
  const q = plantillas.cambios_precio.replace(/\{f\}/g, () => (++n === total ? "2026-05-15" : "2026-03-15"));
  const r = consultaPermitida(q);
  assert.strictEqual(r.nombre, "cambios_precio");
  assert.ok(r.sql.startsWith("SELECT '<<<'||") && r.sql.includes("WITH ev AS MATERIALIZED") && !/[\n$]/.test(r.sql));
  assert.ok(r.sql.includes("pi.write_date>='2026-05-15'") && r.sql.includes("so.date_order>='2026-03-15'"));
  assert.strictEqual(r.sql.match(/\d{4}-\d{2}-\d{2}/g).length, 2);
  assert.ok(!/\b(INSERT INTO|UPDATE \w+ SET|DELETE FROM|DROP|ALTER|GRANT|COPY|pg_sleep|pg_read)\b/i.test(r.sql));
  // Si las fechas no vienen como se espera, va la del tablero.
  const rara = q.replace("2026-03-15", "2026-03-16");
  assert.strictEqual(consultaPermitida(rara).sql, rara);
  // Las demás se ejecutan tal cual.
  assert.strictEqual(consultaPermitida(llena(plantillas.productos)).sql, llena(plantillas.productos));
}

// ── El HTML se sirve aislado y con el puente antes que sus scripts ─────────
assert.ok(/^sandbox /.test(P.CSP_TABLERO) && !P.CSP_TABLERO.includes("allow-same-origin"));
assert.ok(P.CSP_TABLERO.includes("frame-ancestors 'self'"));
const html = "<!doctype html><html><head><title>x</title><script>app()</script></head><body></body></html>";
assert.ok(P.conPuente(html).startsWith("<!doctype html><html><head><script>(function () {"));
assert.ok(P.conPuente("<!doctype html><style></style>").startsWith("<!doctype html><script>"));
assert.ok(P.conPuente("<div>x</div>").startsWith("<script>"));
assert.ok(P.errorTablero("%PDF-1.7"));
assert.ok(P.errorTablero(html));
assert.strictEqual(P.errorTablero('<!doctype html><script id="seed">{}</script><script>const Engine = {}</script>'), null);
assert.ok(P.esColeccion("mercado_cargas") && !P.esColeccion("users_config") && !P.esColeccion(["mercado_cargas"]));

// ── Secciones del menú «Inteligencia de Mercado» ───────────────────────────
{
  const { SECCIONES_MERCADO, SECCIONES_MENU, rutaDeVista, vistaDeRuta } = cargar("secciones.ts");
  assert.strictEqual(new Set(SECCIONES_MERCADO.map((s) => s.slug)).size, SECCIONES_MERCADO.length);
  for (const s of SECCIONES_MERCADO) assert.strictEqual(vistaDeRuta("/es" + rutaDeVista(s.vista)), s.vista);
  assert.strictEqual(vistaDeRuta("/es/inteligencia_negocio/precios/nada"), "inicio");
  assert.strictEqual(vistaDeRuta("/es/inteligencia_negocio"), "inicio");
  assert.strictEqual(rutaDeVista("nada"), null);
  // Inicio y Modificaciones no salen en el menú, pero sus páginas siguen abriendo
  assert.deepStrictEqual(SECCIONES_MENU.map((s) => s.slug), ["benchmark", "evolucion", "estructura", "surtido", "portafolio", "demanda", "cargas"]);
  assert.strictEqual(vistaDeRuta("/es/inteligencia_negocio/precios/modificaciones"), "modificaciones");
}

// ── Historial de cargas: solo entra lo que tiene forma de lista de precios ──
{
  const { validarCarga, MAX_RENGLONES } = cargar("cargasTipos.ts");
  const bien = { tipo: "carga", competidor: " KODE ", corte: "2026-11-30", archivo: "KODE\n nov.xlsx", iva: true, renglones: [["L3250", "EPSON", "Impresora", 225, 4, "KODE", "2026-11-30"], ["X", "", "", "nada"], ["Y", "", "", 10, "", "KODE", "ayer"], 5] };
  const r = validarCarga(bien);
  assert.deepStrictEqual([r.competidor, r.archivo, r.iva, r.reemplaza, r.renglones.length], ["KODE", "KODE nov.xlsx", true, false, 2]);
  assert.deepStrictEqual(r.renglones[1], ["Y", "", "", 10, null, "KODE", ""]);
  for (const mal of [null, [], {}, { ...bien, tipo: "otra" }, { ...bien, corte: "30/11/2026" }, { ...bien, competidor: " " }, { ...bien, renglones: null }, { ...bien, renglones: Array(MAX_RENGLONES + 1).fill([]) }])
    assert.strictEqual(typeof validarCarga(mal), "string");
  assert.strictEqual(validarCarga({ tipo: "maestra", renglones: [] }).corte, null);
  assert.strictEqual(validarCarga({ tipo: "eliminacion", corte: "2026-11-30", renglones: [] }).competidor, "");
}

// ── El puente de verdad, con una página de mentira al otro lado ────────────
(async () => {
  const guion = /<script>([\s\S]*)<\/script>/.exec(P.conPuente(""))[1];
  const pedidos = [];
  let oir, cambio;
  const padre = {
    postMessage(m) {
      pedidos.push(m);
      if (!m.accion) return;
      const valor = m.accion === "leer" ? [{ id: "a", datos: { key: "k1" } }, { id: "b", datos: { key: "k2" } }] : { ok: 1 };
      const r = m.accion === "odoo" && m.datos.query === "mala" ? { error: { code: "tool_error", message: "no" } } : { valor };
      setImmediate(() => {
        oir({ source: {}, data: { canal: P.CANAL, id: m.id, valor: "intruso" } });
        oir({ source: padre, data: { canal: P.CANAL, id: m.id, ...r } });
      });
    },
  };
  const lugar = { hash: "", replace(h) { if (h !== this.hash) { this.hash = h; cambio(); } } };
  const w = { parent: padre, fetch: async () => "red", addEventListener: (que, f) => (que === "message" ? (oir = f) : (cambio = f)) };
  w.window = w;
  vm.runInNewContext(guion, { window: w, location: lugar, Response, Map, Promise, Object, Error });
  // El panel dice qué sección se ve; el tablero solo avisa si se cambió desde adentro.
  assert.strictEqual(pedidos.pop().lista, true);
  oir({ source: padre, data: { canal: P.CANAL, ir: "demanda" } });
  assert.deepStrictEqual([lugar.hash, pedidos.length], ["#demanda", 0]);
  lugar.replace("#surtido");
  assert.strictEqual(pedidos.pop().vista, "surtido");
  oir({ source: {}, data: { canal: P.CANAL, ir: "inicio" } });
  assert.strictEqual(lugar.hash, "#surtido");
  const [mcp, db, des] = await Promise.all(["mcp", "db", "downloads"].map((x) => w.claude.use(x)));
  assert.strictEqual(des, null);
  assert.deepStrictEqual(await mcp.callTool("Odoo", "run_readonly_query", { query: "q" }), { ok: 1 });
  await assert.rejects(mcp.callTool("Odoo", "run_readonly_query", { query: "mala" }), (e) => e.code === "tool_error" && e.message === "no");
  await assert.rejects(mcp.callTool("Gmail", "send", {}), (e) => e.code === "capability_disabled");
  const s = await db.collection("mercado_cargas").where("key", "==", "k2").get();
  assert.deepStrictEqual([s.empty, s.docs.length, s.docs[0].id, s.docs[0].data().key], [false, 1, "b", "k2"]);
  await db.collection("fx_tasas").doc("2026-12-15").set({ usdt: 1 });
  await db.collection("fx_tasas").doc("2026-12-15").delete();
  assert.deepStrictEqual(pedidos.slice(-2).map((p) => [p.accion, p.datos.id]), [["guardar", "2026-12-15"], ["borrar", "2026-12-15"]]);
  const cargas = await w.claude.use("cargas");
  await cargas.listar();
  await cargas.guardar({ tipo: "carga" }, "archivo");
  await cargas.original(3);
  assert.deepStrictEqual(pedidos.slice(-3).map((p) => [p.accion, p.datos.id ?? p.datos.archivo]), [["cargas", undefined], ["cargar", "archivo"], ["carga_original", 3]]);
  assert.strictEqual((await w.fetch("data/odoo.json")).status, 404);
  assert.strictEqual(await w.fetch("https://cdn/x"), "red");

  // ── Tasas: el texto sale con la forma que busca el tablero ────────────────
  const pagina =
    '<style>.a{}</style><p>1 USDT hoy, <!-- -->martes</p><p>1.064,00 Bs</p><p>Tasa BCV: <!-- -->939,56 Bs<!-- --> · Brecha</p>' +
    "<table><tr><th>mar, 15 dic.</th><td>1.064,00 Bs</td><td>+13%</td></tr><tr><th>mié, 09 dic.</th><td>1.009,98 Bs</td></tr></table>";
  const t = P.textoTasas(pagina);
  const visto = JSON.stringify({ content: [{ text: t }] }).replace(/\\n/g, "\n");
  const m = visto.match(/(\d{1,3}(?:\.\d{3})*,\d{2})\s*Bs\s*\n+\s*Tasa BCV:\s*(\d{1,3}(?:\.\d{3})*,\d{2})\s*Bs/);
  assert.deepStrictEqual([m[1], m[2]], ["1.064,00", "939,56"]);
  assert.strictEqual([...visto.matchAll(/\|\s*\w{3},\s*(\d{1,2})\s+(\w{3})\.?\s*\|\s*(\d{1,3}(?:\.\d{3})*,\d{2})\s*Bs/g)].length, 2);
  assert.strictEqual(P.textoTasas("<p>mantenimiento</p>"), null);

  // ── Respuesta del MCP: JSON o eventos ─────────────────────────────────────
  const { leerRpc } = cargar("odoo.ts", { "@/lib/agenteia/mcpOauth": {}, "@/lib/demo/modo": {} });
  const msg = { jsonrpc: "2.0", id: 7, result: { content: [] } };
  assert.deepStrictEqual(leerRpc(JSON.stringify(msg), 7), msg);
  assert.deepStrictEqual(leerRpc(`event: message\ndata: {"jsonrpc":"2.0","method":"aviso"}\n\nevent: message\r\ndata: ${JSON.stringify(msg)}\r\n\r\n`, 7), msg);
  assert.strictEqual(leerRpc("", 7), null);
  console.log("OK check-inteligencia-comercial");
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
