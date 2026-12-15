import { requireSession } from "@/lib/auth/roles";
import { ErrorTicket, obtener, usuarioTicket, type UsuarioTicket } from "@/lib/tickets/datos";
import type { Ticket } from "@/lib/tickets/tipos";
import { NextRequest, NextResponse } from "next/server";

/**
 * Sesión de las APIs de tickets. Entra cualquier rol: todos pueden pedir
 * soporte, también los de solo lectura (Inteligencia de Negocio), porque el
 * ticket es suyo y no cambia datos de la operación.
 */
export async function sesionTickets(
  request: NextRequest,
): Promise<{ u: UsuarioTicket; error?: undefined } | { u?: undefined; error: NextResponse }> {
  const auth = await requireSession(request, { escrituraPropia: true });
  if (auth.error) return { error: auth.error };
  const u = await usuarioTicket(auth.payload);
  return u ? { u } : { error: NextResponse.json({ error: "Tu usuario no tiene correo en el panel." }, { status: 403 }) };
}

/** Sesión + el ticket de la URL, si lo puede ver. */
export async function ticketDeLaRuta(
  request: NextRequest,
  params: Promise<{ id: string }>,
): Promise<{ u: UsuarioTicket; t: Ticket; error?: undefined } | { u?: undefined; t?: undefined; error: NextResponse }> {
  const s = await sesionTickets(request);
  if (s.error) return { error: s.error };
  const t = await obtener(Number((await params).id), s.u);
  return t ? { u: s.u, t } : { error: NextResponse.json({ error: "No existe o no lo puedes ver" }, { status: 404 }) };
}

/** Un ErrorTicket se le dice al usuario; lo demás queda en el log. */
export function falloTicket(e: unknown): NextResponse {
  if (e instanceof ErrorTicket) return NextResponse.json({ error: e.message }, { status: 400 });
  console.error("[tickets]", e);
  return NextResponse.json({ error: "No se pudo guardar. Intenta de nuevo." }, { status: 500 });
}
