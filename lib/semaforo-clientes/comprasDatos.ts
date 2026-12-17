import { cachear, catalogo, diaLocal, dominioVentas, hoyCaracas, idsPorCodigo, leerTodo } from "@/lib/compras/datosOdoo";
import { query } from "@/lib/db";
import { SIN_MARCA, claveMarca } from "@/lib/metas-marca/marcas";
import { SQL_SIN_INTERCOMPANIA, desdeOdoo, rangoSmartbit } from "@/lib/smartbit";
import { resumirCompras, type InfoProducto, type Movimiento, type RespuestaCompras } from "./compras";
import { datosDeSede } from "./datos";
import { DIAS_HISTORIA, sumarDias, type ConfigSemaforo } from "./tipos";

/**
 * Compras por marca y producto de una parte de la cartera (reglas en
 * ./compras.ts). Cartera, RIF repetidos e intercompañía: los del Semáforo
 * (`datosDeSede`). Venta: `dominioVentas` de Compras desde el corte y Smartbit
 * antes (18 meses en total), con los clientes que ya empató el Semáforo
 * (`codigosSmartbit`) y los productos por código de artículo; lo que
 * no está en el catálogo de Odoo sale con el nombre y la marca de Smartbit.
 */

/** De quién: la cartera de un vendedor (null = sin vendedor) o un solo cliente. */
export type Alcance = { vendedorId: number | null } | { clienteId: number };

const unidades = (n: unknown) => Math.abs(Number(n) || 0);

async function leerOdoo(companyId: number, contactos: number[], clienteDe: (id: number) => number | null, desde: string, hoy: string) {
  const movs: Movimiento[] = [];
  const ini = desdeOdoo(desde);
  if (ini > hoy) return movs;
  const dominio = await dominioVentas(companyId);
  for (let i = 0; i < contactos.length; i += 1000) {
    const lineas = await leerTodo(
      "account.move.line",
      [...dominio, ["partner_id", "in", contactos.slice(i, i + 1000)], ["invoice_date", ">=", ini], ["invoice_date", "<=", hoy]],
      ["partner_id", "product_id", "invoice_date", "quantity", "balance", "move_type"],
      { context: { allowed_company_ids: [companyId] }, load: "" }, // sin nombres: solo ids
    );
    for (const l of lineas) {
      const clienteId = clienteDe(Array.isArray(l.partner_id) ? l.partner_id[0] : l.partner_id);
      const producto = Array.isArray(l.product_id) ? l.product_id[0] : l.product_id;
      if (!clienteId || !producto || !l.invoice_date) continue;
      movs.push({
        clienteId,
        producto: String(producto),
        dia: String(l.invoice_date).slice(0, 10),
        unidades: unidades(l.quantity),
        monto: unidades(l.balance),
        devolucion: l.move_type === "out_refund" || Number(l.quantity) < 0,
      });
    }
  }
  return movs;
}

/** Nombre, código y marca de los productos de Odoo, también los archivados. */
async function infoOdoo(ids: Set<string>): Promise<Map<string, InfoProducto>> {
  const info = new Map<string, InfoProducto>();
  const cat = await catalogo();
  const faltan: number[] = [];
  for (const k of ids) {
    const p = cat.get(Number(k));
    if (p) info.set(k, { codigo: p.codigo, nombre: p.nombre, marca: p.marca });
    else faltan.push(Number(k));
  }
  if (faltan.length) {
    const filas = await leerTodo("product.product", [["id", "in", faltan]], ["default_code", "name", "spiff_brand_id"], { context: { active_test: false } });
    for (const p of filas) {
      info.set(String(p.id), {
        codigo: String(p.default_code || "").trim() || `PROD-${p.id}`,
        nombre: String(p.name || "").trim(),
        marca: p.spiff_brand_id ? claveMarca(p.spiff_brand_id[1]) : SIN_MARCA,
      });
    }
  }
  return info;
}

const MAX_CODIGOS_SQL = 1000;

async function leerSmartbit(companyId: number, clientePorCodigo: Map<string, number>, desde: string, hoy: string) {
  const movs: Movimiento[] = [];
  const info = new Map<string, InfoProducto>();
  const rango = rangoSmartbit(desde, hoy);
  if (!rango || !clientePorCodigo.size) return { movs, info };
  const clientes = [...clientePorCodigo.keys()];
  const enSql = clientes.length <= MAX_CODIGOS_SQL;
  const CLIENTE = "REGEXP_REPLACE(UPPER(codigo_cliente), '[^A-Z0-9]', '')";
  const [{ rows }, codigos] = await Promise.all([
    query(
      `SELECT ${CLIENTE} AS cod_cliente, UPPER(TRIM(codigo_articulo)) AS codigo, fecha, MAX(articulo) AS articulo, MAX(marca) AS marca,
              SUM(CASE WHEN venta >= 0 AND unidades > 0 THEN unidades ELSE 0 END) AS u_compra,
              SUM(CASE WHEN venta >= 0 AND unidades > 0 THEN venta ELSE 0 END) AS m_compra,
              SUM(CASE WHEN venta >= 0 AND unidades > 0 THEN 0 ELSE ABS(unidades) END) AS u_dev,
              SUM(CASE WHEN venta >= 0 AND unidades > 0 THEN 0 ELSE ABS(venta) END) AS m_dev
         FROM ventas_smartbit
        WHERE company_id = ? AND fecha BETWEEN ? AND ? AND codigo_cliente IS NOT NULL AND codigo_articulo IS NOT NULL
          AND ${SQL_SIN_INTERCOMPANIA}${enSql ? ` AND ${CLIENTE} IN (${clientes.map(() => "?").join(", ")})` : ""}
        GROUP BY cod_cliente, codigo, fecha`,
      [companyId, rango[0], rango[1], ...(enSql ? clientes : [])],
    ),
    idsPorCodigo(),
  ]);
  for (const f of rows as any[]) {
    const clienteId = clientePorCodigo.get(String(f.cod_cliente));
    const codigo = String(f.codigo || "");
    if (!clienteId || !codigo) continue;
    // Smartbit escribe "CRG-051D/CF232A" donde Odoo tiene "CRG-051D-CF232A".
    const id = codigos.get(codigo) ?? codigos.get(codigo.replace(/\//g, "-"));
    const producto = id ? String(id) : `sb:${codigo}`;
    if (!id && !info.has(producto)) info.set(producto, { codigo, nombre: String(f.articulo || codigo).trim(), marca: claveMarca(f.marca) });
    const dia = f.fecha instanceof Date ? diaLocal(f.fecha) : String(f.fecha).slice(0, 10);
    if (Number(f.u_compra) > 0) movs.push({ clienteId, producto, dia, unidades: Number(f.u_compra), monto: Number(f.m_compra) || 0, devolucion: false });
    if (Number(f.u_dev) > 0 || Number(f.m_dev) > 0) {
      movs.push({ clienteId, producto, dia, unidades: Number(f.u_dev) || 0, monto: Number(f.m_dev) || 0, devolucion: true });
    }
  }
  return { movs, info };
}

/** null = el cliente no existe en la sede (o no es de `soloVendedor`). 10 min en memoria. */
export async function comprasDe(
  companyId: number,
  alcance: Alcance,
  cfg: ConfigSemaforo,
  soloVendedor?: number,
): Promise<RespuestaCompras | null> {
  const hoy = hoyCaracas();
  const { contactos, alias, codigosSmartbit, sinSmartbit: sedeSinSmartbit } = await datosDeSede(companyId);
  if ("clienteId" in alcance) {
    const c = contactos.get(alcance.clienteId);
    if (!c || (soloVendedor !== undefined && c.vendedorId !== soloVendedor)) return null;
  }
  const entra = (id: number) =>
    "clienteId" in alcance ? id === alcance.clienteId : (contactos.get(id)?.vendedorId ?? null) === alcance.vendedorId;

  return cachear(`semaforo|compras|${companyId}|${hoy}|${JSON.stringify(alcance)}|${cfg.factorAmarillo}|${cfg.factorRojo}|${cfg.diasMinimos}|${cfg.minCompras}`, async () => {
    const desde = sumarDias(hoy, -DIAS_HISTORIA);
    const ids = [...alias].filter(([, cliente]) => entra(cliente)).map(([id]) => id);
    const porCodigo = new Map([...codigosSmartbit].filter(([, cliente]) => entra(cliente)));
    let sinSmartbit = sedeSinSmartbit;
    const [odoo, smartbit] = await Promise.all([
      leerOdoo(companyId, ids, (id) => alias.get(id) ?? null, desde, hoy),
      leerSmartbit(companyId, porCodigo, desde, hoy).catch((e: any) => {
        sinSmartbit = true;
        console.error("[semaforo-clientes] compras, no se pudo leer ventas_smartbit:", e?.message);
        return { movs: [] as Movimiento[], info: new Map<string, InfoProducto>() };
      }),
    ]);
    const movs = [...odoo, ...smartbit.movs];
    const info = await infoOdoo(new Set(movs.map((m) => m.producto).filter((p) => !p.startsWith("sb:"))));
    for (const [k, v] of smartbit.info) info.set(k, v);
    return { hoy, desde, ...resumirCompras(movs, info, hoy, cfg, companyId), sinSmartbit };
  });
}
