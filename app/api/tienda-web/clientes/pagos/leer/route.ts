import { aplicarLimites } from "@/lib/servicio-tecnico/limites";
import { conSesion, cuerpoJson, sinPermiso } from "@/lib/tienda-web/clientes/http";
import { leerComprobantePago } from "@/lib/tienda-web/clientes/pagos";
import { MAX_COMPROBANTE_BYTES, MIMES_COMPROBANTE } from "@/lib/tienda-web/clientes/tipos";
import { conCors, jsonTienda, opcionesTienda } from "@/lib/tienda-web/respuesta";

/**
 * POST /api/tienda-web/clientes/pagos/leer — { mime, datos (base64) }: lee el comprobante con la IA para llenar el
 * formulario de «Reportar un pago» (referencia, monto, moneda, fecha, banco, método). `leido: null` = no se pudo leer
 * (se escribe a mano). No guarda nada.
 */
export async function POST(request: Request) {
  const bloqueo = aplicarLimites(request, "tienda-cliente-pago-leer", [{ max: 20, ventanaSegundos: 3600 }]);
  if (bloqueo) return conCors(bloqueo);
  return conSesion(request, "pago-leer", async (s) => {
    const no = sinPermiso(s, "estado_cuenta");
    if (no) return no;
    const b = (await cuerpoJson(request)) || {};
    const mime = String(b.mime || "");
    if (!(MIMES_COMPROBANTE as readonly string[]).includes(mime)) return jsonTienda({ error: "El comprobante tiene que ser una foto (JPG, PNG) o un PDF" }, { status: 400 });
    const datos = Buffer.from(String(b.datos || ""), "base64");
    if (!datos.length || datos.length > MAX_COMPROBANTE_BYTES) return jsonTienda({ error: "El comprobante pesa más de 6 MB" }, { status: 400 });
    return jsonTienda({ leido: await leerComprobantePago({ mime, datos }) });
  });
}

export function OPTIONS() {
  return opcionesTienda();
}
