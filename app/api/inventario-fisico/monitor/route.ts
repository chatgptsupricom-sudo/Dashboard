import { NextRequest, NextResponse } from "next/server";
import { idValido, jornadaDeSesion, requireSupervisor, respuestaError } from "@/lib/inventario-fisico/acceso";
import { ErrorInventario, leerJornada, listarEventos } from "@/lib/inventario-fisico/datos";
import { detalleTarea, monitor, movimientosTrasCorte } from "@/lib/inventario-fisico/monitor";
import {
  anularComoSupervisor,
  decidirProducto,
  entradasDeTarea,
  liberarTarea,
  moverTareas,
  reabrirTareaSupervisor,
} from "@/lib/inventario-fisico/tareas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Monitor en vivo (quien dirige).
 * GET ?jornada=                → grupos, personas, avance, productos, actividad, alertas
 * GET ?jornada=&tarea=         → un producto y todo lo anotado
 * GET ?jornada=&movimientos=1  → movimientos en Odoo del Central después del corte
 * GET ?jornada=&eventos=1      → historial
 * POST {jornada, accion}:
 *   liberar {tarea_id, motivo} | reabrir {tarea_id, motivo} | mover {tareas: [ids], grupo_id}
 *   anular {entrada_uuid, motivo} | decidir {product_id, cantidad, motivo}
 */
export async function GET(request: NextRequest) {
  const { sesion, error } = await requireSupervisor(request);
  if (error) return error;
  try {
    const sp = request.nextUrl.searchParams;
    const jornada = idValido(sp.get("jornada"));
    if (!jornada) throw new ErrorInventario("Falta la jornada");
    await jornadaDeSesion(sesion!, jornada);

    const tarea = idValido(sp.get("tarea"));
    if (tarea) {
      const t = await detalleTarea(jornada, tarea);
      if (!t) throw new ErrorInventario("El producto no existe", 404);
      return NextResponse.json({ tarea: t, entradas: await entradasDeTarea(jornada, tarea, null) });
    }
    if (sp.get("movimientos") === "1") {
      const j = await leerJornada(jornada);
      if (!j) throw new ErrorInventario("La jornada no existe", 404);
      return NextResponse.json({ corte_at: j.corte_at, movimientos: await movimientosTrasCorte(j, sp.get("refrescar") === "1") });
    }
    if (sp.get("eventos") === "1") {
      return NextResponse.json({ eventos: await listarEventos(jornada, 300) });
    }
    const m = await monitor(jornada);
    if (!m) throw new ErrorInventario("La jornada no existe", 404);
    return NextResponse.json(m);
  } catch (e) {
    return respuestaError(e, "GET monitor");
  }
}

export async function POST(request: NextRequest) {
  const { sesion, error } = await requireSupervisor(request);
  if (error) return error;
  try {
    const body = await request.json().catch(() => ({}));
    const jornada = idValido(body?.jornada);
    if (!jornada) throw new ErrorInventario("Falta la jornada");
    await jornadaDeSesion(sesion!, jornada);
    const por = sesion!.por;
    const tarea = () => {
      const id = idValido(body?.tarea_id);
      if (!id) throw new ErrorInventario("Falta el producto");
      return id;
    };
    switch (String(body?.accion || "")) {
      case "liberar":
        await liberarTarea(jornada, tarea(), body?.motivo, por);
        break;
      case "reabrir":
        await reabrirTareaSupervisor(jornada, tarea(), body?.motivo, por);
        break;
      case "mover": {
        const grupo = idValido(body?.grupo_id);
        if (!grupo) throw new ErrorInventario("Elige el grupo");
        const n = await moverTareas(jornada, body?.tareas, grupo, por);
        return NextResponse.json({ ok: true, movidas: n });
      }
      case "anular":
        await anularComoSupervisor(jornada, String(body?.entrada_uuid || ""), body?.motivo, por);
        break;
      case "decidir": {
        const p = idValido(body?.product_id);
        if (!p) throw new ErrorInventario("Falta el producto");
        await decidirProducto(jornada, p, body?.cantidad, body?.motivo, por);
        break;
      }
      default:
        throw new ErrorInventario("Acción desconocida");
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    return respuestaError(e, "POST monitor");
  }
}
