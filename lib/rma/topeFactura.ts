import { buscarFacturaConSeriales } from "@/lib/servicio-tecnico/factura";
import { textoTope } from "@/lib/servicio-tecnico/unidades";

const norm = (s: unknown) => String(s ?? "").replace(/\s/g, "").toUpperCase();

/**
 * Caso que RMA abre en el panel: por qué no se puede, si todas las unidades sin
 * serial de ese producto en la factura ya tienen caso; null = se puede. Una
 * factura que no se encuentra, un producto que no está en ella u Odoo caído no
 * impiden guardar: RMA tiene el equipo en la mano.
 */
export async function errorTopeFactura(d: {
  factura: unknown;
  sede: number;
  codigo: unknown;
  productoId: unknown;
  serial: unknown;
}): Promise<string | null> {
  const numero = String(d.factura ?? "").trim();
  if (!numero) return null;
  try {
    const r = await buscarFacturaConSeriales(numero, undefined, d.sede, { smartbit: true });
    if (r.estado !== "ok") return null;
    const serial = norm(d.serial);
    const suyos = r.items.filter(
      (i) => (i.producto_id > 0 && i.producto_id === Number(d.productoId)) || (norm(i.codigo) && norm(i.codigo) === norm(d.codigo)),
    );
    if (serial && suyos.some((i) => norm(i.serial) === serial)) return null;
    const agotado = suyos.find((i) => i.agotado);
    return agotado ? textoTope(agotado) : null;
  } catch (e) {
    console.error("[rma] tope de la factura:", e instanceof Error ? e.message : e);
    return null;
  }
}
