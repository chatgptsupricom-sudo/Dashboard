import { NextResponse } from "next/server";
import { guardarInsightsDelDia } from "@/lib/marketing/kpiContenido";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * GET /api/cron/kpi-contenido: guarda en ig_media_insights_diario los insights de
 * hoy de las publicaciones recientes y de las historias vivas (lib/marketing/kpiContenido.ts).
 * Lo llama server.js con `Authorization: Bearer $CRON_SECRET`. Sin el permiso
 * de Meta no guarda nada y responde el motivo.
 */
export async function GET(request: Request) {
  if (!process.env.CRON_SECRET) {
    console.error("[cron-kpi-contenido] CRON_SECRET no está configurado");
    return new NextResponse("Cron no configurado", { status: 500 });
  }
  if (request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return new NextResponse("No autorizado", { status: 401 });
  }
  try {
    return NextResponse.json({ success: true, ...(await guardarInsightsDelDia()) });
  } catch (e: any) {
    console.error("[cron-kpi-contenido]", e);
    return NextResponse.json({ success: false, error: e?.message }, { status: 500 });
  }
}
