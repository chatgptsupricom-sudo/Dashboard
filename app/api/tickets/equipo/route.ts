import { equipo, guardarEquipo, usuariosDelPanel } from "@/lib/tickets/datos";
import { falloTicket, sesionTickets } from "@/lib/tickets/http";
import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";

// Equipo de soporte: quiénes atienden los tickets. Solo Gabriel y el SuperAdmin.
//   GET -> { equipo, usuarios }
//   PUT { correos: [] }

export async function GET(request: NextRequest) {
  const s = await sesionTickets(request);
  if (s.error) return s.error;
  if (!s.u.permisos.configura) return NextResponse.json({ error: "Permisos insuficientes" }, { status: 403 });
  const [miembros, usuarios] = await Promise.all([equipo(), usuariosDelPanel()]);
  return NextResponse.json({ equipo: miembros, usuarios });
}

export async function PUT(request: NextRequest) {
  const s = await sesionTickets(request);
  if (s.error) return s.error;
  try {
    const b = await request.json().catch(() => ({}));
    await guardarEquipo(b?.correos, s.u);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return falloTicket(e);
  }
}
