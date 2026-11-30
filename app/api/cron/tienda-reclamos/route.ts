import { NextResponse } from "next/server";
import { revisarReclamos } from "@/lib/tienda-web/clientes/avisosCuenta";

export const dynamic = "force-dynamic";

/**
 * GET /api/cron/tienda-reclamos: mira en qué va cada reclamo de pedido hecho en Mi cuenta y le avisa al cliente lo que
 * avanzó (aprobado, resuelto, no procede; lib/tienda-web/clientes/avisosCuenta.ts). Lo llama server.js cada 10 min
 * con `Authorization: Bearer $CRON_SECRET`.
 */
export async function GET(request: Request) {
  if (!process.env.CRON_SECRET) {
    console.error("[cron-tienda-reclamos] CRON_SECRET no está configurado");
    return new NextResponse("Cron no configurado", { status: 500 });
  }
  if (request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return new NextResponse("No autorizado", { status: 401 });
  }
  return NextResponse.json({ success: true, resultado: await revisarReclamos() });
}
