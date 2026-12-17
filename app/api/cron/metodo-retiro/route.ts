import { avisarFacturadosSinMetodo } from "@/lib/ventas/metodoFacturados";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * GET /api/cron/metodo-retiro: correo al vendedor por los pedidos que se
 * facturaron sin método de retiro (lib/ventas/metodoFacturados.ts). Lo llama
 * server.js cada 5 min con `Authorization: Bearer $CRON_SECRET`.
 */
export async function GET(request: Request) {
  if (!process.env.CRON_SECRET) {
    console.error("[cron-metodo-retiro] CRON_SECRET no está configurado");
    return new NextResponse("Cron no configurado", { status: 500 });
  }
  if (request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return new NextResponse("No autorizado", { status: 401 });
  }
  return NextResponse.json({ success: true, ...(await avisarFacturadosSinMetodo()) });
}
