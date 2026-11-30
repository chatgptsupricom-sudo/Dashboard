import { ErrorNC } from "@/lib/notas-credito/solicitudes";
import { getPublicOrigin } from "@/lib/publicOrigin";
import { aplicarLimites, consultarLimite, registrarUso } from "@/lib/servicio-tecnico/limites";
import { conSesion, cuerpoJson } from "@/lib/tienda-web/clientes/http";
import { hayCorreos } from "@/lib/tienda-web/clientes/avisosCuenta";
import { crearReclamo, ReclamoNoDisponible, reclamosDe } from "@/lib/tienda-web/clientes/reclamos";
import { conCors, jsonTienda, opcionesTienda } from "@/lib/tienda-web/respuesta";

/**
 * GET  /api/tienda-web/clientes/reclamos — sus reclamos de pedido con su etapa (sin montos).
 * POST /api/tienda-web/clientes/reclamos — { factura_id, lineas: [{linea_id, cantidad, seriales}], motivo, detalle,
 *      telefono }: crea el reclamo (por dentro, solicitud de nota de crédito origen 'cliente', lib/tienda-web/clientes/reclamos.ts).
 */
export async function GET(request: Request) {
  return conSesion(request, "reclamos", async (s) => jsonTienda({ reclamos: await reclamosDe(s.cliente) }));
}

export async function POST(request: Request) {
  const intentos = aplicarLimites(request, "tienda-cliente-reclamo", [{ max: 20, ventanaSegundos: 3600 }]);
  if (intentos) return conCors(intentos);
  const LIMITE = { max: 5, ventanaSegundos: 3600 };
  const creados = consultarLimite(request, "tienda-cliente-reclamo-creado", LIMITE);
  if (creados) return conCors(creados);
  return conSesion(request, "reclamo", async (s) => {
    const b = (await cuerpoJson(request)) || {};
    try {
      const r = await crearReclamo(s.cliente, s.correo, {
        facturaId: Number(b.factura_id), lineas: Array.isArray(b.lineas) ? b.lineas.slice(0, 31) : [], motivo: b.motivo, detalle: b.detalle, telefono: b.telefono,
      }, getPublicOrigin(request as any));
      registrarUso(request, "tienda-cliente-reclamo-creado", LIMITE);
      return jsonTienda({ ok: true, ...r, correo: hayCorreos() });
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
