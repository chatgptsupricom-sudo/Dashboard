// Chequeo del modo demo (Odoo falso y enlace firmado):
//   node scripts/check-demo.cjs
// Transpila lib/demo/*.ts con TypeScript (no usa la base ni Odoo).
const fs = require("fs");
const path = require("path");
const ts = require("typescript");
const assert = require("assert");

const cargados = {};
function cargar(rel) {
  if (cargados[rel]) return cargados[rel];
  const fuente = fs.readFileSync(path.join(__dirname, "..", rel), "utf8");
  const js = ts.transpileModule(fuente, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const m = { exports: {} };
  const req = (nombre) => (nombre.startsWith("./") ? cargar(path.join(path.dirname(rel), nombre + ".ts")) : require(nombre));
  new Function("require", "module", "exports", js)(req, m, m.exports);
  cargados[rel] = m.exports;
  return m.exports;
}

const { odooFalso } = cargar("lib/demo/odooFalso.ts");
const { baseDemoValida } = cargar("lib/demo/modo.ts");

// --- La cartera abierta es sobre todo reciente (no «98 % vencida») ---
{
  const abiertas = odooFalso("account.move", "search_read",
    [[["move_type", "=", "out_invoice"], ["state", "=", "posted"], ["payment_state", "in", ["not_paid", "partial"]]]],
    { fields: ["invoice_date_due", "amount_residual", "payment_state"] });
  const todas = odooFalso("account.move", "search_count", [[["move_type", "=", "out_invoice"]]]);
  assert.ok(abiertas.length > 0 && abiertas.length < todas * 0.4, `abiertas ${abiertas.length} de ${todas}`);
  assert.ok(abiertas.every((f) => f.payment_state === "not_paid" || f.payment_state === "partial"));
  const hoy = new Date().toISOString().slice(0, 10);
  const saldo = (fs) => fs.reduce((t, f) => t + f.amount_residual, 0);
  const vencido = saldo(abiertas.filter((f) => f.invoice_date_due < hoy)) / saldo(abiertas);
  assert.ok(vencido < 0.75, `vencido ${Math.round(vencido * 100)} %`);
  const pagadas = odooFalso("account.move", "search_count", [[["payment_state", "=", "paid"]]]);
  assert.ok(pagadas > abiertas.length, "lo cobrado es la mayoría");
}

// --- Siempre lo mismo para el mismo registro ---
const p1 = odooFalso("res.partner", "read", [[12]], { fields: ["name", "vat", "state_id", "user_id"] })[0];
const p2 = odooFalso("res.partner", "read", [[12]], { fields: ["name", "vat"] })[0];
assert.strictEqual(p1.name, p2.name);
assert.strictEqual(p1.vat, p2.vat);
assert.ok(Array.isArray(p1.state_id) && typeof p1.state_id[1] === "string");
assert.doesNotMatch(p1.name, /supricom|office solutions|ofimaster/i, "nada de nombres del grupo");

// --- Selecciones se ajustan al dominio; relaciones y fechas se filtran ---
const hoy = new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);
const mes = hoy.slice(0, 8) + "01";
const facturas = odooFalso("account.move", "search_read", [[
  ["move_type", "in", ["out_invoice", "out_refund"]],
  ["state", "=", "posted"],
  ["company_id", "=", 9],
  ["invoice_date", ">=", mes],
  ["invoice_date", "<=", hoy],
]], { fields: ["name", "state", "move_type", "company_id", "invoice_date", "amount_total", "amount_total_signed", "partner_id"] });
assert.ok(facturas.length > 10, `facturas del mes: ${facturas.length}`);
for (const f of facturas) {
  assert.strictEqual(f.state, "posted");
  assert.ok(["out_invoice", "out_refund"].includes(f.move_type));
  assert.strictEqual(f.company_id[0], 9);
  assert.ok(f.invoice_date >= mes && f.invoice_date <= hoy);
  assert.strictEqual(Math.sign(f.amount_total_signed), f.move_type === "out_refund" ? -1 : 1);
  assert.ok(f.name.startsWith(f.move_type === "out_refund" ? "NC/" : "FAC/"));
}
const cuenta = odooFalso("account.move", "search_count", [[["company_id", "=", 9], ["invoice_date", ">=", mes]]]);
assert.ok(cuenta >= facturas.length);

// --- Un cliente concreto: solo sus facturas ---
const pid = facturas[0].partner_id[0];
const suyas = odooFalso("account.move", "search_read", [[["partner_id", "=", pid]]], { fields: ["partner_id"] });
assert.ok(suyas.length > 0 && suyas.every((f) => f.partner_id[0] === pid));

// --- OR, NOT, child_of e ids ---
const ors = odooFalso("res.partner", "search", [["|", ["id", "=", 3], ["id", "=", 7]]]);
assert.deepStrictEqual(ors, [3, 7]);
const nots = odooFalso("res.partner", "search_count", [["!", ["id", "in", [1, 2, 3]]]]);
assert.strictEqual(nots, 320 - 3);
const almacen = odooFalso("stock.warehouse", "read", [[9]], { fields: ["view_location_id", "lot_stock_id"] })[0];
const ubic = odooFalso("stock.location", "search", [[["id", "child_of", [almacen.view_location_id[0]]], ["usage", "=", "internal"]]]);
assert.ok(ubic.includes(almacen.lot_stock_id[0]));
const quants = odooFalso("stock.quant", "search_read", [[["location_id", "in", ubic]]], { fields: ["product_id", "quantity", "reserved_quantity"] });
assert.ok(quants.length > 50, `quants de Valencia: ${quants.length}`);
assert.ok(quants.every((q) => q.reserved_quantity <= q.quantity));

// --- Productos: marca y nombre coinciden ---
const prod = odooFalso("product.product", "read", [[5]], { fields: ["name", "spiff_brand_id", "default_code", "categ_id"] })[0];
assert.ok(prod.name.startsWith(prod.spiff_brand_id[1].toUpperCase()));

// --- read_group por mes y por relación, lazy y no lazy ---
const porMes = odooFalso("account.move", "read_group", [[["move_type", "=", "out_invoice"]], ["amount_total_signed:sum"], ["invoice_date:month"]], { lazy: false });
assert.ok(porMes.length >= 12);
assert.ok(porMes.every((g) => g.__count > 0 && g.__range["invoice_date:month"].from.length === 10 && g.amount_total_signed > 0));
const total = porMes.reduce((s, g) => s + g.__count, 0);
assert.strictEqual(total, odooFalso("account.move", "search_count", [[]]));
const porVendedor = odooFalso("account.move", "read_group", [[], ["amount_untaxed"], ["invoice_user_id"]], {});
assert.ok(porVendedor.every((g) => Array.isArray(g.invoice_user_id) && g.invoice_user_id_count > 0));
const vacio = odooFalso("account.move", "read_group", [[["id", "=", -1]], ["amount_total:sum"], []], {});
assert.deepStrictEqual([vacio[0].__count, vacio[0].amount_total], [0, 0]);

// --- Líneas de venta: la venta (-balance) sale positiva ---
const lineas = odooFalso("account.move.line", "search_read", [[["move_type", "=", "out_invoice"], ["display_type", "=", "product"]]], { fields: ["balance", "price_subtotal"], limit: 50 });
assert.ok(lineas.every((l) => l.balance < 0 && Math.abs(Math.abs(l.balance) - l.price_subtotal) < 0.01));

// --- Campos con punto: se sigue la relación cuando se filtra por nombre ---
assert.strictEqual(odooFalso("account.move.line", "search_count", [[["partner_id.commercial_partner_id.name", "ilike", "super techno"]]]), 0);
assert.strictEqual(
  odooFalso("account.move.line", "search_count", [[["partner_id.name", "not ilike", "supricom"]]]),
  odooFalso("account.move.line", "search_count", [[]]),
);
const nombreCliente = odooFalso("res.partner", "read", [[pid]], { fields: ["name"] })[0].name;
assert.ok(odooFalso("account.move", "search_count", [[["partner_id.name", "=", nombreCliente]]]) > 0);

// --- Escrituras: contestan y no guardan ---
assert.strictEqual(typeof odooFalso("res.partner", "create", [{ name: "X" }]), "number");
assert.strictEqual(odooFalso("account.move", "write", [[1], { ref: "x" }]), true);
assert.ok(odooFalso("res.partner", "fields_get", [["credit_limit", "user_id"]], {}).user_id.relation === "res.users");

// --- Base de la demo ---
assert.strictEqual(baseDemoValida("supricom_demo"), true);
assert.strictEqual(baseDemoValida("supricom_panel"), false);
assert.strictEqual(baseDemoValida(undefined), false);

// --- Enlace firmado ---
process.env.DEMO_ENLACE_SECRETO = "x".repeat(30);
process.env.DEMO_CLAVE = "clave-de-prueba";
const enlace = cargar("lib/demo/enlace.ts");
const t = enlace.crearEnlaceDemo();
assert.ok(enlace.enlaceDemoValido(t));
assert.ok(!enlace.enlaceDemoValido(t.replace(/.$/, (c) => (c === "A" ? "B" : "A"))));
assert.ok(!enlace.enlaceDemoValido(`${Date.now() - 1}.${t.split(".")[1]}`));
assert.ok(enlace.claveDemoValida("clave-de-prueba"));
assert.ok(!enlace.claveDemoValida("otra"));

console.log("check-demo: ok");
