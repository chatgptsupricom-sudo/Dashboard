import { cerrados, cola, crear, equipo, largoDeCola, misTickets, pendientesDeVer } from "@/lib/tickets/datos";
import { falloTicket, sesionTickets } from "@/lib/tickets/http";
import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";

// Tickets de soporte del panel (lib/tickets/). Entra cualquier sesión.
//   GET                 -> { permisos, mios, enCola, cola?, equipo? }  cola y equipo: soporte, Gabriel y el SuperAdmin
//   GET ?vista=cerrados -> { cerrados }   los mismos
//   GET ?resumen=1      -> { sinVer }     contador del menú
//   POST {titulo, descripcion, tipo, seccion, prioridad} -> { id }

export async function GET(request: NextRequest) {
  const s = await sesionTickets(request);
  if (s.error) return s.error;
  const { u } = s;
  const q = request.nextUrl.searchParams;
  if (q.get("resumen")) return NextResponse.json({ sinVer: await pendientesDeVer(u) });
  if (q.get("vista") === "cerrados") {
    if (!u.permisos.veTodo) return NextResponse.json({ error: "Permisos insuficientes" }, { status: 403 });
    return NextResponse.json({ cerrados: await cerrados() });
  }
  const mios = await misTickets(u);
  if (!u.permisos.veTodo) return NextResponse.json({ permisos: u.permisos, mios, enCola: await largoDeCola() });
  const [lista, miembros] = await Promise.all([cola(), equipo()]);
  return NextResponse.json({ permisos: u.permisos, mios, enCola: lista.length, cola: lista, equipo: miembros });
}

export async function POST(request: NextRequest) {
  const s = await sesionTickets(request);
  if (s.error) return s.error;
  try {
    return NextResponse.json({ id: await crear(await request.json().catch(() => ({})), s.u) });
  } catch (e) {
    return falloTicket(e);
  }
}
