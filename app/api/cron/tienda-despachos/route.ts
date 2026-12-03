import { NextResponse } from "next/server";
import { revisarDespachos } from "@/lib/tienda-web/clientes/avisoDespacho";

export const dynamic = "force-dynamic";

/**
 * GET /api/cron/tienda-despachos: los pedidos que Seguridad dejó salir en el portón y el correo «Tu pedido salió» a los
 * usuarios de Mi cuenta de esa empresa (lib/tienda-web/clientes/avisoDespacho.ts). Lo llama server.js cada 10 min
 * con `Authorization: Bearer $CRON_SECRET`.
 */
export async function GET(request: Request) {
  if (!process.env.CRON_SECRET) {
    console.error("[cron-tienda-despachos] CRON_SECRET no está configurado");
    return new NextResponse("Cron no configurado", { status: 500 });
  }
  if (request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return new NextResponse("No autorizado", { status: 401 });
  }
  return NextResponse.json({ success: true, resultado: await revisarDespachos() });
}
