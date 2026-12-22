import { query } from "@/lib/db";
import {
  almacenSede,
  cachear,
  catalogo,
  costos,
  hoyCaracas,
  inicioDiaUtc,
  sumarDias,
  transito,
  unidadesVendidas,
} from "@/lib/compras/datosOdoo";
import { rangosDeMeses, ultimosMeses } from "@/lib/compras/ventasMensuales";
import { partnersIntercompania } from "@/lib/intercompania";
import { callOdooRPC } from "@/lib/odoo";
import { CORTE_ODOO } from "@/lib/smartbit";

/**
 * Datos de entrada de la sugerencia de compra (lo que en el Excel del
 * comprador son las hojas DATA_INPUT, VENTAS_* y MAESTRO), por sucursal.
 *
 * Vive aparte de la ruta porque lo usan varias pantallas: /api/compras/sugeridos,
 * el resumen de /api/compras/dashboard, Mayor rotación y Cobertura, que tienen
 * que dar lo mismo. El calculo en si esta en lib/compras/sugeridos.ts; las
 * lecturas de Odoo (ventas sin COGS, stock con la Entrada, transito real) en
 * lib/compras/datosOdoo.ts.
 *
 * Las ventas a las otras sedes y empresas del grupo (Valencia → Caracas)
 * cuentan como demanda (ticket #22, dic-2026): salen del almacen de la sede y
 * hay que reponerlas. En Valencia son ~42 % de las unidades; antes se dejaban
 * fuera y la compra recomendada salia corta. `ventas365dSedes` dice cuanto de
 * lo vendido en el año fue a otras sedes.
 *
 * Lo de Odoo se cachea 10 minutos; los ajustes del comprador (ETA y compra
 * manual) se leen siempre, para que lo que acaba de cargar no se pierda.
 */

export type FilaSugerido = FilaOdoo & {
  eta: number | null;
  compraManual: number | null;
  ajustadoPor: string | null;
  ajustadoAt: string | null;
};

const odooCache = new Map<string, { data: FilaOdoo[]; warning?: string; ts: number }>();
const CACHE_TTL = 10 * 60 * 1000;

type FilaOdoo = {
  id: number;
  codigo: string;
  name: string;
  marca: string;
  categoria: string;
  fisico: number;
  reservado: number;
  transito: number;
  ventas45d: number;
  ventas365d: number;
  /** De `ventas365d`, lo que se le vendió a otras sedes o empresas del grupo. */
  ventas365dSedes: number;
  moq: number;
  costo: number;
};

async function leerDeOdoo(sedeId: number): Promise<{ data: FilaOdoo[]; warning?: string }> {
  // Ventanas de 45 y 365 dias de calendario contando hoy. La de 365 cruza el
  // corte Smartbit -> Odoo (abr-2026): lo anterior sale de ventas_smartbit,
  // si no el año quedaba con la mitad de la venta y la demanda anual y la
  // clase ABC salian a la mitad.
  const hoy = hoyCaracas();
  const conIC = { conIntercompania: true };
  const [v45, v365, v365Clientes, ajustes, cat] = await Promise.all([
    unidadesVendidas(sedeId, sumarDias(hoy, -44), hoy, conIC),
    unidadesVendidas(sedeId, sumarDias(hoy, -364), hoy, conIC),
    unidadesVendidas(sedeId, sumarDias(hoy, -364), hoy),
    leerAjustes(sedeId),
    catalogo(),
  ]);

  // Productos con compra manual/ETA cargado en la sede entran aunque no
  // hayan vendido en el ano (el comprador los esta siguiendo). Solo
  // almacenables: un consumible no lleva stock en Odoo, su fisico seria
  // siempre 0 y la formula pediria comprarlo aunque haya.
  const productIds = [
    ...new Set([
      ...[...v365].filter(([, u]) => u > 0).map(([id]) => id),
      ...ajustes.keys(),
    ]),
  ].filter((id) => cat.get(id)?.tipo === "product");
  if (productIds.length === 0) return { data: [] };

  const [almacen, porLlegar, moqResult, costo] = await Promise.all([
    almacenSede(sedeId),
    transito(sedeId),
    query("SELECT sku, cantidad FROM moqs"),
    costos(sedeId),
  ]);
  const moqMap = new Map((moqResult as any).rows.map((m: any) => [m.sku, Number(m.cantidad)]));

  const data: FilaOdoo[] = productIds.map((id) => {
    const p = cat.get(id)!;
    const s = almacen.stock.get(id);
    const moq = Number(moqMap.get(p.codigo)) || 0;
    return {
      id,
      codigo: p.codigo,
      name: p.nombre,
      marca: p.marca,
      categoria: p.categoria,
      // Fisico y reservado por separado, como las columnas C y D de la hoja.
      fisico: Math.round(s?.fisico ?? 0),
      reservado: Math.round(s?.reservado ?? 0),
      transito: Math.round(porLlegar.get(id) ?? 0),
      ventas45d: Math.max(0, Math.round(v45.get(id) ?? 0)),
      ventas365d: Math.max(0, Math.round(v365.get(id) ?? 0)),
      ventas365dSedes: Math.max(0, Math.round((v365.get(id) ?? 0) - (v365Clientes.get(id) ?? 0))),
      // Sin MOQ cargado se usa 1, como la hoja (IFERROR(...;1)).
      moq: moq > 0 ? moq : 1,
      costo: costo.get(id) ?? 0,
    };
  });

  const warning =
    almacen.stock.size === 0
      ? `El almacén ${almacen.nombre || "principal"} de esta sede no tiene stock registrado en Odoo.`
      : undefined;
  return { data, warning };
}

type Ajuste = {
  eta_dias: number | null;
  compra_manual: number | null;
  actualizado_por: string | null;
  updated_at: string | null;
};

async function leerAjustes(sedeId: number): Promise<Map<number, Ajuste>> {
  try {
    const r = await query(
      `SELECT product_odoo_id, eta_dias, compra_manual, actualizado_por, updated_at
         FROM compras_sugeridos_ajustes WHERE cids = ?`,
      [sedeId],
    );
    return new Map(
      (r.rows as any[]).map((a) => [
        Number(a.product_odoo_id),
        {
          eta_dias: a.eta_dias === null ? null : Number(a.eta_dias),
          compra_manual: a.compra_manual === null ? null : Number(a.compra_manual),
          actualizado_por: a.actualizado_por,
          updated_at: a.updated_at,
        },
      ]),
    );
  } catch (e: any) {
    // Sin la migracion (sql/compras_sugeridos_ajustes.sql) la pantalla sigue
    // funcionando, solo que sin ETA/compra manual guardados.
    console.error("[Sugeridos] no se pudieron leer los ajustes:", e.message);
    return new Map();
  }
}

/** Datos + ajustes de una sucursal, listos para calcularSugerido(). */
export async function leerSugeridos(
  sedeId: number,
): Promise<{ data: FilaSugerido[]; warning?: string }> {
  const cacheKey = `sugeridos_excel_v5_sede${sedeId}`;
  let cached = odooCache.get(cacheKey);
  if (!cached || Date.now() - cached.ts >= CACHE_TTL) {
    const leido = await leerDeOdoo(sedeId);
    cached = { ...leido, ts: Date.now() };
    odooCache.set(cacheKey, cached);
  }

  const ajustes = await leerAjustes(sedeId);
  const data = cached.data.map((p) => {
    const a = ajustes.get(p.id);
    return {
      ...p,
      eta: a?.eta_dias ?? null,
      compraManual: a?.compra_manual ?? null,
      ajustadoPor: a?.actualizado_por ?? null,
      ajustadoAt: a?.updated_at ?? null,
    };
  });
  return { data, warning: cached.warning };
}

/** Unidades por producto y mes: el total y, de eso, lo que fue a otras sedes. */
export type VentasMensuales = {
  meses: string[];
  porProducto: Map<number, { total: number[]; otrasSedes: number[] }>;
};

/**
 * Unidades vendidas de cada producto en cada uno de los últimos 12 meses de
 * la sede (el mes en curso, hasta hoy), del más viejo al más nuevo (ticket
 * #22: el movimiento de la venta por SKU). Desde el corte es lo mismo que el
 * «Análisis de ventas» de Odoo con que lo compara Compras: cantidad pedida de
 * los pedidos confirmados (`sale.report`, estado venta o bloqueado), por la
 * fecha del pedido en hora de Caracas, con las ventas a otras sedes adentro
 * (y aparte, para verlas). Antes del corte, lo facturado en Smartbit.
 * Solo lo pide la pantalla de Sugeridos; queda 10 min en memoria.
 */
export function ventasMensualesSede(sedeId: number): Promise<VentasMensuales> {
  const hoy = hoyCaracas();
  return cachear(`sugeridos_ventas_mes_v2|${sedeId}|${hoy}`, async () => {
    const rangos = rangosDeMeses(ultimosMeses(hoy), hoy);
    const ic = [...(await partnersIntercompania()).keys()];
    const porMes = await Promise.all(
      rangos.map((r) => (r.desde >= CORTE_ODOO ? pedidosDelMes(sedeId, r.desde, r.hasta, ic) : facturadoDelMes(sedeId, r.desde, r.hasta))),
    );
    const porProducto: VentasMensuales["porProducto"] = new Map();
    const fila = (id: number) => {
      let f = porProducto.get(id);
      if (!f) porProducto.set(id, (f = { total: rangos.map(() => 0), otrasSedes: rangos.map(() => 0) }));
      return f;
    };
    porMes.forEach(({ total, otrasSedes }, i) => {
      for (const [id, u] of total) fila(id).total[i] = Math.round(u);
      for (const [id, u] of otrasSedes) fila(id).otrasSedes[i] = Math.round(u);
    });
    return { meses: rangos.map((r) => r.mes), porProducto };
  });
}

type DelMes = { total: Map<number, number>; otrasSedes: Map<number, number> };

/** Pedidos confirmados del mes (como el Análisis de ventas de Odoo). */
async function pedidosDelMes(sedeId: number, desde: string, hasta: string, ic: number[]): Promise<DelMes> {
  const base = [
    ["state", "in", ["sale", "done"]],
    ["company_id", "=", sedeId],
    ["product_id", "!=", false],
    ["date", ">=", inicioDiaUtc(desde)],
    ["date", "<", inicioDiaUtc(sumarDias(hasta, 1))],
  ];
  const leer = async (dominio: any[]) => {
    const r = await callOdooRPC<any[]>("sale.report", "read_group", [dominio, ["product_uom_qty:sum"], ["product_id"]], { lazy: false });
    if (!Array.isArray(r)) throw new Error("Odoo no respondió el análisis de ventas");
    const m = new Map<number, number>();
    for (const g of r) if (g.product_id?.[0]) m.set(g.product_id[0], Number(g.product_uom_qty) || 0);
    return m;
  };
  const [total, otrasSedes] = await Promise.all([
    leer(base),
    ic.length ? leer([...base, ["partner_id.commercial_partner_id", "in", ic]]) : Promise.resolve(new Map<number, number>()),
  ]);
  return { total, otrasSedes };
}

/** Antes del corte: lo facturado en Smartbit, con y sin las otras sedes. */
async function facturadoDelMes(sedeId: number, desde: string, hasta: string): Promise<DelMes> {
  const [total, clientes] = await Promise.all([
    unidadesVendidas(sedeId, desde, hasta, { conIntercompania: true }),
    unidadesVendidas(sedeId, desde, hasta),
  ]);
  const otrasSedes = new Map<number, number>();
  for (const [id, u] of total) {
    const d = u - (clientes.get(id) ?? 0);
    if (d) otrasSedes.set(id, d);
  }
  return { total, otrasSedes };
}
