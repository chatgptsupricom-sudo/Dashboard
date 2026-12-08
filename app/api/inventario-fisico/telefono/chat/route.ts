import { NextRequest, NextResponse } from "next/server";
import { requireTelefono, respuestaError } from "@/lib/inventario-fisico/acceso";
import { chatTelefono, enviarDesdeTelefono, leidoTelefono } from "@/lib/inventario-fisico/chat";
import { limitar, respuesta429 } from "@/lib/servicio-tecnico/limites";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * El chat del grupo en el teléfono (con la llave del QR, sin usuario del panel).
 * GET                                → los mensajes de su grupo (o de «Sin grupo»)
 * POST {texto, uuid}                 → mandar un mensaje (20 por minuto por teléfono)
 * POST {accion: "leido", hasta_id}   → lo leyó
 */
export async function GET(request: NextRequest) {
  const { ctx, error } = await requireTelefono(request);
  if (error) return error;
  try {
    return NextResponse.json(await chatTelefono(ctx!));
  } catch (e) {
    return respuestaError(e, "GET chat telefono");
  }
}

export async function POST(request: NextRequest) {
  const { ctx, error } = await requireTelefono(request);
  if (error) return error;
  try {
    const body = await request.json().catch(() => ({}));
    if (body?.accion === "leido") {
      await leidoTelefono(ctx!, body?.hasta_id);
      return NextResponse.json({ ok: true });
    }
    const l = limitar(`inventario-chat:${ctx!.persona.id}`, { max: 20, ventanaSegundos: 60 });
    if (!l.ok) return respuesta429(l.esperaSegundos);
    const r = await enviarDesdeTelefono(ctx!, body?.texto, body?.uuid);
    return NextResponse.json({ ok: true, id: r.id });
  } catch (e) {
    return respuestaError(e, "POST chat telefono");
  }
}
