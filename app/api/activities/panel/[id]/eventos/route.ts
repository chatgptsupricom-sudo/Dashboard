// Panel de actividades: comentarios e historial de una actividad (tabla `activity_events`).
import { requireSession } from "@/lib/auth/roles";
import { alcanceDe, comentar, ErrorActividad, listarEventos, mensajeError } from "@/lib/actividades/datos";
import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

function error(e: unknown) {
  if (e instanceof ErrorActividad) return NextResponse.json({ error: e.message }, { status: e.status });
  console.error("[activities/panel/id/eventos]", e);
  return NextResponse.json({ error: mensajeError(e) }, { status: 500 });
}

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: Ctx) {
  const auth = await requireSession(req);
  if (auth.error) return auth.error;
  try {
    const id = Number((await params).id);
    if (!id) return NextResponse.json({ error: "Actividad inválida" }, { status: 400 });
    return NextResponse.json({ eventos: await listarEventos(alcanceDe(auth.payload), id) });
  } catch (e) {
    return error(e);
  }
}

export async function POST(req: NextRequest, { params }: Ctx) {
  const auth = await requireSession(req);
  if (auth.error) return auth.error;
  try {
    const id = Number((await params).id);
    if (!id) return NextResponse.json({ error: "Actividad inválida" }, { status: 400 });
    const body = await req.json().catch(() => ({}));
    const a = alcanceDe(auth.payload);
    await comentar(a, id, body?.texto);
    return NextResponse.json({ eventos: await listarEventos(a, id) });
  } catch (e) {
    return error(e);
  }
}
