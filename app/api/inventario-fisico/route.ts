import { NextRequest, NextResponse } from "next/server";
import { idValido, requireSupervisor, respuestaError } from "@/lib/inventario-fisico/acceso";
import {
  ErrorInventario,
  accionJornada,
  cambiarCongelar,
  crearJornada,
  editarJornada,
  jornadaAbierta,
  leerJornada,
  listarJornadas,
} from "@/lib/inventario-fisico/datos";
import { corteEnCurso, pedirCorte } from "@/lib/inventario-fisico/corte";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Jornadas del inventario físico (supervisor).
 * GET            → la abierta (si hay) y el historial
 * GET ?id=       → una jornada
 * POST {accion}  → crear | editar | corte | terminar_conteo | reabrir_conteo | cerrar | cancelar | congelar
 */
export async function GET(request: NextRequest) {
  const { sesion, error } = await requireSupervisor(request);
  if (error) return error;
  try {
    const id = idValido(request.nextUrl.searchParams.get("id"));
    if (id) {
      const j = await leerJornada(id);
      if (!j) return NextResponse.json({ error: "La jornada no existe" }, { status: 404 });
      return NextResponse.json({ jornada: { ...j, corte_en_curso: corteEnCurso(j.id) } });
    }
    const [abierta, historial] = await Promise.all([jornadaAbierta(), listarJornadas()]);
    return NextResponse.json({
      jornada: abierta ? { ...abierta, corte_en_curso: corteEnCurso(abierta.id) } : null,
      historial,
      yo: sesion!.por,
    });
  } catch (e) {
    return respuestaError(e, "GET jornadas");
  }
}

export async function POST(request: NextRequest) {
  const { sesion, error } = await requireSupervisor(request);
  if (error) return error;
  try {
    const body = await request.json().catch(() => ({}));
    const accion = String(body?.accion || "");
    const por = sesion!.por;
    if (accion === "crear") {
      const id = await crearJornada(body, por);
      return NextResponse.json({ ok: true, id });
    }
    const id = idValido(body?.id);
    if (!id) throw new ErrorInventario("Falta la jornada");
    switch (accion) {
      case "editar":
        await editarJornada(id, body, por);
        break;
      case "corte":
        await pedirCorte(id, por, body?.confirmo_avisos === true);
        break;
      case "terminar_conteo":
      case "reabrir_conteo":
      case "cerrar":
      case "cancelar":
        await accionJornada(id, accion, por, body?.motivo);
        break;
      case "congelar":
        await cambiarCongelar(id, body?.congelar === true, body?.motivo, por);
        break;
      default:
        throw new ErrorInventario("Acción desconocida");
    }
    const j = await leerJornada(id);
    return NextResponse.json({ ok: true, jornada: j ? { ...j, corte_en_curso: corteEnCurso(id) } : null });
  } catch (e) {
    return respuestaError(e, "POST jornadas");
  }
}
