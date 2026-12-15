import {
  adjuntos,
  asignar,
  cambiarEstado,
  cambiarPrioridad,
  comentar,
  eventos,
  marcarVisto,
  mover,
  reabrir,
  retirar,
  soltar,
} from "@/lib/tickets/datos";
import { falloTicket, ticketDeLaRuta } from "@/lib/tickets/http";
import { esPrioridad } from "@/lib/tickets/tipos";
import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";

// Un ticket de soporte.
//   GET   -> { ticket, eventos, adjuntos }  quien lo abrió, soporte, Gabriel o el SuperAdmin
//   PATCH {accion}:
//     visto | comentar {texto, interno?}         quien lo puede ver (interno: no lo ve quien lo abrió)
//     retirar                                    quien lo abrió
//     reabrir {texto}                            quien lo abrió o soporte
//     asignar {email}                            tomarlo (email propio, si nadie lo tiene) o, Riccardo y Gabriel, dárselo a otro
//     soltar                                     quien lo tiene, Riccardo o Gabriel
//     estado {estado, nota}                      soporte y Gabriel
//     prioridad {prioridad} | mover {antes_de}   solo Gabriel (antes_de null = al final)

type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: Ctx) {
  const r = await ticketDeLaRuta(request, params);
  if (r.error) return r.error;
  const [lista, archivos] = await Promise.all([eventos(r.t.id, r.u.permisos.veTodo), adjuntos(r.t.id)]);
  return NextResponse.json({ ticket: r.t, eventos: lista, adjuntos: archivos });
}

export async function PATCH(request: NextRequest, { params }: Ctx) {
  const r = await ticketDeLaRuta(request, params);
  if (r.error) return r.error;
  const { t, u } = r;
  const b = await request.json().catch(() => ({}));
  const mal = () => NextResponse.json({ error: "Acción inválida" }, { status: 400 });
  try {
    switch (b?.accion) {
      case "visto":
        await marcarVisto(t, u);
        break;
      case "comentar":
        await comentar(t, b, u);
        break;
      case "retirar":
        await retirar(t, u);
        break;
      case "reabrir":
        await reabrir(t, b, u);
        break;
      case "asignar":
        await asignar(t, b.email, u);
        break;
      case "soltar":
        await soltar(t, u);
        break;
      case "estado":
        await cambiarEstado(t, b, u);
        break;
      case "prioridad":
        if (!esPrioridad(b.prioridad)) return mal();
        await cambiarPrioridad(t, b.prioridad, u);
        break;
      case "mover":
        if (b.antes_de !== null && !Number.isInteger(b.antes_de)) return mal();
        await mover(t, b.antes_de, u);
        break;
      default:
        return mal();
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    return falloTicket(e);
  }
}
