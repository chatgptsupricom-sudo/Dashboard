import { NextResponse } from "next/server";
import { fotografiarCuentas } from "@/lib/marketing/competencia";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * GET /api/cron/competencia-redes: foto del día de cada cuenta de Competencia
 * en redes (lib/marketing/competencia.ts). Lo llama server.js a las 6:15 con
 * `Authorization: Bearer $CRON_SECRET`. Una cuenta a la vez.
 */
export async function GET(request: Request) {
  if (!process.env.CRON_SECRET) {
    console.error("[cron-competencia-redes] CRON_SECRET no está configurado");
    return new NextResponse("Cron no configurado", { status: 500 });
  }
  if (request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return new NextResponse("No autorizado", { status: 401 });
  }
  try {
    return NextResponse.json(await fotografiarCuentas(false));
  } catch (e: any) {
    console.error("[cron-competencia-redes]", e?.message);
    return NextResponse.json({ error: e?.message }, { status: 500 });
  }
}
