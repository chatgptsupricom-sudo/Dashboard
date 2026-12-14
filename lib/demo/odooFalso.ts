/**
 * Odoo falso del modo demo (`lib/demo/modo.ts`).
 *
 * Contesta las mismas llamadas JSON-RPC que el panel le hace a Odoo
 * (search_read, read, search, search_count, read_group, name_search,
 * fields_get…) con registros inventados, sin tocar ningún Odoo.
 *
 * Cómo inventa:
 *  - Cada modelo tiene un juego fijo de ids (cuántos, en `CANTIDAD`).
 *  - Cada campo de cada registro sale de una semilla (modelo + id + campo), así
 *    que el cliente 12 se llama igual en todas las pantallas. El tipo del
 *    campo se adivina por su nombre (`tipoDe`): `partner_id` es un many2one a
 *    res.partner, `amount_total` un monto, `invoice_date` una fecha…
 *  - El dominio se evalúa de verdad sobre los ids, las relaciones, las fechas,
 *    los montos y los textos (un filtro por mes trae las facturas de ese mes).
 *  - Los campos de selección y los booleanos (state, move_type, active…) no se
 *    filtran: se «ajustan» a lo que pide el dominio. Si la consulta pide
 *    facturas publicadas de cliente, las que trae son publicadas de cliente.
 *    Por eso la misma factura puede salir con otro estado en otra consulta:
 *    es una demo, no tiene que cuadrar al centavo.
 *  - Las escrituras (create, write, unlink, action_*) contestan como si
 *    hubieran funcionado y no guardan nada.
 */

import {
  CATEGORIAS,
  CIUDADES,
  ESTADOS,
  MARCAS,
  azar,
  correoDe,
  elegir,
  entero,
  nombreEmpresa,
  nombrePersona,
  redondear,
  sesgado,
  tiposDe,
} from "./azar";

type Valor = any;

// ---------------------------------------------------------------------------
// Ids de cada modelo
// ---------------------------------------------------------------------------

const CANTIDAD: Record<string, number> = {
  "res.partner": 320,
  "res.users": 30,
  "product.product": 450,
  "product.template": 450,
  "account.move": 2600,
  "account.move.line": 9000,
  "sale.order": 900,
  "sale.order.line": 3500,
  "purchase.order": 120,
  "purchase.order.line": 700,
  "stock.picking": 1100,
  "stock.move": 4000,
  "stock.move.line": 4500,
  "stock.quant": 1300,
  "stock.lot": 800,
  "account.payment": 1400,
  "account.partial.reconcile": 1500,
  "account.bank.statement.line": 900,
  "spiff.brand": MARCAS.length,
  "product.category": CATEGORIAS.length,
  "account.journal": 14,
  "account.account": 40,
  "account.payment.term": 6,
  "res.country.state": ESTADOS.length,
  "mail.message": 600,
  "mail.activity": 120,
  "ir.attachment": 200,
  "crm.team": 4,
  "uom.uom": 5,
  "product.pricelist": 6,
  "product.pricelist.item": 900,
  "account.tax": 6,
  "hr.employee": 60,
};

/** Bodegas: id → [vista, existencias, entrada] (las de las sedes, como en Odoo). */
const ALMACENES: Record<number, [number, number, number]> = {
  9: [309, 92, 93],
  10: [310, 102, 103],
  7: [307, 72, 73],
  40: [340, 140, 141],
  1: [301, 11, 12],
  2: [302, 21, 22],
  3: [303, 31, 32],
};
const UBICACIONES_PRINCIPALES = [92, 102, 72, 93, 103, 73, 140];
const UBICACION_CLIENTES = 5;
const UBICACION_PROVEEDORES = 4;

const IDS_FIJOS: Record<string, number[]> = {
  "res.company": [9, 10, 7],
  "res.currency": [1, 2, 3],
  "res.country": [1, 2],
  "stock.warehouse": Object.keys(ALMACENES).map(Number),
  "stock.location": [
    UBICACION_PROVEEDORES,
    UBICACION_CLIENTES,
    ...Object.values(ALMACENES).flat(),
    ...Array.from({ length: 20 }, (_, i) => 400 + i),
  ],
};

const cacheIds = new Map<string, number[]>();
function idsDe(modelo: string): number[] {
  let ids = cacheIds.get(modelo);
  if (!ids) {
    ids = IDS_FIJOS[modelo] ?? Array.from({ length: CANTIDAD[modelo] ?? 60 }, (_, i) => i + 1);
    cacheIds.set(modelo, ids);
  }
  return ids;
}

const NOMBRES_SEDE: Record<number, string> = {
  9: "DEMO COMERCIAL VALENCIA, C.A.",
  10: "DEMO COMERCIAL CARACAS, C.A.",
  7: "DEMO COMERCIAL PANAMÁ, S.A.",
};

// ---------------------------------------------------------------------------
// Tipos de campo (por el nombre)
// ---------------------------------------------------------------------------

const RELACIONES: Record<string, string> = {
  partner_id: "res.partner",
  commercial_partner_id: "res.partner",
  partner_shipping_id: "res.partner",
  partner_invoice_id: "res.partner",
  parent_id: "res.partner",
  owner_id: "res.partner",
  product_id: "product.product",
  product_tmpl_id: "product.template",
  company_id: "res.company",
  user_id: "res.users",
  invoice_user_id: "res.users",
  salesperson_id: "res.users",
  create_uid: "res.users",
  write_uid: "res.users",
  author_id: "res.partner",
  categ_id: "product.category",
  category_id: "product.category",
  currency_id: "res.currency",
  company_currency_id: "res.currency",
  journal_id: "account.journal",
  destination_journal_id: "account.journal",
  account_id: "account.account",
  location_id: "stock.location",
  location_dest_id: "stock.location",
  view_location_id: "stock.location",
  lot_stock_id: "stock.location",
  wh_input_stock_loc_id: "stock.location",
  state_id: "res.country.state",
  country_id: "res.country",
  move_id: "account.move",
  reversed_entry_id: "account.move",
  order_id: "sale.order",
  sale_id: "sale.order",
  purchase_id: "purchase.order",
  spiff_brand_id: "spiff.brand",
  warehouse_id: "stock.warehouse",
  picking_id: "stock.picking",
  picking_type_id: "stock.picking.type",
  lot_id: "stock.lot",
  payment_term_id: "account.payment.term",
  invoice_payment_term_id: "account.payment.term",
  property_payment_term_id: "account.payment.term",
  team_id: "crm.team",
  pricelist_id: "product.pricelist",
  property_product_pricelist: "product.pricelist",
  uom_id: "uom.uom",
  product_uom: "uom.uom",
  product_uom_id: "uom.uom",
  tax_ids: "account.tax",
  tax_id: "account.tax",
  sale_line_ids: "sale.order.line",
  invoice_line_ids: "account.move.line",
  line_ids: "account.move.line",
  order_line: "sale.order.line",
  move_ids: "stock.move",
  move_line_ids: "stock.move.line",
  invoice_ids: "account.move",
  picking_ids: "stock.picking",
  child_ids: "res.partner",
  company_ids: "res.company",
  employee_id: "hr.employee",
  department_id: "hr.department",
  debit_move_id: "account.move.line",
  credit_move_id: "account.move.line",
  statement_line_id: "account.bank.statement.line",
  payment_id: "account.payment",
  res_id: "res.partner",
};

/** Relaciones que en un registro van como many2one aunque no terminen en _id. */
const M2O_SIN_SUFIJO = new Set(["property_product_pricelist", "product_uom"]);
/** Relaciones que van como lista de ids aunque no terminen en _ids. */
const X2M_SIN_SUFIJO = new Set(["order_line", "tax_id"]);

const DATETIME = new Set([
  "create_date", "write_date", "date_order", "scheduled_date", "date_done", "date_deadline",
  "in_date", "date_approve", "date_planned", "last_update", "login_date", "effective_date",
]);

const TEXTO = new Set([
  "name", "display_name", "complete_name", "default_code", "barcode", "vat", "ref", "email", "phone",
  "mobile", "login", "street", "street2", "city", "zip", "origin", "invoice_origin", "payment_reference",
  "code", "narration", "comment", "website", "function", "lot_name", "description", "body", "subject",
  "memo", "payment_description", "nro_ctrl", "l10n_latam_document_number", "partner_name", "x_rif_cliente",
  "lang", "symbol", "res_model", "model", "summary", "note", "client_order_ref", "invoice_name",
]);

type Tipo =
  | "id"
  | "m2o"
  | "x2m"
  | "fecha"
  | "fechahora"
  | "monto"
  | "cantidad"
  | "bool"
  | "texto"
  | "binario"
  | "seleccion";

function tipoDe(modelo: string, campo: string): Tipo {
  if (campo === "id") return "id";
  if (/^(image|avatar|logo|datas)/.test(campo) || campo.endsWith("_image")) return "binario";
  if (campo.endsWith("_ids") || X2M_SIN_SUFIJO.has(campo)) return "x2m";
  if (campo.endsWith("_id") || M2O_SIN_SUFIJO.has(campo)) return "m2o";
  if (TEXTO.has(campo)) return "texto";
  if (DATETIME.has(campo) || (campo === "date" && /^(stock\.|mail\.)/.test(modelo))) return "fechahora";
  if (campo === "date" || campo.startsWith("date_") || campo.endsWith("_date") || campo.includes("_date_")) return "fecha";
  if (/^(is_|has_)|^active$|^reconciled$|^sale_ok$|^purchase_ok$|^is_matched$/.test(campo)) return "bool";
  if (/(qty|quantity|_count$|^count$|_rank$|^sequence$|^days$|^nb_|^delay)/.test(campo)) return "cantidad";
  if (/(amount|total|price|balance|debit|credit|cost|residual|subtotal|value|limit|_signed$|^tax_|margin|monto|^rate$|inverse_rate)/.test(campo))
    return "monto";
  return "seleccion";
}

/** Modelo destino de una relación; si no se conoce, uno genérico con 60 registros. */
function relacionDe(campo: string): string {
  const base = campo.endsWith("_ids") ? campo.slice(0, -1) : campo;
  return RELACIONES[campo] || RELACIONES[base] || `demo.${base.replace(/_ids?$/, "")}`;
}

// ---------------------------------------------------------------------------
// Valores de selección
// ---------------------------------------------------------------------------

function opcionesDe(modelo: string, campo: string): string[] {
  switch (campo) {
    case "state":
      if (modelo === "account.move" || modelo === "account.payment") return ["posted", "posted", "posted", "draft", "cancel"];
      if (modelo === "sale.order") return ["sale", "sale", "sale", "draft", "sent", "cancel"];
      if (modelo === "purchase.order") return ["purchase", "purchase", "done", "draft"];
      if (modelo.startsWith("stock.")) return ["done", "done", "assigned", "confirmed", "cancel"];
      return ["done", "draft"];
    case "move_type":
      return [...Array(10).fill("out_invoice"), "out_refund", "in_invoice", "in_invoice", "in_invoice", "in_refund", "entry"];
    case "payment_state":
      return ["paid", "paid", "not_paid", "partial", "in_payment"];
    case "payment_type":
      return ["inbound", "inbound", "outbound"];
    case "partner_type":
      return ["customer", "customer", "supplier"];
    case "type":
      if (modelo === "account.journal") return ["bank", "cash", "sale", "purchase", "general"];
      if (modelo.startsWith("product.")) return ["product", "consu", "service"];
      if (modelo === "res.partner") return ["contact", "invoice", "delivery"];
      return ["normal"];
    case "detailed_type":
      return ["product", "product", "consu", "service"];
    case "usage":
      return ["internal", "customer", "supplier", "transit", "inventory"];
    case "account_type":
      return ["income", "asset_receivable", "liability_payable", "asset_cash", "expense", "asset_current"];
    case "invoice_status":
      return ["invoiced", "invoiced", "to invoice", "no"];
    case "delivery_status":
      return ["full", "full", "partial", "pending"];
    case "picking_type_code":
      return ["outgoing", "outgoing", "incoming", "internal"];
    case "display_type":
      return modelo === "account.move.line" ? ["product"] : ["line_section"];
    case "company_type":
      return ["company", "company", "company", "person"];
    case "tracking":
      return ["serial", "none", "lot"];
    case "activity_state":
      return ["planned", "today", "overdue"];
    case "priority":
      return ["0", "1"];
    case "lang":
      return ["es_VE"];
    default:
      return ["normal"];
  }
}

// ---------------------------------------------------------------------------
// Fechas
// ---------------------------------------------------------------------------

const DIA_MS = 86_400_000;
const hoy = () => new Date(Date.now() - 4 * 3_600_000); // hora de Caracas

function fechaTexto(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Días atrás desde hoy, cargado a lo reciente (hasta ~18 meses). */
function diasAtras(clave: string): number {
  return Math.floor(540 * Math.pow(azar(clave), 1.6));
}

/** Días desde la fecha del registro (la de la factura). */
function edadDias(modelo: string, id: number): number {
  return diasAtras(`${modelo}|${id}|fecha`);
}

/**
 * Como en una empresa real, lo viejo ya está cobrado: lo reciente queda abierto
 * y casi nada de más de tres meses (si no, la cartera sale «98 % vencida»).
 */
function probabilidadAbierta(edad: number): number {
  if (edad <= 30) return 0.6;
  if (edad <= 60) return 0.3;
  if (edad <= 90) return 0.12;
  return 0.025;
}

/** El estado de cobro de una factura no se «ajusta» al dominio: se filtra de verdad. */
function esCobroNatural(modelo: string, campo: string): boolean {
  return modelo === "account.move" && campo === "payment_state";
}

function estadoDeCobro(modelo: string, id: number): string {
  const r = azar(`${modelo}|${id}|cobro`);
  const abierta = probabilidadAbierta(edadDias(modelo, id));
  if (r >= abierta) return azar(`${modelo}|${id}|enpago`) < 0.08 ? "in_payment" : "paid";
  return r < abierta * 0.3 ? "partial" : "not_paid";
}

// ---------------------------------------------------------------------------
// Valores base de un registro (fijos por modelo + id + campo)
// ---------------------------------------------------------------------------

const cacheBase = new Map<string, Valor>();

const marcaDeProducto = (id: number) => ((id * 7) % MARCAS.length) + 1;
const categoriaDeProducto = (id: number) => ((id * 5 + Math.floor(id / 3)) % CATEGORIAS.length) + 1;

/** Elige un id del modelo destino; los clientes y productos con más movimiento salen más. */
function idRelacionado(modelo: string, campo: string, destino: string, id: number): number {
  const clave = `${modelo}|${id}|${campo}`;
  if (destino === "res.company") {
    const r = azar(clave);
    return r < 0.45 ? 9 : r < 0.8 ? 10 : 7;
  }
  if (destino === "stock.location") {
    if (modelo === "stock.quant" || campo === "location_id") {
      const r = azar(clave);
      if (modelo === "stock.quant" || r < 0.75) return elegir(UBICACIONES_PRINCIPALES, clave + "u");
      return r < 0.85 ? UBICACION_PROVEEDORES : elegir(idsDe(destino), clave);
    }
    // location_dest_id: casi todo sale a clientes
    return azar(clave) < 0.7 ? UBICACION_CLIENTES : elegir(UBICACIONES_PRINCIPALES, clave + "u");
  }
  if (destino === "stock.warehouse") return elegir([9, 10, 7, 40], clave);
  const ids = idsDe(destino);
  const sesgo = destino === "res.partner" || destino.startsWith("product.") ? 1.8 : 1;
  return ids[Math.min(ids.length - 1, Math.floor(ids.length * Math.pow(azar(clave), sesgo)))];
}

function nombreDe(modelo: string, id: number): string {
  return String(base(modelo, id, "name") ?? `${modelo} ${id}`);
}

function m2o(destino: string, id: number | false): [number, string] | false {
  if (!id) return false;
  return [id, nombreDe(destino, id)];
}

function base(modelo: string, id: number, campo: string): Valor {
  const clave = `${modelo}|${id}|${campo}`;
  if (cacheBase.has(clave)) return cacheBase.get(clave);
  const v = generar(modelo, id, campo, clave);
  cacheBase.set(clave, v);
  return v;
}

function nombreRegistro(modelo: string, id: number, clave: string): string {
  const anio = hoy().getUTCFullYear();
  const pad = (n: number, w = 5) => String(n).padStart(w, "0");
  switch (modelo) {
    case "res.company":
      return NOMBRES_SEDE[id] || `DEMO ${id}`;
    case "res.currency":
      return ["USD", "VEF", "PAB"][id - 1] || "USD";
    case "res.country":
      return id === 2 ? "Panamá" : "Venezuela";
    case "res.country.state":
      return ESTADOS[(id - 1) % ESTADOS.length];
    case "res.partner":
      return azar(clave + "p") < 0.12 ? nombrePersona(clave) : nombreEmpresa(clave);
    case "res.users":
    case "hr.employee":
      return nombrePersona(clave);
    case "spiff.brand":
      return MARCAS[(id - 1) % MARCAS.length];
    case "product.category":
      return CATEGORIAS[(id - 1) % CATEGORIAS.length];
    case "product.product":
    case "product.template": {
      const marca = MARCAS[marcaDeProducto(id) - 1];
      const cat = CATEGORIAS[categoriaDeProducto(id) - 1];
      const tipo = elegir(tiposDe(cat), `prod|${id}|t`);
      return `${marca.toUpperCase()} ${tipo} ${marca.slice(0, 2).toUpperCase()}-${100 + ((id * 37) % 900)}`;
    }
    case "account.move":
      return `FAC/${anio}/${pad(id)}`;
    case "sale.order":
      return `S${pad(id)}`;
    case "purchase.order":
      return `P${pad(id)}`;
    case "stock.picking":
      return `CENT1/OUT/${pad(id)}`;
    case "account.payment":
      return `PBNK1/${anio}/${pad(id)}`;
    case "stock.lot":
      return `SN${(azar(clave) * 1e10).toFixed(0).padStart(10, "0")}`;
    case "account.journal":
      return ["Banco Demo Uno", "Banco Demo Dos", "Banco Demo Tres", "Caja Principal", "Ventas", "Compras",
        "Operaciones varias", "Zelle Demo", "Banco Panamá Demo", "Criptos", "Pago 25% IVA", "Retenciones",
        "Caja Chica", "Depósitos"][(id - 1) % 14];
    case "account.account":
      return `${["Caja", "Banco", "Clientes", "Proveedores", "Ventas", "Costo de venta", "Gastos bancarios",
        "Inventario", "IVA por pagar", "Retenciones"][(id - 1) % 10]} ${Math.ceil(id / 10)}`;
    case "account.payment.term":
      return ["Contado", "15 días", "30 días", "45 días", "60 días", "90 días"][(id - 1) % 6];
    case "stock.location": {
      const nombres: Record<number, string> = {
        92: "CENT1/Existencias", 93: "CENT1/Entrada", 102: "PRIN1/Existencias", 103: "PRIN1/Entrada",
        72: "PANA1/Existencias", 73: "PANA1/Entrada", 140: "COLO1/Existencias", 141: "COLO1/Entrada",
        [UBICACION_CLIENTES]: "Partners/Clientes", [UBICACION_PROVEEDORES]: "Partners/Proveedores",
      };
      return nombres[id] || `ALM${id}/Existencias`;
    }
    case "stock.warehouse":
      return { 9: "Central", 10: "Principal", 7: "Central Panamá", 40: "Colón" }[id] || `Almacén ${id}`;
    case "crm.team":
      return ["Ventas Valencia", "Ventas Caracas", "Ventas Panamá", "Mostrador"][(id - 1) % 4];
    case "uom.uom":
      return ["Unidades", "Caja", "Bulto", "Resma", "Kg"][(id - 1) % 5];
    case "product.pricelist":
      return `Lista de Precios ${id}`;
    case "account.tax":
      return ["IVA 16%", "Exento", "ITBMS 7%", "IGTF 3%", "Retención IVA 75%", "ISLR 2%"][(id - 1) % 6];
    default: {
      const etiqueta = modelo.replace(/^demo\./, "").replace(/[._]/g, " ");
      return `${etiqueta.charAt(0).toUpperCase()}${etiqueta.slice(1)} ${id}`;
    }
  }
}

function generar(modelo: string, id: number, campo: string, clave: string): Valor {
  const tipo = tipoDe(modelo, campo);
  const esProducto = modelo === "product.product" || modelo === "product.template";

  switch (tipo) {
    case "id":
      return id;
    case "binario":
      return false;
    case "m2o": {
      if (modelo === "stock.warehouse" && ALMACENES[id]) {
        const [vista, existencias, entrada] = ALMACENES[id];
        if (campo === "view_location_id") return m2o("stock.location", vista);
        if (campo === "lot_stock_id") return m2o("stock.location", existencias);
        if (campo === "wh_input_stock_loc_id") return m2o("stock.location", entrada);
        if (campo === "company_id") return m2o("res.company", id === 40 ? 7 : id);
      }
      if (esProducto && campo === "spiff_brand_id") return m2o("spiff.brand", marcaDeProducto(id));
      if (esProducto && campo === "categ_id") return m2o("product.category", categoriaDeProducto(id));
      if (modelo === "product.product" && campo === "product_tmpl_id") return m2o("product.template", id);
      if (modelo === "res.company" && campo === "currency_id") return m2o("res.currency", id === 7 ? 1 : 1);
      if (campo === "currency_id" || campo === "company_currency_id") return m2o("res.currency", 1);
      if (campo === "country_id") return m2o("res.country", azar(clave) < 0.85 ? 1 : 2);
      if (campo === "parent_id" && modelo === "res.partner") return false;
      if (campo === "uom_id" || campo === "product_uom" || campo === "product_uom_id") return m2o("uom.uom", 1);
      const destino = relacionDe(campo);
      return m2o(destino, idRelacionado(modelo, campo, destino, id));
    }
    case "x2m": {
      const destino = relacionDe(campo);
      const ids = idsDe(destino);
      const n = entero(1, 4, clave + "n");
      return Array.from({ length: n }, (_, i) => elegir(ids, `${clave}|${i}`));
    }
    case "fecha":
    case "fechahora": {
      if (campo === "invoice_date_due" || campo === "date_maturity" || campo === "date_deadline") {
        const desde = base(modelo, id, "invoice_date") || base(modelo, id, "date");
        const d = new Date(String(desde).slice(0, 10) + "T12:00:00Z");
        d.setUTCDate(d.getUTCDate() + elegir([0, 15, 30, 30, 45, 60], clave));
        return tipo === "fecha" ? fechaTexto(d) : `${fechaTexto(d)} 16:00:00`;
      }
      // Todas las fechas de un registro son del mismo día (factura, contabilización…)
      const d = new Date(hoy().getTime() - diasAtras(`${modelo}|${id}|fecha`) * DIA_MS);
      if (tipo === "fecha") return fechaTexto(d);
      const h = entero(12, 22, clave + "h"); // 8 a.m. – 6 p.m. de Caracas, en UTC
      const m = entero(0, 59, clave + "m");
      return `${fechaTexto(d)} ${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00`;
    }
    case "cantidad": {
      if (campo.endsWith("_rank")) return entero(1, 20, clave);
      if (campo === "sequence") return id;
      if (modelo === "stock.quant" && campo === "reserved_quantity") {
        const q = Number(base(modelo, id, "quantity")) || 0;
        return Math.floor(q * sesgado(0, 0.4, clave));
      }
      if (/^qty_available|^virtual_available|^free_qty/.test(campo) || (modelo === "stock.quant" && campo === "quantity"))
        return Math.round(sesgado(0, 320, clave, 1.8));
      if (modelo === "account.move.line" || modelo.endsWith(".order.line") || modelo.startsWith("stock.move"))
        return Math.round(sesgado(1, 40, clave, 2.5));
      return Math.round(sesgado(0, 60, clave, 2));
    }
    case "monto":
      return redondear(montoBase(modelo, id, campo, clave));
    case "bool":
      return campo === "active" || campo === "sale_ok" ? true : azar(clave) < 0.5;
    case "texto":
      return textoBase(modelo, id, campo, clave);
    case "seleccion": {
      if (campo.startsWith("x_")) return false;
      return elegir(opcionesDe(modelo, campo), clave);
    }
  }
}

function montoBase(modelo: string, id: number, campo: string, clave: string): number {
  if (campo === "rate") return 1;
  if (campo === "inverse_rate" || campo.includes("tax_today") || campo === "custom_rate") return redondear(48 + azar(clave) * 2, 4);
  if (campo === "credit_limit") return Math.round(sesgado(0, 60, clave, 1.5)) * 500;
  if (campo === "standard_price" || campo === "cost" || campo === "avg_cost") return sesgado(3, 900, `prod|${id}|costo`, 2.4);
  if (campo === "list_price" || campo === "lst_price" || campo === "fixed_price")
    return sesgado(3, 900, `prod|${id}|costo`, 2.4) * (1.3 + azar(clave) * 0.25);
  if (campo === "price_unit") return sesgado(4, 1200, clave, 2.4);
  if (modelo === "account.move.line") return sesgado(5, 6000, `${modelo}|${id}|monto`, 2.6);
  if (modelo === "res.partner" && campo === "credit") return sesgado(0, 30000, clave, 2.6);
  if (modelo === "stock.quant" && campo === "value") return Number(base(modelo, id, "quantity")) * sesgado(3, 900, clave, 2.4);
  const tope = modelo === "purchase.order" ? 60000 : modelo === "account.payment" ? 18000 : 22000;
  return sesgado(40, tope, `${modelo}|${id}|monto`, 2.4);
}

function textoBase(modelo: string, id: number, campo: string, clave: string): string | false {
  const nombre = () => nombreDe(modelo, id);
  switch (campo) {
    case "name":
      // La tasa del día: su «nombre» es la fecha (una por día hacia atrás).
      if (modelo === "res.currency.rate") return fechaTexto(new Date(hoy().getTime() - (id - 1) * DIA_MS));
      return nombreRegistro(modelo, id, `${modelo}|${id}`);
    case "display_name":
    case "complete_name":
      return nombre();
    case "default_code":
      if (modelo === "product.product" || modelo === "product.template")
        return `${MARCAS[marcaDeProducto(id) - 1].slice(0, 2).toUpperCase()}-${100 + ((id * 37) % 900)}${id % 4 === 0 ? "B" : ""}`;
      return `REF-${id}`;
    case "barcode":
      return `759${String(1e9 + id * 7919).slice(-10)}`;
    case "vat":
    case "x_rif_cliente":
      return `${azar(clave) < 0.85 ? "J" : "V"}-${String(30_000_000 + Math.floor(azar(clave + "r") * 9e6))}-${id % 10}`;
    case "email":
    case "login":
      return modelo === "res.users" ? correoDe(nombre(), "demo-panel.com") : correoDe(nombre());
    case "phone":
    case "mobile":
      return `+58 ${elegir(["412", "414", "424", "416", "241", "212"], clave)}-${String(1_000_000 + Math.floor(azar(clave + "t") * 8_999_999))}`;
    case "street":
      return `Av. ${elegir(["Bolívar", "Principal", "Las Industrias", "Universidad", "Lara", "Libertador"], clave)}, local ${entero(1, 90, clave + "l")}`;
    case "street2":
      return false;
    case "city":
      return elegir(CIUDADES, clave);
    case "zip":
      return String(entero(1000, 6000, clave));
    case "code":
      if (modelo === "account.account") return `${entero(1, 8, clave)}.0${entero(1, 9, clave + "a")}.0${entero(1, 9, clave + "b")}.00${entero(1, 9, clave + "c")}`;
      return `D${id}`;
    case "ref":
    case "payment_reference":
    case "memo":
      return String(100000 + Math.floor(azar(clave) * 899999));
    case "origin":
    case "invoice_origin":
      return `S${String(entero(1, 900, clave)).padStart(5, "0")}`;
    case "lang":
      return "es_VE";
    case "symbol":
      return "$";
    case "website":
      return false;
    default:
      return false;
  }
}

// ---------------------------------------------------------------------------
// Dominio
// ---------------------------------------------------------------------------

type Hoja = [string, string, any];
type Nodo = { y: Nodo[] } | { o: Nodo[] } | { no: Nodo } | { hoja: Hoja };

function parsear(dominio: any[]): Nodo {
  let i = 0;
  const uno = (): Nodo => {
    const t = dominio[i++];
    if (t === "&") return { y: [uno(), uno()] };
    if (t === "|") return { o: [uno(), uno()] };
    if (t === "!") return { no: uno() };
    return { hoja: t as Hoja };
  };
  const todos: Nodo[] = [];
  while (i < dominio.length) todos.push(uno());
  return { y: todos };
}

/** Campos de un registro relacionado que se toman como del propio registro. */
const CAMPOS_RELACIONADOS = new Set(["account_type", "move_type", "payment_state", "partner_type", "payment_type"]);

/** Lo que el dominio pide de cada campo de selección (para «ajustar» el registro). */
type Ajustes = Map<string, { permitidos: Set<any>; excluidos: Set<any> }>;

function recogerAjustes(modelo: string, dominio: any[]): Ajustes {
  const ajustes: Ajustes = new Map();
  for (const t of dominio) {
    if (!Array.isArray(t) || t.length !== 3 || typeof t[0] !== "string") continue;
    const [crudo, op, valor] = t;
    // `account_id.account_type`, `move_id.move_type`…: se ajusta el campo del
    // propio registro con ese nombre (las líneas también tienen move_type).
    const campo = crudo.includes(".") ? crudo.split(".").pop()! : crudo;
    if (crudo.includes(".") && !CAMPOS_RELACIONADOS.has(campo)) continue;
    if (crudo.includes(".") && ajustes.has(campo)) continue;
    if (!crudo.includes(".") && esCobroNatural(modelo, campo)) continue;
    const tipo = tipoDe(modelo, campo);
    if (tipo !== "seleccion" && tipo !== "bool") continue;
    const a = ajustes.get(campo) || { permitidos: new Set(), excluidos: new Set() };
    const lista = Array.isArray(valor) ? valor : [valor];
    if (op === "=" || op === "in") lista.forEach((v) => a.permitidos.add(v));
    if (op === "!=" || op === "not in") lista.forEach((v) => a.excluidos.add(v));
    ajustes.set(campo, a);
  }
  return ajustes;
}

const sinAcentos = (s: any) =>
  String(s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

function comoComparable(v: any): any {
  if (Array.isArray(v) && v.length === 2 && typeof v[0] === "number" && typeof v[1] === "string") return v[0];
  return v;
}

function cumpleHoja(modelo: string, id: number, hoja: Hoja): boolean {
  if (!Array.isArray(hoja) || hoja.length !== 3) return true;
  const [campo, op, valorCrudo] = hoja;
  if (typeof campo !== "string") {
    // [1, '=', 1] / [0, '=', 1]
    return op === "=" ? campo === valorCrudo : true;
  }
  if (campo.includes(".")) return cumpleRuta(modelo, id, hoja);
  const tipo = tipoDe(modelo, campo);
  if ((tipo === "seleccion" || tipo === "bool" || tipo === "binario") && !esCobroNatural(modelo, campo)) return true;
  if (op === "any" || op === "not any") return true;

  let actual = campo === "id" ? id : leer(modelo, id, campo, undefined);
  let valor = valorCrudo;

  if (tipo === "fecha" && typeof valor === "string") valor = valor.slice(0, 10);

  if (op === "child_of" || op === "parent_of") {
    const objetivo = Array.isArray(valor) ? valor : [valor];
    const destino = campo === "id" ? modelo : relacionDe(campo);
    const ampliado = new Set<number>();
    for (const v of objetivo) {
      ampliado.add(Number(v));
      if (destino === "stock.location") {
        for (const [vista, ex, en] of Object.values(ALMACENES)) if (vista === Number(v)) [ex, en].forEach((x) => ampliado.add(x));
      }
    }
    const a = comoComparable(actual);
    return Array.isArray(a) ? a.some((x) => ampliado.has(x)) : ampliado.has(Number(a));
  }

  // Comparar una relación por su nombre (partner_id ilike 'abc')
  if ((tipo === "m2o") && typeof valor === "string" && /like/.test(op)) {
    actual = Array.isArray(actual) ? actual[1] : "";
  } else {
    actual = comoComparable(actual);
  }

  switch (op) {
    case "=":
    case "==":
      if (valor === false) return actual === false || actual === null || actual === undefined;
      if (Array.isArray(actual)) return actual.includes(valor);
      return actual == valor;
    case "!=":
    case "<>":
      if (valor === false) return !(actual === false || actual === null || actual === undefined);
      if (Array.isArray(actual)) return !actual.includes(valor);
      return actual != valor;
    case "in": {
      const lista = Array.isArray(valor) ? valor : [valor];
      if (Array.isArray(actual)) return actual.some((x) => lista.includes(x));
      if (actual === false) return lista.includes(false);
      return lista.some((x) => x == actual);
    }
    case "not in": {
      const lista = Array.isArray(valor) ? valor : [valor];
      if (Array.isArray(actual)) return !actual.some((x) => lista.includes(x));
      return !lista.some((x) => x == actual);
    }
    case "<":
      return actual !== false && actual < valor;
    case "<=":
      return actual !== false && actual <= valor;
    case ">":
      return actual !== false && actual > valor;
    case ">=":
      return actual !== false && actual >= valor;
    case "like":
    case "ilike":
    case "=like":
    case "=ilike":
      return sinAcentos(actual).includes(sinAcentos(valor).replace(/%/g, ""));
    case "not like":
    case "not ilike":
      return !sinAcentos(actual).includes(sinAcentos(valor).replace(/%/g, ""));
    case "=?":
      return valor === false || valor === null || actual == valor;
    default:
      return true;
  }
}

/** Segmentos finales que se comparan de verdad siguiendo la relación (partner_id.name…). */
const RUTA_NATURAL = new Set(["name", "display_name", "vat", "email", "id", "commercial_partner_id", "partner_id"]);

/**
 * `partner_id.name not ilike 'x'`: sigue los many2one hasta el último campo y
 * lo compara. Si el último es otro (move_id.state, account_id.code…), se da
 * por cumplido, como las selecciones.
 */
function cumpleRuta(modelo: string, id: number, [campo, op, valor]: Hoja): boolean {
  const partes = campo.split(".");
  const ultimo = partes[partes.length - 1];
  if (!RUTA_NATURAL.has(ultimo)) return true;
  let m = modelo;
  let actual = id;
  for (const seg of partes.slice(0, -1)) {
    if (tipoDe(m, seg) !== "m2o") return true;
    const v = leer(m, actual, seg, undefined);
    if (!Array.isArray(v)) return /^(not |!=|<>)/.test(op);
    m = relacionDe(seg);
    actual = v[0];
  }
  return cumpleHoja(m, actual, [ultimo, op, valor]);
}

function cumple(modelo: string, id: number, nodo: Nodo): boolean {
  if ("hoja" in nodo) return cumpleHoja(modelo, id, nodo.hoja);
  if ("y" in nodo) return nodo.y.every((n) => cumple(modelo, id, n));
  if ("o" in nodo) return nodo.o.some((n) => cumple(modelo, id, n));
  return !cumple(modelo, id, nodo.no);
}

function filtrar(modelo: string, dominio: any[]): number[] {
  const arbol = parsear(Array.isArray(dominio) ? dominio : []);
  return idsDe(modelo).filter((id) => cumple(modelo, id, arbol));
}

// ---------------------------------------------------------------------------
// Leer un campo (con lo que pide el dominio y los campos que dependen de otros)
// ---------------------------------------------------------------------------

const SIGNO_NEGATIVO = new Set(["out_refund", "in_invoice", "in_receipt"]);

function leer(modelo: string, id: number, campo: string, ajustes: Ajustes | undefined): Valor {
  const ajuste = ajustes?.get(campo);
  if (ajuste) {
    // Con varias opciones permitidas se respeta cuánto sale cada una
    // normalmente (facturas + NC: casi todo facturas, no mitad y mitad).
    const pool = opcionesDe(modelo, campo);
    const delPool = pool.filter((o) => (ajuste.permitidos.size ? ajuste.permitidos.has(o) : !ajuste.excluidos.has(o)));
    const opciones = delPool.length ? delPool : [...ajuste.permitidos];
    if (ajuste.permitidos.size || ajuste.excluidos.size) {
      const lista = opciones.length ? opciones : ["otro"];
      const tipo = tipoDe(modelo, campo);
      if (tipo === "bool" && !ajuste.permitidos.size) return !ajuste.excluidos.has(true);
      return elegir(lista, `${modelo}|${id}|${campo}|ajuste`);
    }
  }
  const l = (c: string) => leer(modelo, id, c, ajustes);

  if (esCobroNatural(modelo, campo)) return estadoDeCobro(modelo, id);

  // Montos que dependen de otros campos del mismo registro
  if (modelo === "account.move" || modelo === "account.payment" || modelo.endsWith(".order")) {
    const total = () => Number(base(modelo, id, "amount_total"));
    const signo = () => (SIGNO_NEGATIVO.has(l("move_type")) ? -1 : 1);
    switch (campo) {
      case "amount_untaxed":
        return redondear(total() / 1.16);
      case "amount_tax":
        return redondear(total() - total() / 1.16);
      case "amount":
        return redondear(total());
      case "amount_residual": {
        const ps = l("payment_state");
        return ps === "paid" || ps === "in_payment" || ps === "reversed" ? 0 : redondear(ps === "partial" ? total() * 0.45 : total());
      }
      case "amount_total_signed":
      case "amount_total_in_currency_signed":
        return redondear(total() * signo());
      case "amount_untaxed_signed":
        return redondear((total() / 1.16) * signo());
      case "amount_tax_signed":
        return redondear((total() - total() / 1.16) * signo());
      case "amount_residual_signed":
        return redondear(Number(l("amount_residual")) * signo());
      case "name": {
        if (modelo !== "account.move") break;
        const tipo = l("move_type");
        const pref = { out_invoice: "FAC", out_refund: "NC", in_invoice: "FACP", in_refund: "NCP", entry: "MISC" }[String(tipo)] || "FAC";
        return `${pref}/${hoy().getUTCFullYear()}/${String(id).padStart(5, "0")}`;
      }
    }
  }

  if (modelo === "account.move.line") {
    const monto = () => Number(base(modelo, id, "price_subtotal"));
    const tipoCuenta = ajustes?.get("account_type")?.permitidos;
    const tipoMovimiento = ajustes?.get("move_type")?.permitidos;
    // Ventas (ingreso) al haber, como en Odoo: `-balance` da la venta.
    const positiva = () => {
      if (tipoCuenta?.size) {
        const t = String([...tipoCuenta][0]);
        // Clientes y proveedores: facturas contra cobros/pagos, queda abierta una parte.
        if (t === "asset_receivable") return azar(`${modelo}|${id}|signo`) < 0.56;
        if (t === "liability_payable") return azar(`${modelo}|${id}|signo`) >= 0.56;
        return t.startsWith("asset") || t.startsWith("expense");
      }
      if (tipoMovimiento?.size) {
        const t = String(l("move_type"));
        return t === "out_refund" || t === "in_invoice";
      }
      // Sin filtro: según la cuenta de la línea, como en una contabilidad sana
      // (bancos y cajas con saldo a favor, ingresos y proveedores al haber).
      const cuenta = l("account_id");
      const tipo = Array.isArray(cuenta) ? String(base("account.account", cuenta[0], "account_type")) : "";
      const r = azar(`${modelo}|${id}|signo`);
      if (tipo === "asset_receivable") return r < 0.56;
      if (tipo === "liability_payable") return r >= 0.56;
      if (tipo.startsWith("asset") || tipo.startsWith("expense")) return r < 0.7;
      return r < 0.3;
    };
    switch (campo) {
      case "balance":
      case "amount_currency":
        return redondear(positiva() ? monto() : -monto());
      case "debit":
        return positiva() ? redondear(monto()) : 0;
      case "credit":
        return positiva() ? 0 : redondear(monto());
      case "price_total":
        return redondear(monto() * 1.16);
      case "price_unit":
        return redondear(monto() / Math.max(1, Number(base(modelo, id, "quantity")) || 1));
      case "amount_residual":
      case "amount_residual_currency":
        return azar(`${modelo}|${id}|abierta`) < probabilidadAbierta(edadDias(modelo, id)) ? redondear(monto() * 1.16) : 0;
    }
  }

  if (modelo.endsWith(".order.line")) {
    const cant = () => Number(base(modelo, id, "product_uom_qty")) || 1;
    if (campo === "price_subtotal") return redondear(cant() * Number(base(modelo, id, "price_unit")));
    if (campo === "price_total") return redondear(cant() * Number(base(modelo, id, "price_unit")) * 1.16);
    if (campo === "qty_delivered" || campo === "qty_invoiced" || campo === "qty_received")
      return Math.floor(cant() * (azar(`${modelo}|${id}|${campo}`) < 0.7 ? 1 : 0.5));
  }

  return base(modelo, id, campo);
}

/** Campos que trae un search_read/read sin `fields`. */
const CAMPOS_POR_DEFECTO = ["id", "name", "display_name", "company_id", "create_date", "write_date"];

function materializar(modelo: string, ids: number[], campos: string[] | undefined, ajustes: Ajustes | undefined) {
  const lista = campos && campos.length ? campos : CAMPOS_POR_DEFECTO;
  return ids.map((id) => {
    const r: Record<string, Valor> = { id };
    for (const c of lista) if (c !== "id") r[c] = leer(modelo, id, c, ajustes);
    return r;
  });
}

// ---------------------------------------------------------------------------
// Orden
// ---------------------------------------------------------------------------

function ordenar(modelo: string, ids: number[], orden: string | undefined, ajustes: Ajustes | undefined): number[] {
  if (!orden) return ids;
  const claves = String(orden)
    .split(",")
    .map((p) => p.trim().split(/\s+/))
    .filter((p) => p[0]);
  const valor = (id: number, campo: string) => {
    const v = campo === "id" ? id : leer(modelo, id, campo, ajustes);
    if (Array.isArray(v)) return typeof v[1] === "string" ? v[1] : v[0];
    return v === false || v === null || v === undefined ? "" : v;
  };
  return [...ids].sort((a, b) => {
    for (const [campo, dir] of claves) {
      const va = valor(a, campo);
      const vb = valor(b, campo);
      if (va === vb) continue;
      const r = va < vb ? -1 : 1;
      return String(dir || "").toLowerCase() === "desc" ? -r : r;
    }
    return 0;
  });
}

// ---------------------------------------------------------------------------
// read_group
// ---------------------------------------------------------------------------

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

function semanaIso(d: Date): [number, number] {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dia = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - dia);
  const inicio = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return [t.getUTCFullYear(), Math.ceil(((t.getTime() - inicio.getTime()) / DIA_MS + 1) / 7)];
}

function grupoFecha(texto: string, granularidad: string, esFechaHora: boolean) {
  if (!texto) return { etiqueta: false as const, desde: "", hasta: "" };
  const d = new Date(texto.slice(0, 10) + "T00:00:00Z");
  let desde: Date;
  let hasta: Date;
  let etiqueta: string;
  switch (granularidad) {
    case "day":
      desde = d;
      hasta = new Date(d.getTime() + DIA_MS);
      etiqueta = `${d.getUTCDate()} ${MESES[d.getUTCMonth()].slice(0, 3)} ${d.getUTCFullYear()}`;
      break;
    case "week": {
      const dia = d.getUTCDay() || 7;
      desde = new Date(d.getTime() - (dia - 1) * DIA_MS);
      hasta = new Date(desde.getTime() + 7 * DIA_MS);
      const [a, s] = semanaIso(d);
      etiqueta = `W${s} ${a}`;
      break;
    }
    case "quarter": {
      const q = Math.floor(d.getUTCMonth() / 3);
      desde = new Date(Date.UTC(d.getUTCFullYear(), q * 3, 1));
      hasta = new Date(Date.UTC(d.getUTCFullYear(), q * 3 + 3, 1));
      etiqueta = `T${q + 1} ${d.getUTCFullYear()}`;
      break;
    }
    case "year":
      desde = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
      hasta = new Date(Date.UTC(d.getUTCFullYear() + 1, 0, 1));
      etiqueta = String(d.getUTCFullYear());
      break;
    default:
      desde = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
      hasta = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
      etiqueta = `${MESES[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  }
  const f = (x: Date) => (esFechaHora ? `${fechaTexto(x)} 04:00:00` : fechaTexto(x));
  return { etiqueta, desde: f(desde), hasta: f(hasta) };
}

function readGroup(modelo: string, args: any[], kw: Record<string, any>) {
  const dominio = kw.domain ?? args[0] ?? [];
  const campos: string[] = kw.fields ?? args[1] ?? [];
  let agrupar: string[] = kw.groupby ?? args[2] ?? [];
  if (typeof agrupar === "string") agrupar = [agrupar];
  const lazy = kw.lazy ?? args[6] ?? true;
  const limite = kw.limit ?? args[4];
  const desplazar = kw.offset ?? args[3] ?? 0;
  const orden = kw.orderby ?? args[5];

  const usados = lazy ? agrupar.slice(0, 1) : agrupar;
  const ajustes = recogerAjustes(modelo, dominio);
  const ids = filtrar(modelo, dominio);

  // Agregados pedidos: "campo", "campo:sum", "alias:sum(campo)"
  const agregados = campos
    .map((c) => {
      const m = /^([\w.]+)(?::(\w+)(?:\(([\w.]+)\))?)?$/.exec(String(c).trim());
      if (!m) return null;
      const [, nombre, func, campoReal] = m;
      const campo = campoReal || nombre;
      if (usados.some((g) => g.split(":")[0] === campo)) return null;
      const t = tipoDe(modelo, campo);
      const f = func || (t === "monto" || t === "cantidad" ? "sum" : null);
      if (!f) return null;
      return { nombre, campo, func: f };
    })
    .filter(Boolean) as { nombre: string; campo: string; func: string }[];

  const grupos = new Map<string, { valores: Record<string, any>; rangos: Record<string, any>; ids: number[] }>();
  for (const id of ids) {
    const valores: Record<string, any> = {};
    const rangos: Record<string, any> = {};
    const llave: string[] = [];
    for (const g of usados) {
      const [campo, gran] = g.split(":");
      const t = tipoDe(modelo, campo);
      const v = leer(modelo, id, campo, ajustes);
      if (t === "fecha" || t === "fechahora") {
        const gf = grupoFecha(String(v || ""), gran || "month", t === "fechahora");
        valores[g] = gf.etiqueta;
        rangos[g] = gf.etiqueta ? { from: gf.desde, to: gf.hasta } : false;
        llave.push(String(gf.desde));
      } else {
        valores[g] = v;
        llave.push(JSON.stringify(Array.isArray(v) ? v[0] : v));
      }
    }
    const k = llave.join("|");
    const grupo = grupos.get(k) || { valores, rangos, ids: [] };
    grupo.ids.push(id);
    grupos.set(k, grupo);
  }

  let salida = [...grupos.values()].map((g) => {
    const r: Record<string, any> = { ...g.valores };
    if (Object.keys(g.rangos).length) r.__range = g.rangos;
    if (lazy && usados[0]) r[`${usados[0].split(":")[0]}_count`] = g.ids.length;
    r.__count = g.ids.length;
    for (const a of agregados) {
      const nums = g.ids.map((id) => {
        const v = leer(modelo, id, a.campo, ajustes);
        return Array.isArray(v) ? v[0] : Number(v) || 0;
      });
      let res: number;
      switch (a.func) {
        case "count":
          res = nums.length;
          break;
        case "count_distinct":
          res = new Set(nums).size;
          break;
        case "max":
          res = Math.max(...nums);
          break;
        case "min":
          res = Math.min(...nums);
          break;
        case "avg":
          res = nums.reduce((s, x) => s + x, 0) / (nums.length || 1);
          break;
        case "array_agg":
          r[a.nombre] = nums;
          continue;
        default:
          res = nums.reduce((s, x) => s + x, 0);
      }
      r[a.nombre] = redondear(res);
    }
    r.__domain = [...dominio];
    return r;
  });

  if (!usados.length) {
    // Sin agrupar: un solo grupo con los totales (aunque no haya registros)
    if (!salida.length) {
      const r: Record<string, any> = { __count: 0, __domain: dominio };
      for (const a of agregados) r[a.nombre] = 0;
      salida = [r];
    }
  } else if (orden) {
    const [campo, dir] = String(orden).split(",")[0].trim().split(/\s+/);
    const v = (r: any) => {
      const x = r[campo] ?? r[usados.find((g) => g.startsWith(campo)) || ""];
      return Array.isArray(x) ? x[1] : x ?? "";
    };
    salida.sort((a, b) => (v(a) < v(b) ? -1 : v(a) > v(b) ? 1 : 0) * (String(dir).toLowerCase() === "desc" ? -1 : 1));
  } else {
    const g0 = usados[0];
    const llaveOrden = (r: any) => (r.__range?.[g0]?.from ?? (Array.isArray(r[g0]) ? r[g0][1] : r[g0])) ?? "";
    salida.sort((a, b) => (llaveOrden(a) < llaveOrden(b) ? -1 : llaveOrden(a) > llaveOrden(b) ? 1 : 0));
  }
  if (desplazar) salida = salida.slice(desplazar);
  if (limite) salida = salida.slice(0, limite);
  return salida;
}

// ---------------------------------------------------------------------------
// fields_get
// ---------------------------------------------------------------------------

const CAMPOS_CONOCIDOS = [
  "name", "display_name", "company_id", "partner_id", "user_id", "state", "date", "amount_total",
  "create_date", "write_date", "active",
];

function fieldsGet(modelo: string, args: any[], kw: Record<string, any>) {
  const pedidos: string[] = kw.allfields ?? args[0] ?? CAMPOS_CONOCIDOS;
  const lista = Array.isArray(pedidos) && pedidos.length ? pedidos : CAMPOS_CONOCIDOS;
  const salida: Record<string, any> = {};
  for (const c of lista) {
    const t = tipoDe(modelo, c);
    const tipo = {
      id: "integer", m2o: "many2one", x2m: "many2many", fecha: "date", fechahora: "datetime", monto: "float",
      cantidad: "float", bool: "boolean", texto: "char", binario: "binary", seleccion: "selection",
    }[t];
    salida[c] = {
      type: tipo,
      string: c.replace(/_/g, " "),
      ...(t === "m2o" || t === "x2m" ? { relation: relacionDe(c) } : {}),
      ...(t === "seleccion" ? { selection: [...new Set(opcionesDe(modelo, c))].map((v) => [v, v]) } : {}),
    };
  }
  return salida;
}

// ---------------------------------------------------------------------------
// Entrada
// ---------------------------------------------------------------------------

let siguienteId = 900_000;

/** Contesta una llamada `execute_kw` como lo haría Odoo, con datos inventados. */
export function odooFalso(modelo: string, metodo: string, args: any[] = [], kwargs: Record<string, any> = {}): any {
  const kw = kwargs || {};
  switch (metodo) {
    case "search_read": {
      const dominio = kw.domain ?? args[0] ?? [];
      const campos = kw.fields ?? args[1];
      const desplazar = kw.offset ?? args[2] ?? 0;
      const limite = kw.limit ?? args[3];
      const orden = kw.order ?? args[4];
      const ajustes = recogerAjustes(modelo, dominio);
      let ids = ordenar(modelo, filtrar(modelo, dominio), orden, ajustes);
      if (desplazar) ids = ids.slice(desplazar);
      if (limite) ids = ids.slice(0, limite);
      return materializar(modelo, ids, campos, ajustes);
    }
    case "search": {
      const dominio = kw.domain ?? args[0] ?? [];
      let ids = ordenar(modelo, filtrar(modelo, dominio), kw.order ?? args[3], undefined);
      const desplazar = kw.offset ?? args[1] ?? 0;
      const limite = kw.limit ?? args[2];
      if (desplazar) ids = ids.slice(desplazar);
      if (limite) ids = ids.slice(0, limite);
      return ids;
    }
    case "search_count":
      return filtrar(modelo, kw.domain ?? args[0] ?? []).length;
    case "read": {
      const crudo = args[0] ?? kw.ids ?? [];
      const ids = (Array.isArray(crudo) ? crudo : [crudo]).map(Number).filter(Boolean);
      return materializar(modelo, ids, kw.fields ?? args[1], undefined);
    }
    case "read_group":
      return readGroup(modelo, args, kw);
    case "name_search": {
      const texto = kw.name ?? args[0] ?? "";
      const dominio = kw.args ?? args[1] ?? [];
      const limite = kw.limit ?? args[3] ?? 100;
      const ids = filtrar(modelo, [...dominio, ["name", "ilike", texto]]).slice(0, limite);
      return ids.map((id) => [id, nombreDe(modelo, id)]);
    }
    case "name_get": {
      const ids = (args[0] ?? []) as number[];
      return ids.map((id) => [id, nombreDe(modelo, id)]);
    }
    case "fields_get":
      return fieldsGet(modelo, args, kw);
    case "default_get":
      return {};
    case "check_access_rights":
      return true;
    case "create": {
      const valores = args[0];
      if (Array.isArray(valores)) return valores.map(() => ++siguienteId);
      return ++siguienteId;
    }
    case "copy":
      return ++siguienteId;
    default:
      // write, unlink, action_post, button_validate, message_post, reconcile…
      return true;
  }
}
