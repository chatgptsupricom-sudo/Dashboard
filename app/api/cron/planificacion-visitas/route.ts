import { NextResponse } from "next/server";
import { avisarFaltantes } from "@/lib/visitas/planObligatorioDatos";

export const dynamic = "force-dynamic";

/**
 * GET /api/cron/planificacion-visitas: correo a los asesores que no cargaron
 * el plan de la semana (lib/visitas/planObligatorioDatos.ts). Lo llama
 * server.js cada hora de lunes a viernes con `Authorization: Bearer $CRON_SECRET`;
 * cada asesor recibe uno por semana.
 */
export async function GET(request: Request) {
  if (!process.env.CRON_SECRET) {
    console.error("[cron-planificacion-visitas] CRON_SECRET no está configurado");
    return new NextResponse("Cron no configurado", { status: 500 });
  }
  if (request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return new NextResponse("No autorizado", { status: 401 });
  }
  return NextResponse.json({ success: true, ...(await avisarFaltantes()) });
}
