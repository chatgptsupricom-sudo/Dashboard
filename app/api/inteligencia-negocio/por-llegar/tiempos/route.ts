import { NextRequest, NextResponse } from "next/server";
import { requireRoles } from "@/lib/auth/roles";
import { ROL_BI } from "@/lib/auth/inteligenciaNegocio";
import { SEDES_POR_LLEGAR } from "@/lib/inteligencia-negocio/porLlegar";
import { tiemposEntrega } from "@/lib/inteligencia-negocio/tiemposEntrega";
import { PERIODOS_ENTREGA } from "@/lib/inteligencia-negocio/tiemposEntregaTipos";

export const dynamic = "force-dynamic";

/**
 * GET /api/inteligencia-negocio/por-llegar/tiempos?empresa=todas|valencia|caracas|panama&periodo=3|6|12|24|todo
 * Tiempos de entrega por proveedor (lib/inteligencia-negocio/tiemposEntrega.ts).
 * Solo el rol Inteligencia de Negocio (dic-2026, a pedido): ni el SuperAdmin
 * ni Marketing y Electrodomésticos, que en el resto de BI entran.
 */
export async function GET(request: NextRequest) {
  const auth = await requireRoles(request, [ROL_BI]);
  if (auth.error) return auth.error;
  const rol = String(auth.payload?.role ?? "").toLowerCase().trim();
  if (rol !== ROL_BI) return NextResponse.json({ error: "Solo Inteligencia de Negocio" }, { status: 403 });

  const params = request.nextUrl.searchParams;
  const empresa = (params.get("empresa") || "todas").toLowerCase();
  const sedes = SEDES_POR_LLEGAR[empresa];
  if (!sedes) return NextResponse.json({ error: "Sede inválida" }, { status: 400 });
  const periodo = params.get("periodo") || "12";
  if (!(PERIODOS_ENTREGA as readonly string[]).includes(periodo)) {
    return NextResponse.json({ error: "Período inválido" }, { status: 400 });
  }

  try {
    const datos = await tiemposEntrega(sedes, periodo);
    return NextResponse.json({ success: true, data: { empresa, periodo, ...datos } });
  } catch (e: any) {
    console.error("[bi-tiempos-entrega]", e?.message);
    return NextResponse.json({ error: "No se pudo leer Odoo. Intenta de nuevo." }, { status: 502 });
  }
}
