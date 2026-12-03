import { NextResponse } from "next/server";
import { revisarPagosEnOdoo } from "@/lib/cxc/pagosReportados";

export const dynamic = "force-dynamic";

/**
 * GET /api/cron/tienda-pagos: los pagos reportados desde Mi cuenta que siguen en revisión y cuyas facturas ya no tienen
 * saldo en Odoo quedan aplicados, con correo al cliente (lib/cxc/pagosReportados.ts). Lo llama server.js cada 10 min con
 * `Authorization: Bearer $CRON_SECRET`.
 */
export async function GET(request: Request) {
  if (!process.env.CRON_SECRET) {
    console.error("[cron-tienda-pagos] CRON_SECRET no está configurado");
    return new NextResponse("Cron no configurado", { status: 500 });
  }
  if (request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return new NextResponse("No autorizado", { status: 401 });
  }
  return NextResponse.json({ success: true, resultado: await revisarPagosEnOdoo() });
}
