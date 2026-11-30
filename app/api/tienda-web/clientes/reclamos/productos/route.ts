import { ErrorNC } from "@/lib/notas-credito/solicitudes";
import { conSesion } from "@/lib/tienda-web/clientes/http";
import { productosDeReclamo, ReclamoNoDisponible } from "@/lib/tienda-web/clientes/reclamos";
import { jsonTienda, opcionesTienda } from "@/lib/tienda-web/respuesta";

/** GET /api/tienda-web/clientes/reclamos/productos?factura=<id> — lo que puede reclamar de una de sus facturas. */
export async function GET(request: Request) {
  return conSesion(request, "reclamo-productos", async (s) => {
    const id = Number(new URL(request.url).searchParams.get("factura"));
    if (!Number.isInteger(id) || id <= 0) return jsonTienda({ error: "Factura no encontrada" }, { status: 404 });
    try {
      return jsonTienda(await productosDeReclamo(s.cliente, id));
    } catch (e) {
      if (e instanceof ErrorNC) return jsonTienda({ error: e.message }, { status: e.status });
      if (e instanceof ReclamoNoDisponible) return jsonTienda({ error: e.message }, { status: 404 });
      throw e;
    }
  });
}

export function OPTIONS() {
  return opcionesTienda();
}
