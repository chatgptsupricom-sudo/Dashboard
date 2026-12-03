import { getPublicOrigin } from "@/lib/publicOrigin";
import { aplicarLimites, consultarLimite, registrarUso } from "@/lib/servicio-tecnico/limites";
import { conSesion, cuerpoJson, sinPermiso } from "@/lib/tienda-web/clientes/http";
import { hayCorreos } from "@/lib/tienda-web/clientes/avisosCuenta";
import { ErrorPago, facturasPorPagar, pagosDe, reportarPago } from "@/lib/tienda-web/clientes/pagos";
import { METODOS_PAGO } from "@/lib/tienda-web/clientes/tipos";
import { conCors, jsonTienda, opcionesTienda } from "@/lib/tienda-web/respuesta";

/**
 * GET  /api/tienda-web/clientes/pagos — los pagos que reportó la empresa, con su estado (lib/tienda-web/clientes/pagos.ts);
 *      con `?abiertas=1`, sus facturas por pagar y los métodos de pago (para el formulario).
 * POST /api/tienda-web/clientes/pagos — { sede, facturas: [id], monto, moneda, fecha, referencia, metodo, banco, nota,
 *      archivo: {nombre, mime, datos (base64)} }: reporta el pago para que Cuentas por Cobrar lo revise.
 * Solo quien ve el estado de cuenta (titular e invitados con permiso «Todo»).
 */
export async function GET(request: Request) {
  return conSesion(request, "pagos", async (s) => {
    const no = sinPermiso(s, "estado_cuenta");
    if (no) return no;
    // ?abiertas=1: además, sus facturas por pagar y los métodos, para el formulario «Reportar un pago».
    if (new URL(request.url).searchParams.get("abiertas") === "1") {
      return jsonTienda({ abiertas: await facturasPorPagar(s.cliente), metodos: METODOS_PAGO });
    }
    return jsonTienda({ pagos: await pagosDe(s.cliente) });
  });
}

export async function POST(request: Request) {
  const intentos = aplicarLimites(request, "tienda-cliente-pago", [{ max: 30, ventanaSegundos: 3600 }]);
  if (intentos) return conCors(intentos);
  const LIMITE = { max: 15, ventanaSegundos: 3600 };
  const creados = consultarLimite(request, "tienda-cliente-pago-creado", LIMITE);
  if (creados) return conCors(creados);
  return conSesion(request, "pago", async (s) => {
    const no = sinPermiso(s, "estado_cuenta");
    if (no) return no;
    const b = (await cuerpoJson(request)) || {};
    try {
      const r = await reportarPago(s.cliente, s.correo, b, getPublicOrigin(request as any));
      registrarUso(request, "tienda-cliente-pago-creado", LIMITE);
      return jsonTienda({ ok: true, ...r, correo: hayCorreos() });
    } catch (e) {
      if (e instanceof ErrorPago) return jsonTienda({ error: e.message, campo: e.campo }, { status: e.status });
      throw e;
    }
  });
}

export function OPTIONS() {
  return opcionesTienda();
}
