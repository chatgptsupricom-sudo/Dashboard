import { query } from "@/lib/db";
import { diaCaracas, hoyCaracas, leerTodo } from "@/lib/compras/datosOdoo";
import { asegurarColumnasOdoo } from "@/lib/recepcion/columnasOdoo";
import { armarEntrega, desdePeriodo, porProveedor, type Entrega, type ResumenProveedor } from "./tiemposEntregaTipos";

/**
 * Tiempos de entrega de los proveedores (pestaña de Por llegar, solo rol
 * Inteligencia de Negocio). Las reglas están en tiemposEntregaTipos.ts.
 *
 * - Órdenes de compra de Odoo, solo de Panamá: en Valencia y Caracas la orden
 *   se carga cuando la mercancía ya llegó (dic-2026: mediana de 0 días), así
 *   que no mide la entrega.
 * - Packing list del panel de la sede (Valencia y Panamá; los de antes de
 *   Caracas también), sin las recepciones por factura ni los descartados.
 *
 * Odoo tiene órdenes de compra desde 2026 (Panamá desde febrero, Venezuela
 * desde abril): no hay historia de años anteriores.
 */

const PANAMA = 7;

const idDe = (v: any): number | null => (Array.isArray(v) ? v[0] : v) || null;
const nombreDe = (v: any): string => (Array.isArray(v) ? String(v[1] ?? "") : "");

async function ordenesOdoo(desde: string | null, hoy: string): Promise<Entrega[]> {
  const dominio: any[] = [
    ["company_id", "=", PANAMA],
    ["state", "in", ["purchase", "done"]],
    // Sin recepción (solo servicios) no hay entrega que medir.
    ["receipt_status", "!=", false],
  ];
  if (desde) dominio.push(["date_order", ">=", `${desde} 00:00:00`]);
  const ordenes = await leerTodo(
    "purchase.order",
    dominio,
    ["name", "partner_id", "date_order", "date_approve", "date_planned", "effective_date", "receipt_status"],
    { context: { allowed_company_ids: [PANAMA] } },
  );
  const out: Entrega[] = [];
  for (const o of ordenes) {
    const inicio = o.date_approve || o.date_order;
    const e = armarEntrega(
      {
        fuente: "odoo",
        sede: PANAMA,
        documento: String(o.name || ""),
        odooId: idDe(o.id),
        proveedor: nombreDe(o.partner_id),
        inicio: inicio ? diaCaracas(inicio) : "",
        prevista: o.date_planned ? diaCaracas(o.date_planned) : null,
        llegada: o.effective_date ? diaCaracas(o.effective_date) : null,
        completa: o.receipt_status === "full",
      },
      hoy,
    );
    if (e) out.push(e);
  }
  return out;
}

async function packingList(sedes: number[], desde: string | null, hoy: string): Promise<Entrega[]> {
  await asegurarColumnasOdoo();
  const r = await query(
    `SELECT id, cids, proveedor, referencia,
            DATE_FORMAT(created_at, '%Y-%m-%d') AS inicio,
            DATE_FORMAT(fecha_estimada, '%Y-%m-%d') AS prevista,
            DATE_FORMAT(COALESCE(llegada_at, cerrado_at), '%Y-%m-%d') AS llegada
       FROM recepcion_packing
      WHERE descartado_at IS NULL
        AND COALESCE(origen, 'packing_list') = 'packing_list'
        AND cids IN (${sedes.map(() => "?").join(",")})
        ${desde ? "AND created_at >= ?" : ""}`,
    desde ? [...sedes, desde] : sedes,
  );
  const out: Entrega[] = [];
  for (const f of r.rows as any[]) {
    const e = armarEntrega(
      {
        fuente: "packing",
        sede: Number(f.cids),
        documento: String(f.referencia || ""),
        proveedor: String(f.proveedor || ""),
        inicio: f.inicio,
        prevista: f.prevista,
        llegada: f.llegada,
      },
      hoy,
    );
    if (e) out.push(e);
  }
  return out;
}

export interface DatosTiempos {
  entregas: Entrega[];
  proveedores: ResumenProveedor[];
  avisos: string[];
}

const cache = new Map<string, { hasta: number; datos: DatosTiempos }>();
const TTL_MS = 10 * 60_000;

export async function tiemposEntrega(sedes: number[], periodo: string): Promise<DatosTiempos> {
  const clave = `${sedes.join(",")}|${periodo}`;
  const ya = cache.get(clave);
  if (ya && ya.hasta > Date.now()) return ya.datos;

  const hoy = hoyCaracas();
  const desde = desdePeriodo(periodo, hoy);
  const avisos: string[] = [];
  const [odoo, packing] = await Promise.all([
    sedes.includes(PANAMA) ? ordenesOdoo(desde, hoy) : Promise.resolve([]),
    packingList(sedes, desde, hoy).catch((e: any) => {
      console.error("[bi-tiempos-entrega] packing list:", e?.message);
      avisos.push("No se pudieron leer los packing list del panel: solo salen las órdenes de compra de Odoo");
      return [] as Entrega[];
    }),
  ]);
  const entregas = [...odoo, ...packing].sort((a, b) => b.inicio.localeCompare(a.inicio));
  const datos = { entregas, proveedores: porProveedor(entregas), avisos };
  if (!avisos.length) cache.set(clave, { hasta: Date.now() + TTL_MS, datos });
  return datos;
}
