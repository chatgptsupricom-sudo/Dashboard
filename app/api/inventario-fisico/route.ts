import { NextRequest, NextResponse } from "next/server";
import { idValido, jornadaDeSesion, requireSupervisor, respuestaError, sedePedida } from "@/lib/inventario-fisico/acceso";
import {
  ErrorInventario,
  accionJornada,
  cambiarCongelar,
  crearJornada,
  editarJornada,
  jornadaAbierta,
  leerJornada,
  listarJornadas,
  type Jornada,
} from "@/lib/inventario-fisico/datos";
import { corteEnCurso, pedirCorte } from "@/lib/inventario-fisico/corte";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Jornadas del inventario físico (supervisor). Cada sede tiene las suyas:
 * el gerente ve solo la de su `cids`; el SuperAdmin elige con `?sede=`.
 * GET [?sede=]   → la abierta de la sede (si hay), el historial y las sedes que puede elegir
 * GET ?id=       → una jornada
 * POST {accion}  → crear (con `sede`) | editar | corte | terminar_conteo | reabrir_conteo | cerrar | cancelar | congelar
 *
 * La llave del QR (`registro_token`) no sale de aquí: solo la ruta del
 * registro la usa para armar el enlace.
 */
function publica(j: Jornada) {
  const { registro_token: _llave, ...resto } = j;
  return { ...resto, corte_en_curso: corteEnCurso(j.id) };
}

export async function GET(request: NextRequest) {
  const { sesion, error } = await requireSupervisor(request);
  if (error) return error;
  try {
    const id = idValido(request.nextUrl.searchParams.get("id"));
    if (id) {
      const j = await jornadaDeSesion(sesion!, id);
      return NextResponse.json({ jornada: publica(j) });
    }
    const sede = sedePedida(sesion!, request.nextUrl.searchParams.get("sede"));
    const [abierta, historial, abiertas] = await Promise.all([
      jornadaAbierta(sede),
      listarJornadas(sede),
      Promise.all(sesion!.sedes.map(async (c) => ({ company_id: c, abierta: await jornadaAbierta(c) }))),
    ]);
    return NextResponse.json({
      sede,
      sedes: sesion!.eligeSede
        ? abiertas.map((a) => ({ company_id: a.company_id, abierta: a.abierta ? { id: a.abierta.id, estado: a.abierta.estado, es_prueba: a.abierta.es_prueba } : null }))
        : null,
      jornada: abierta ? publica(abierta) : null,
      historial: historial.map(publica),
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
      const id = await crearJornada(body, sedePedida(sesion!, body?.sede), por);
      return NextResponse.json({ ok: true, id });
    }
    const id = idValido(body?.id);
    if (!id) throw new ErrorInventario("Falta la jornada");
    await jornadaDeSesion(sesion!, id);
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
    return NextResponse.json({ ok: true, jornada: j ? publica(j) : null });
  } catch (e) {
    return respuestaError(e, "POST jornadas");
  }
}
