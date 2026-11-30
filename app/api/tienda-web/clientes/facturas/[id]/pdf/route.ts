import { aplicarLimites } from "@/lib/servicio-tecnico/limites";
import { FacturaNoDisponible, facturaPdf } from "@/lib/tienda-web/clientes/facturaPdf";
import { conSesion, sinPermiso } from "@/lib/tienda-web/clientes/http";
import { conCors, CORS, jsonTienda, opcionesTienda } from "@/lib/tienda-web/respuesta";

/**
 * GET /api/tienda-web/clientes/facturas/<id>/pdf — la factura o nota de crédito del cliente en PDF, como la
 * imprime Odoo (lib/tienda-web/clientes/facturaPdf.ts). Solo las suyas.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const bloqueo = aplicarLimites(request, "tienda-cliente-factura-pdf", [{ max: 20, ventanaSegundos: 60 }, { max: 200, ventanaSegundos: 3600 }]);
  if (bloqueo) return conCors(bloqueo);
  const { id } = await params;
  return conSesion(request, "factura-pdf", async (s) => {
    const no = sinPermiso(s, "estado_cuenta");
    if (no) return no;
    const n = Number(id);
    if (!Number.isInteger(n) || n <= 0) return jsonTienda({ error: "Factura no encontrada" }, { status: 404 });
    try {
      const { nombre, pdf } = await facturaPdf(s.cliente, n);
      const archivo = nombre.replace(/[^\w.\- ]+/g, "_");
      return new Response(new Uint8Array(pdf), {
        headers: {
          ...CORS,
          "Content-Type": "application/pdf",
          "Content-Disposition": `inline; filename="${archivo}"`,
          "Cache-Control": "private, no-store",
        },
      });
    } catch (e) {
      if (e instanceof FacturaNoDisponible) return jsonTienda({ error: e.message }, { status: 404 });
      throw e;
    }
  });
}

export function OPTIONS() {
  return opcionesTienda();
}
