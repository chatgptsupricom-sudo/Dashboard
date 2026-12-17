import { adjuntos, anotarAdjuntoRechazado, guardarAdjunto } from "@/lib/tickets/datos";
import { falloTicket, ticketDeLaRuta } from "@/lib/tickets/http";
import { EXTENSIONES_ADJUNTO, MAX_ADJUNTO, MAX_ADJUNTOS, MB_ADJUNTO } from "@/lib/tickets/tipos";
import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";

// POST multipart { archivo } -> { ok }. Captura, foto, PDF, Excel, .zip o .html del ticket.
// Si no se acepta, queda anotado en el historial («intentó adjuntar…») para que el equipo lo vea.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const r = await ticketDeLaRuta(request, params);
  if (r.error) return r.error;
  const archivo = (await request.formData().catch(() => null))?.get("archivo");
  const mal = async (error: string) => {
    if (archivo instanceof File) await anotarAdjuntoRechazado(r.t, archivo.name, error, r.u).catch(() => {});
    return NextResponse.json({ error }, { status: 400 });
  };
  const mime = archivo instanceof File ? EXTENSIONES_ADJUNTO[archivo.name.split(".").pop()?.toLowerCase() || ""] : undefined;
  if (!(archivo instanceof File) || !mime) return mal("Sube una imagen (PNG, JPG, WebP), un PDF, un Excel (.xlsx), un .zip o un .html.");
  if (archivo.size > MAX_ADJUNTO) return mal(`El archivo pesa más de ${MB_ADJUNTO} MB.`);
  if ((await adjuntos(r.t.id)).length >= MAX_ADJUNTOS) return mal(`Un ticket lleva hasta ${MAX_ADJUNTOS} archivos.`);
  try {
    await guardarAdjunto(r.t, { nombre: archivo.name, mime, data: Buffer.from(await archivo.arrayBuffer()) }, r.u);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return falloTicket(e);
  }
}
