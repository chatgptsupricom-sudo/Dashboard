import { asignadosA, cerrados, cola, crear, equipo, largoDeCola, misTickets, novedadesSoporte, pendientesDeVer, recientes } from "@/lib/tickets/datos";
import { falloTicket, sesionTickets } from "@/lib/tickets/http";
import { priorizarYAvisar } from "@/lib/tickets/prioridad";
import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";

// Tickets de soporte del panel (lib/tickets/). Entra cualquier sesión.
//   GET                 -> { permisos, mios, enCola, cola?, recientes?, equipo? }  cola, recientes y equipo: desarrolladores y Gabriel
//   GET ?vista=cerrados -> { cerrados }   los mismos
//   GET ?resumen=1      -> { sinVer, novedades?, asignados? }  contador del menú; novedades = campana del header (desarrolladores
//                          y Gabriel); asignados = los abiertos que tiene esta persona, con quién se los asignó
//   POST {titulo, descripcion, tipo, seccion, prioridad} -> { id }   prioridad = cuánto le afecta; la del ticket la pone la IA

export async function GET(request: NextRequest) {
  const s = await sesionTickets(request);
  if (s.error) return s.error;
  const { u } = s;
  const q = request.nextUrl.searchParams;
  if (q.get("resumen")) {
    const sinVer = await pendientesDeVer(u);
    if (!u.permisos.veTodo) return NextResponse.json({ sinVer });
    const [novedades, asignados] = await Promise.all([novedadesSoporte(), u.permisos.atiende ? asignadosA(u.email) : []]);
    return NextResponse.json({ sinVer, novedades, asignados });
  }
  if (q.get("vista") === "cerrados") {
    if (!u.permisos.veTodo) return NextResponse.json({ error: "Permisos insuficientes" }, { status: 403 });
    return NextResponse.json({ cerrados: await cerrados() });
  }
  const mios = await misTickets(u);
  if (!u.permisos.veTodo) return NextResponse.json({ permisos: u.permisos, mios, enCola: await largoDeCola() });
  const [lista, ultimos, miembros] = await Promise.all([cola(), recientes(), equipo()]);
  return NextResponse.json({ permisos: u.permisos, mios, enCola: lista.length, cola: lista, recientes: ultimos, equipo: miembros });
}

export async function POST(request: NextRequest) {
  const s = await sesionTickets(request);
  if (s.error) return s.error;
  try {
    const id = await crear(await request.json().catch(() => ({})), s.u);
    priorizarYAvisar(id);
    return NextResponse.json({ id });
  } catch (e) {
    return falloTicket(e);
  }
}
