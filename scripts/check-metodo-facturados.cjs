// Chequeo de los pedidos facturados sin método de retiro (ticket #11):
//   node scripts/check-metodo-facturados.cjs
// Transpila lib/ventas/metodoFacturadosTipos.ts y arma el correo del flujo de
// n8n con una fila de ejemplo (no usa la base ni Odoo).
const fs = require("fs");
const path = require("path");
const ts = require("typescript");
const assert = require("assert");

const raiz = path.join(__dirname, "..");
const fuente = fs.readFileSync(path.join(raiz, "lib/ventas/metodoFacturadosTipos.ts"), "utf8");
const m = { exports: {} };
new Function("require", "module", "exports", ts.transpileModule(fuente, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText)(require, m, m.exports);
const { leerArranques, facturadoDesde, facturadosPorDespachar, entraAlCorreo, porVendedor, destinatarios, rutaMetodoRetiro } = m.exports;

const venta = (id, uid, invoice_ids) => ({ id, name: `S-${id}`, partner_id: [1, "CLIENTE <A> & HIJOS"], user_id: uid ? [uid, "Ana "] : false, company_id: [9, "V"], invoice_ids });
const factura = (id, create_date) => ({ id, name: `F${id}`, create_date });
const orden = (id, sale) => ({ id, sale_id: [sale, `S-${sale}`] });

// Factura vigente + orden sin egreso; la fecha es la de la primera factura.
const lista = facturadosPorDespachar(
  [venta(1, 5, [11, 12]), venta(2, 5, [13]), venta(3, 6, [14]), venta(4, 0, [15]), venta(5, 5, [99])],
  [factura(12, "2026-12-17 12:00:00"), factura(11, "2026-12-17 13:00:00"), factura(13, "2026-12-17 11:00:00"), factura(14, "2026-12-17 10:00:00"), factura(15, "2026-12-17 09:00:00")],
  [orden(101, 1), orden(102, 2), orden(104, 4), orden(105, 5)],
  new Set([102]),
);
assert.deepStrictEqual(lista.map((p) => p.sale_id), [4, 1], "2 tiene egreso, 3 no lleva despacho, 5 no tiene factura vigente");
assert.deepStrictEqual([lista[1].facturas, lista[1].facturado_at, lista[1].vendedor], [["F12", "F11"], "2026-12-17 12:00:00", "Ana"]);
// Varias órdenes: basta con que una no tenga egreso.
assert.strictEqual(facturadosPorDespachar([venta(1, 5, [11])], [factura(11, "x")], [orden(1, 1), orden(2, 1)], new Set([1])).length, 1);

// Sin fecha, o antes de su día, la sede queda apagada; lo mal escrito se dice.
const arr = (txt, hoy = "2027-01-11") => { const r = leerArranques(txt, hoy); return [[...r.vigentes], r.malos]; };
assert.deepStrictEqual(arr(undefined), [[], []]);
assert.deepStrictEqual(arr(" 9 = 2027-01-11 , 10=2027-02-01"), [[[9, "2027-01-11"]], []]);
assert.deepStrictEqual(arr("9=2027-01-12"), [[], []]);
assert.deepStrictEqual(arr("9=11/01/2027,8=2027-01-01,10=2027-02-30,7=2027-01-01"), [[[7, "2027-01-01"]], ["9=11/01/2027", "8=2027-01-01", "10=2027-02-30"]]);
assert.strictEqual(facturadoDesde([{ fecha: "2027-01-10" }], "2027-01-11"), false);
assert.strictEqual(facturadoDesde([{ fecha: "2027-01-10" }, { fecha: "2027-01-11" }], "2027-01-11"), true);
assert.strictEqual(facturadoDesde([{ fecha: "2027-01-11" }, { fecha: null }], undefined), false);

// Lo facturado hace días no manda correo al prender el aviso.
const ahora = new Date("2026-12-17T16:00:00Z");
assert.strictEqual(entraAlCorreo({ facturado_at: "2026-12-17 15:59:00.123" }, ahora), true);
assert.strictEqual(entraAlCorreo({ facturado_at: "2026-12-14T16:00:01" }, ahora), true);
assert.strictEqual(entraAlCorreo({ facturado_at: "2026-12-14 15:59:59" }, ahora), false);

assert.deepStrictEqual([...porVendedor(lista).keys()], [0, 5]);

// Con copia a la gerencia; sin vendedor, a la gerencia; sin nadie, no sale.
assert.deepStrictEqual(destinatarios("Ana@x.com", ["G@x.com", "ana@x.com"]), { para: "ana@x.com", copias: ["g@x.com"] });
assert.deepStrictEqual(destinatarios(null, ["g@x.com", "h@x.com"]), { para: "g@x.com", copias: ["h@x.com"] });
assert.strictEqual(destinatarios(null, [""]), null);

assert.strictEqual(rutaMetodoRetiro("Vendedor"), "/vendedores/metodo-retiro");
assert.strictEqual(rutaMetodoRetiro("Asistente de Ventas"), "/gerente_venta/metodo-retiro");

// El correo del flujo de n8n, con lo que guarda el panel.
const flujo = JSON.parse(fs.readFileSync(path.join(raiz, "scripts/n8n-metodo-retiro-faltante.json"), "utf8"));
const nodo = (n) => flujo.nodes.find((x) => x.name === n).parameters;
const correr = (n, json) => new Function("$json", "Buffer", nodo(n).jsCode)(json, Buffer);
assert.deepStrictEqual(correr("Validar", { body: { evento: "metodo_retiro_faltante", aviso_id: "7" } }), { json: { id: 7 } });
assert.strictEqual(correr("Validar", { body: { evento: "otro", aviso_id: 7 } }), null);
const fila = { id: 7, company_id: 9, vendedor: "Ana", para: "ana@x.com", copias: "g@x.com,h@x.com", enlace: "https://p.test/es/vendedores/metodo-retiro", pedidos_json: JSON.stringify(lista.map((p) => ({ pedido: p.pedido, cliente: p.cliente, facturas: p.facturas }))) };
const correo = correr("Armar correo", fila).json;
const mime = Buffer.from(correo.raw, "base64url").toString("utf8");
const partes = mime.split("\r\n--").slice(1, 3).map((x) => Buffer.from(x.split("\r\n\r\n")[1].replace(/\s/g, ""), "base64").toString("utf8"));
assert.ok(/^To: ana@x\.com\r\nCc: g@x\.com, h@x\.com\r\n/m.test(mime));
assert.strictEqual(correo.asunto, "2 pedidos se facturaron sin método de retiro");
assert.ok(partes[0].includes("- S-1 · CLIENTE <A> & HIJOS · Factura F12, F11") && partes[0].includes(fila.enlace));
assert.ok(partes[1].includes("CLIENTE &lt;A&gt; &amp; HIJOS") && !partes[1].includes("<A>") && partes[1].includes(`href="${fila.enlace}"`));
assert.strictEqual(correr("Armar correo", { ...fila, pedidos_json: "[]" }), null);
if (process.argv[2] === "--html") fs.writeFileSync(process.argv[3], partes[1]);

console.log("Facturados sin método de retiro: OK");
