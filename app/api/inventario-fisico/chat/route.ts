import { NextRequest, NextResponse } from "next/server";
import { idValido, jornadaDeSesion, requireSupervisor, respuestaError } from "@/lib/inventario-fisico/acceso";
import { ErrorInventario } from "@/lib/inventario-fisico/datos";
import { enviarDesdePanel, leerSala, leidoPanel, mensajesPanel, salasChat } from "@/lib/inventario-fisico/chat";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Chat de cada grupo, lado de quien dirige (lib/inventario-fisico/chat.ts).
 * GET ?jornada=          → las salas (un chat por grupo) con lo nuevo de cada una
 * GET ?jornada=&sala=    → además los mensajes de esa sala (0 = sin grupo)
 * POST {jornada, sala, texto, uuid}             → mandar un mensaje al grupo
 * POST {jornada, sala, accion: "leido", hasta_id} → lo leyó
 */
export async function GET(request: NextRequest) {
  const { sesion, error } = await requireSupervisor(request);
  if (error) return error;
  try {
    const sp = request.nextUrl.searchParams;
    const jornada = idValido(sp.get("jornada"));
    if (!jornada) throw new ErrorInventario("Falta la jornada");
    await jornadaDeSesion(sesion!, jornada);
    const salas = await salasChat(jornada);
    if (!sp.has("sala")) return NextResponse.json(salas);
    const sala = leerSala(sp.get("sala"));
    return NextResponse.json({ ...salas, sala, mensajes: await mensajesPanel(jornada, sala) });
  } catch (e) {
    return respuestaError(e, "GET chat");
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
    if (body?.accion === "leido") {
      await leidoPanel(jornada, body?.sala, body?.hasta_id);
      return NextResponse.json({ ok: true });
    }
    const r = await enviarDesdePanel(jornada, body?.sala, body?.texto, body?.uuid, sesion!.por);
    return NextResponse.json({ ok: true, id: r.id });
  } catch (e) {
    return respuestaError(e, "POST chat");
  }
}
