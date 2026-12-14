import { NextRequest, NextResponse } from "next/server";
import { idValido, limiteTelefono, requireTelefono, respuestaError } from "@/lib/inventario-fisico/acceso";
import { CABECERA_TELEFONO } from "@/lib/inventario-fisico/tipos";
import { ErrorInventario, asegurarTablas } from "@/lib/inventario-fisico/datos";
import { entrarConQr, ponerNombre, volverAEntrar } from "@/lib/inventario-fisico/registro";
import {
  agregarEncontrado,
  estadoTelefono,
  listoTarea,
  reabrirTareaTelefono,
  soltarTarea,
  tomarTarea,
} from "@/lib/inventario-fisico/tareas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * El teléfono de quien cuenta. Público: entra con la llave del QR, no con
 * usuario del panel.
 * GET                       → su persona, su grupo y la lista de su grupo
 * POST {accion: "entrar", r} → (sin llave) se registra con el QR y recibe su llave
 * POST {accion: "volver", v} → (sin llave) QR de «Volver a entrar»: llave nueva para la misma persona
 * POST {accion} con la cabecera x-inventario-telefono:
 *   nombre {nombre} | tomar {tarea_id} | soltar {tarea_id} | listo {tarea_id, creadas, anuladas, cero?}
 *   reabrir {tarea_id} | encontrado {product_id | descripcion}
 */
export async function GET(request: NextRequest) {
  const { ctx, error } = await requireTelefono(request);
  if (error) return error;
  try {
    return NextResponse.json(await estadoTelefono(ctx!));
  } catch (e) {
    return respuestaError(e, "GET telefono");
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const accion = String(body?.accion || "");
    if (accion === "entrar") {
      // Entrar con el QR: aparte, más estricto (no lleva llave todavía). Todos
      // escanean a la vez desde el mismo WiFi: alcanza para unas 100 personas.
      const limite = limiteTelefono(request, "entrar", 300);
      if (limite) return limite;
      await asegurarTablas();
      const r = await entrarConQr(body?.r, request.headers.get(CABECERA_TELEFONO), request.headers.get("user-agent"));
      return NextResponse.json({ ok: true, token: r.token, nuevo: r.nuevo, jornada_id: r.jornada_id });
    }
    if (accion === "volver") {
      // QR de «Volver a entrar» que generó quien dirige (se cerró el navegador).
      const limite = limiteTelefono(request, "entrar", 300);
      if (limite) return limite;
      await asegurarTablas();
      const r = await volverAEntrar(body?.v, request.headers.get("user-agent"));
      return NextResponse.json({ ok: true, token: r.token, nuevo: true, jornada_id: r.jornada_id });
    }
    const { ctx, error } = await requireTelefono(request);
    if (error) return error;
    const tarea = () => {
      const id = idValido(body?.tarea_id);
      if (!id) throw new ErrorInventario("Falta el producto");
      return id;
    };
    switch (accion) {
      case "nombre":
        await ponerNombre(ctx!, body?.nombre);
        return NextResponse.json({ ok: true });
      case "tomar":
        await tomarTarea(ctx!, tarea());
        return NextResponse.json({ ok: true });
      case "soltar":
        await soltarTarea(ctx!, tarea());
        return NextResponse.json({ ok: true });
      case "listo":
        return NextResponse.json(await listoTarea(ctx!, tarea(), body ?? {}));
      case "reabrir":
        await reabrirTareaTelefono(ctx!, tarea());
        return NextResponse.json({ ok: true });
      case "encontrado":
        return NextResponse.json(await agregarEncontrado(ctx!, { product_id: body?.product_id, descripcion: body?.descripcion }));
      default:
        throw new ErrorInventario("Acción desconocida");
    }
  } catch (e) {
    return respuestaError(e, "POST telefono");
  }
}
