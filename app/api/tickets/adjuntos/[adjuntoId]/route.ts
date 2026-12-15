import { obtener, obtenerAdjunto } from "@/lib/tickets/datos";
import { sesionTickets } from "@/lib/tickets/http";
import { NextRequest } from "next/server";

export const runtime = "nodejs";

// GET: un archivo, si quien lo pide puede ver su ticket. El Excel se descarga.
export async function GET(request: NextRequest, { params }: { params: Promise<{ adjuntoId: string }> }) {
  const s = await sesionTickets(request);
  if (s.error) return s.error;
  const id = Number((await params).adjuntoId);
  const a = Number.isInteger(id) && id > 0 ? await obtenerAdjunto(id) : null;
  if (!a || !(await obtener(a.ticketId, s.u))) return new Response("No encontrado", { status: 404 });
  const enLinea = a.mime === "application/pdf" || a.mime.startsWith("image/");
  return new Response(new Uint8Array(a.data), {
    headers: {
      "Content-Type": a.mime,
      "Content-Disposition": `${enLinea ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(a.nombre)}`,
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
