import { callOdooRPCEstricto } from "@/lib/odoo";
import { SEDE_INVENTARIO, UBICACION_INVENTARIO, type MovimientoParaEfecto, type Seguimiento } from "@/lib/inventario-fisico/tipos";

/**
 * Lecturas de Odoo del inventario físico. Solo lee. Siempre con la compañía
 * de Valencia y `active_test: false` (productos archivados con existencia
 * también cuentan). Todo con `callOdooRPCEstricto`: un error de Odoo se ve
 * como error, nunca como "no hay nada".
 *
 * Trampa de Odoo: los quants que deja `stock_no_auto_lot_assign` (reservas
 * sin lote) tienen `quantity` NULL en la base. search_read los muestra en 0
 * y `!=` los incluye, así que la existencia se pide con `> 0` o `< 0`.
 */

const CONTEXTO = { allowed_company_ids: [SEDE_INVENTARIO], active_test: false };
const PAGINA = 2000;

type M2O = [number, string] | false;
const idDe = (v: M2O | null | undefined): number | null => (Array.isArray(v) ? Number(v[0]) : null);
const nombreDe = (v: M2O | null | undefined): string | null => (Array.isArray(v) ? String(v[1]) : null);

async function buscar<T>(
  modelo: string,
  dominio: any[],
  campos: string[],
  opciones: { order?: string; limit?: number } = {},
): Promise<T[]> {
  const r = await callOdooRPCEstricto<T[]>(modelo, "search_read", [dominio], {
    fields: campos,
    context: CONTEXTO,
    ...opciones,
  });
  if (!Array.isArray(r)) throw new Error(`Odoo no devolvió ${modelo}`);
  return r;
}

async function contar(modelo: string, dominio: any[]): Promise<number> {
  const r = await callOdooRPCEstricto<number>(modelo, "search_count", [dominio], { context: CONTEXTO });
  return Number(r || 0);
}

/**
 * Todo lo que cumple el dominio, de a PAGINA por id ascendente (cursor, no
 * offset: si algo cambia mientras se lee, no se saltan ni repiten filas).
 */
async function leerTodo<T extends { id: number }>(modelo: string, dominio: any[], campos: string[]): Promise<T[]> {
  const todo: T[] = [];
  let ultimo = 0;
  for (;;) {
    const lote = await buscar<T>(modelo, [...dominio, ["id", ">", ultimo]], campos, { order: "id asc", limit: PAGINA });
    todo.push(...lote);
    if (lote.length < PAGINA) return todo;
    ultimo = lote[lote.length - 1].id;
    if (todo.length > 400_000) throw new Error(`Demasiados registros de ${modelo}`);
  }
}

const EN_ALCANCE: any[] = ["location_id", "child_of", UBICACION_INVENTARIO];

// ─── Ubicaciones ─────────────────────────────────────────────────────────

export type Ubicacion = { id: number; nombre: string; uso: string; activa: boolean };

/** CENT1/Existencia y lo que cuelga de ella (hoy, la Entrada). */
export async function ubicacionesAlcance(): Promise<Ubicacion[]> {
  const r = await buscar<any>("stock.location", [["id", "child_of", UBICACION_INVENTARIO]], [
    "id",
    "complete_name",
    "usage",
    "active",
  ]);
  return r.map((u) => ({ id: Number(u.id), nombre: String(u.complete_name), uso: String(u.usage), activa: !!u.active }));
}

// ─── Existencia (stock.quant) ────────────────────────────────────────────

export type QuantOdoo = {
  id: number;
  product_id: number;
  location_id: number;
  lot_id: number | null;
  lote: string | null;
  cantidad: number;
  reservado: number;
};

function aQuant(q: any): QuantOdoo {
  return {
    id: Number(q.id),
    product_id: idDe(q.product_id) ?? 0,
    location_id: idDe(q.location_id) ?? 0,
    lot_id: idDe(q.lot_id),
    lote: nombreDe(q.lot_id),
    cantidad: Number(q.quantity || 0),
    reservado: Number(q.reserved_quantity || 0),
  };
}

const CAMPOS_QUANT = ["id", "product_id", "location_id", "lot_id", "quantity", "reserved_quantity"];

/** Cada quant con existencia (positiva o negativa) del Central. */
export async function leerQuants(): Promise<QuantOdoo[]> {
  const r = await leerTodo<any>("stock.quant", [EN_ALCANCE, "|", ["quantity", ">", 0], ["quantity", "<", 0]], CAMPOS_QUANT);
  return r.map(aQuant).filter((q) => q.product_id > 0);
}

/** Reservas sobre quants sin existencia (reservas "fantasma"). */
export async function reservasSinExistencia(): Promise<QuantOdoo[]> {
  const r = await leerTodo<any>("stock.quant", [EN_ALCANCE, ["reserved_quantity", ">", 0]], CAMPOS_QUANT);
  return r.map(aQuant).filter((q) => q.cantidad <= 0);
}

/** Conteos a medias en Odoo (Inventario › Ajustes): `inventory_quantity_set`. */
export async function ajustesAMedias(): Promise<Array<QuantOdoo & { contado: number }>> {
  const r = await leerTodo<any>("stock.quant", [EN_ALCANCE, ["inventory_quantity_set", "=", true]], [
    ...CAMPOS_QUANT,
    "inventory_quantity",
  ]);
  return r.map((q) => ({ ...aQuant(q), contado: Number(q.inventory_quantity || 0) }));
}

// ─── Productos ───────────────────────────────────────────────────────────

export type ProductoOdoo = {
  id: number;
  codigo: string;
  nombre: string;
  barras: string;
  seguimiento: Seguimiento;
  activo: boolean;
  tipo: string;
  unidad: string;
  categoria: string;
  /** spiff_brand_id (la marca de todo el panel). "" = sin marca. */
  marca: string;
  marca_id: number | null;
  costo: number | null;
};

const CAMPOS_PRODUCTO = [
  "id",
  "default_code",
  "display_name",
  "barcode",
  "tracking",
  "active",
  "type",
  "uom_id",
  "categ_id",
  "standard_price",
  "spiff_brand_id",
];

/** "[3ED58A] HP 713 …" → "HP 713 …" (el código va aparte). */
function sinCodigo(nombre: string, codigo: string): string {
  const n = nombre.trim();
  if (codigo && n.startsWith(`[${codigo}]`)) return n.slice(codigo.length + 2).trim();
  return n.replace(/^\[[^\]]*\]\s*/, "");
}

function aProducto(p: any): ProductoOdoo {
  const codigo = typeof p.default_code === "string" ? p.default_code.trim() : "";
  const t = String(p.tracking || "none");
  return {
    id: Number(p.id),
    codigo,
    nombre: sinCodigo(String(p.display_name || ""), codigo),
    barras: typeof p.barcode === "string" ? p.barcode.trim() : "",
    seguimiento: (t === "serial" || t === "lot" ? t : "none") as Seguimiento,
    activo: !!p.active,
    tipo: String(p.type || ""),
    unidad: nombreDe(p.uom_id) || "",
    categoria: nombreDe(p.categ_id) || "",
    marca: (nombreDe(p.spiff_brand_id) || "").trim(),
    marca_id: idDe(p.spiff_brand_id),
    costo: p.standard_price === undefined || p.standard_price === null ? null : Number(p.standard_price),
  };
}

export async function productosPorId(ids: number[]): Promise<ProductoOdoo[]> {
  const unicos = [...new Set(ids.filter((i) => i > 0))];
  const todo: ProductoOdoo[] = [];
  for (let i = 0; i < unicos.length; i += PAGINA) {
    const lote = await buscar<any>("product.product", [["id", "in", unicos.slice(i, i + PAGINA)]], CAMPOS_PRODUCTO);
    todo.push(...lote.map(aProducto));
  }
  return todo;
}

/**
 * Lo que puede elegir el teléfono: todos los productos almacenables activos
 * de Valencia (o sin compañía) más los archivados que tienen existencia en
 * el Central (`conExistencia`). Un producto que aparece en el galpón y no
 * está aquí se carga como "no está en la lista", con su descripción.
 */
export async function leerCatalogo(conExistencia: number[]): Promise<ProductoOdoo[]> {
  const activos = await leerTodo<any>(
    "product.product",
    [["type", "=", "product"], ["active", "=", true], ["company_id", "in", [false, SEDE_INVENTARIO]]],
    CAMPOS_PRODUCTO,
  );
  const lista = activos.map(aProducto);
  const tengo = new Set(lista.map((p) => p.id));
  const faltan = [...new Set(conExistencia)].filter((id) => !tengo.has(id));
  if (faltan.length) lista.push(...(await productosPorId(faltan)));
  return lista;
}

/** Búsqueda en vivo para la preparación (notas de unidad): código, barras o nombre. */
export async function buscarProductosOdoo(consulta: string, limite = 20): Promise<ProductoOdoo[]> {
  const q = consulta.trim();
  if (q.length < 2) return [];
  const r = await buscar<any>(
    "product.product",
    [
      ["type", "=", "product"],
      ["company_id", "in", [false, SEDE_INVENTARIO]],
      "|",
      "|",
      ["default_code", "ilike", q],
      ["barcode", "=", q],
      ["name", "ilike", q],
    ],
    CAMPOS_PRODUCTO,
    { limit: Math.max(1, Math.min(50, limite)), order: "active desc, default_code asc, id asc" },
  );
  return r.map(aProducto);
}

// ─── Movimientos ─────────────────────────────────────────────────────────

export type MovimientoOdoo = {
  id: number;
  fecha: string | null;
  escrito: string | null;
  referencia: string;
  product_id: number | null;
  producto: string | null;
  cantidad: number;
  desde: string | null;
  hacia: string | null;
  entra: boolean;
  lote: string | null;
  picking_id: number | null;
};

const DOMINIO_MOVS = (desdeUtc: string): any[] => [
  ["state", "=", "done"],
  ["write_date", ">=", desdeUtc],
  "|",
  ["location_id", "child_of", UBICACION_INVENTARIO],
  ["location_dest_id", "child_of", UBICACION_INVENTARIO],
];

/**
 * Movimientos hechos que tocaron el Central y se escribieron desde
 * `desdeUtc` ("YYYY-MM-DD HH:MM:SS", UTC). `write_date` y no `date`: una
 * fecha se puede poner en el pasado; la de escritura no.
 */
export async function movimientosDesde(desdeUtc: string, limite = 300, ubicaciones?: Set<number>): Promise<MovimientoOdoo[]> {
  const r = await buscar<any>(
    "stock.move.line",
    DOMINIO_MOVS(desdeUtc),
    ["id", "date", "write_date", "reference", "product_id", "quantity", "location_id", "location_dest_id", "lot_id", "picking_id"],
    { order: "write_date desc, id desc", limit: Math.max(1, Math.min(2000, limite)) },
  );
  return r.map((m) => {
    const hacia = idDe(m.location_dest_id);
    return {
      id: Number(m.id),
      fecha: m.date || null,
      escrito: m.write_date || null,
      referencia: String(m.reference || ""),
      product_id: idDe(m.product_id),
      producto: nombreDe(m.product_id),
      cantidad: Number(m.quantity || 0),
      desde: nombreDe(m.location_id),
      hacia: nombreDe(m.location_dest_id),
      entra: ubicaciones ? hacia !== null && ubicaciones.has(hacia) : hacia === UBICACION_INVENTARIO,
      lote: nombreDe(m.lot_id),
      picking_id: idDe(m.picking_id),
    };
  });
}

/**
 * Todos los movimientos hechos que tocaron el Central escritos entre
 * `desdeUtc` y `hastaUtc` (null = hasta ahora), con los ids de las
 * ubicaciones, para saber qué productos cambiaron en Odoo durante el conteo
 * (`efectoMovimientos` de tipos.ts). Solo lee.
 */
export async function movimientosEntre(desdeUtc: string, hastaUtc: string | null): Promise<MovimientoParaEfecto[]> {
  const dominio = [...DOMINIO_MOVS(desdeUtc), ...(hastaUtc ? [["write_date", "<=", hastaUtc]] : [])];
  const r = await leerTodo<any>("stock.move.line", dominio, ["id", "reference", "product_id", "quantity", "location_id", "location_dest_id"]);
  return r.map((m) => ({
    product_id: idDe(m.product_id),
    cantidad: Number(m.quantity || 0),
    desde_id: idDe(m.location_id),
    hacia_id: idDe(m.location_dest_id),
    referencia: String(m.reference || ""),
  }));
}

export async function contarMovimientosDesde(desdeUtc: string): Promise<number> {
  return contar("stock.move.line", DOMINIO_MOVS(desdeUtc));
}

// ─── Transferencias pendientes ───────────────────────────────────────────

export type TransferenciaPendiente = {
  id: number;
  nombre: string;
  estado: string;
  tipo: string;
  fecha: string | null;
  origen: string | null;
  desde: string | null;
  hacia: string | null;
};

/** Pickings sin validar que salen del Central o entran a él. */
export async function transferenciasPendientes(): Promise<TransferenciaPendiente[]> {
  const r = await leerTodo<any>(
    "stock.picking",
    [
      ["state", "in", ["confirmed", "waiting", "assigned"]],
      ["company_id", "=", SEDE_INVENTARIO],
      "|",
      ["location_id", "child_of", UBICACION_INVENTARIO],
      ["location_dest_id", "child_of", UBICACION_INVENTARIO],
    ],
    ["id", "name", "state", "picking_type_code", "scheduled_date", "origin", "location_id", "location_dest_id"],
  );
  return r.map((p) => ({
    id: Number(p.id),
    nombre: String(p.name),
    estado: String(p.state),
    tipo: String(p.picking_type_code || ""),
    fecha: p.scheduled_date || null,
    origen: p.origin || null,
    desde: nombreDe(p.location_id),
    hacia: nombreDe(p.location_dest_id),
  }));
}

/** Estado en Odoo de unos pickings (para los despachos del panel). */
export async function estadoPickings(ids: number[]): Promise<Map<number, { nombre: string; estado: string }>> {
  const unicos = [...new Set(ids.filter((i) => i > 0))];
  const mapa = new Map<number, { nombre: string; estado: string }>();
  if (!unicos.length) return mapa;
  const r = await buscar<any>("stock.picking", [["id", "in", unicos]], ["id", "name", "state"]);
  for (const p of r) mapa.set(Number(p.id), { nombre: String(p.name), estado: String(p.state) });
  return mapa;
}

/** ¿El picking toca el Central (sale de él o entra a él)? Para el congelamiento. */
export async function pickingTocaCentral(pickingId: number): Promise<boolean> {
  const n = await contar("stock.picking", [
    ["id", "=", pickingId],
    "|",
    ["location_id", "child_of", UBICACION_INVENTARIO],
    ["location_dest_id", "child_of", UBICACION_INVENTARIO],
  ]);
  if (n > 0) return true;
  // Las líneas pueden ir a una sububicación distinta de la del picking.
  const lineas = await contar("stock.move", [
    ["picking_id", "=", pickingId],
    "|",
    ["location_id", "child_of", UBICACION_INVENTARIO],
    ["location_dest_id", "child_of", UBICACION_INVENTARIO],
  ]);
  return lineas > 0;
}

/**
 * ¿La OC recibe en el Central? Alguna de sus recepciones (hechas o
 * pendientes, no canceladas) sale de él o entra a él, o alguna de sus
 * líneas. Valencia también recibe en otros almacenes (MEE01, MEL01, ALMD1,
 * RMA): esas OC no se frenan.
 */
export async function ocTocaCentral(poId: number): Promise<boolean> {
  const n = await contar("stock.picking", [
    ["purchase_id", "=", poId],
    ["state", "!=", "cancel"],
    "|",
    ["location_id", "child_of", UBICACION_INVENTARIO],
    ["location_dest_id", "child_of", UBICACION_INVENTARIO],
  ]);
  if (n > 0) return true;
  const lineas = await contar("stock.move", [
    ["purchase_line_id.order_id", "=", poId],
    ["state", "!=", "cancel"],
    "|",
    ["location_id", "child_of", UBICACION_INVENTARIO],
    ["location_dest_id", "child_of", UBICACION_INVENTARIO],
  ]);
  return lineas > 0;
}

/**
 * Sede de unos registros de inventario de Odoo (para el congelamiento de
 * los cambios del Agente IA). null si el modelo no tiene sede o no se puede
 * leer: quien pregunta lo trata como "puede ser del Central".
 */
export async function sedesDeRegistros(modelo: string, ids: number[]): Promise<Array<number | null> | null> {
  try {
    // Con las tres sedes: un registro de Caracas o Panamá se lee y pasa.
    const r = await callOdooRPCEstricto<any[]>(modelo, "read", [ids, ["company_id"]], {
      context: { allowed_company_ids: [SEDE_INVENTARIO, 10, 7], active_test: false },
    });
    if (!Array.isArray(r) || r.length !== ids.length) return null;
    return r.map((x) => idDe(x.company_id));
  } catch {
    return null;
  }
}
