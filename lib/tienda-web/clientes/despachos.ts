/**
 * Seguimiento del despacho en «Mi cuenta»: a cada orden de despacho de Odoo de un pedido se le suma lo que el
 * panel sabe de su egreso (`seguridad_mercancia`, tipo egreso, por `odoo_picking_id`): en qué etapa va (Almacén
 * arma y asigna, Seguridad aprueba en el portón), cómo sale (ruta, retiro o su transporte —del método de retiro del
 * pedido, `ventas_metodo_retiro`—), el chofer y la placa en ruta, y cuándo salió. Los pasos los arma `pasosDespacho`
 * (tipos.ts). Sin fila en el panel queda solo el estado de Odoo. Solo lectura; si la MySQL falla, el pedido sale igual.
 */
import { db } from "@/lib/db";
import { pasosDespacho, type DespachoPanel } from "./tipos";

export async function seguimientoDespachos(pickingIds: number[], saleId?: number): Promise<Map<number, ReturnType<typeof pasosDespacho>>> {
  const salida = new Map<number, ReturnType<typeof pasosDespacho>>();
  const ids = [...new Set(pickingIds.filter((n) => Number.isInteger(n) && n > 0))];
  if (!ids.length) return salida;
  const metodo = saleId ? await metodoDelPedido(saleId) : null;
  // SELECT *: según qué migraciones corrió la base, alguna columna puede no estar; se toma lo que haya.
  const [filas]: any = await db.query(
    `SELECT * FROM seguridad_mercancia WHERE tipo = 'egreso' AND odoo_picking_id IN (${ids.map(() => "?").join(",")}) ORDER BY id DESC`,
    ids,
  );
  for (const f of filas || []) {
    const id = Number(f.odoo_picking_id);
    if (salida.has(id)) continue; // el más nuevo de ese picking
    const d: DespachoPanel = {
      etapa: f.etapa ?? null, tipo_entrega: f.tipo_entrega ?? null, armado_inicio_at: fecha(f.armado_inicio_at),
      despacho_asignado_at: fecha(f.despacho_asignado_at), despachado: f.despachado ?? null, verificado_at: fecha(f.verificado_at),
      decision_seguridad: f.decision_seguridad ?? null, chofer_nombre: f.chofer_nombre ?? null, placa_vehiculo: f.placa_vehiculo ?? null,
      creado: fecha(f.created_at), metodo,
    };
    salida.set(id, pasosDespacho(d));
  }
  return salida;
}

/** El método de retiro que cargó el vendedor para el pedido (sin la tabla o sin método, null). */
async function metodoDelPedido(saleId: number): Promise<string | null> {
  try {
    const [filas]: any = await db.query("SELECT metodo FROM ventas_metodo_retiro WHERE odoo_sale_id = ? LIMIT 1", [saleId]);
    return filas?.[0]?.metodo ? String(filas[0].metodo) : null;
  } catch {
    return null;
  }
}

/** Fecha de MySQL (Date o texto) en hora de Caracas, «AAAA-MM-DD HH:MM:SS». */
function fecha(v: unknown): string | null {
  if (!v) return null;
  if (v instanceof Date) return v.toLocaleString("sv-SE", { timeZone: "America/Caracas", hour12: false }).slice(0, 19);
  return String(v);
}
