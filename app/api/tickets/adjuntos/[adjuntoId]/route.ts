import { obtener, obtenerAdjunto } from "@/lib/tickets/datos";
import { sesionTickets } from "@/lib/tickets/http";
import { descargaAdjunto } from "@/lib/tickets/tipos";
import { NextRequest } from "next/server";

export const runtime = "nodejs";

// GET: un archivo, si quien lo pide puede ver su ticket. Excel, .zip y .html se descargan.
export async function GET(request: NextRequest, { params }: { params: Promise<{ adjuntoId: string }> }) {
  const s = await sesionTickets(request);
  if (s.error) return s.error;
  const id = Number((await params).adjuntoId);
  const a = Number.isInteger(id) && id > 0 ? await obtenerAdjunto(id) : null;
  if (!a || !(await obtener(a.ticketId, s.u))) return new Response("No encontrado", { status: 404 });
  const { tipo, enLinea } = descargaAdjunto(a.mime);
  return new Response(new Uint8Array(a.data), {
    headers: {
      "Content-Type": tipo,
      "Content-Disposition": `${enLinea ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(a.nombre)}`,
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
