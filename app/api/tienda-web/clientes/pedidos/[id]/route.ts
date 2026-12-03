import { conSesion } from "@/lib/tienda-web/clientes/http";
import { seguimientoDespachos } from "@/lib/tienda-web/clientes/despachos";
import { pedidoDe } from "@/lib/tienda-web/clientes/odoo";
import { etapaConDespacho, NOMBRE_ETAPA } from "@/lib/tienda-web/clientes/tipos";
import { jsonTienda, opcionesTienda } from "@/lib/tienda-web/respuesta";

/** GET /api/tienda-web/clientes/pedidos/<id> — un pedido del cliente con sus líneas, facturas y despachos. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return conSesion(request, "pedido", async (s) => {
    const n = Number(id);
    if (!Number.isInteger(n) || n <= 0) return jsonTienda({ error: "Pedido no encontrado" }, { status: 404 });
    const pedido = await pedidoDe(s.cliente, n);
    if (!pedido) return jsonTienda({ error: "Pedido no encontrado" }, { status: 404 });
    // Seguimiento de cada despacho con lo que anotan Almacén y Seguridad en el panel (si la MySQL falla, sin él).
    const seguimiento = await seguimientoDespachos(pedido.despachos.map((d) => d.pickingId), n).catch((e) => {
      console.error("[tienda-web/clientes] seguimiento del despacho:", e?.message || e);
      return new Map();
    });
    const despachos = pedido.despachos.map(({ pickingId, ...d }) => ({ ...d, seguimiento: seguimiento.get(pickingId) || null }));
    // Arriba lo mismo que abajo: «despachado» cuando salió (Seguridad aprobó), no cuando Almacén lo validó en Odoo.
    const etapa = etapaConDespacho(pedido.etapa, pedido.facturado, despachos.map((d) => ({
      hayPanel: Boolean(d.seguimiento), salio: Boolean(d.seguimiento && d.seguimiento.pasos[d.seguimiento.pasos.length - 1].estado === "hecho"),
    })));
    return jsonTienda({ ...pedido, etapa, etapaNombre: NOMBRE_ETAPA[etapa], despachos });
  });
}

export function OPTIONS() {
  return opcionesTienda();
}
