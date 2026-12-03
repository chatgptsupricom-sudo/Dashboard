import { NextRequest, NextResponse } from "next/server";
import { requireRoles } from "@/lib/auth/roles";
import { companyIdsEnAlcance } from "@/lib/cxc/alcance";
import { listarPagos, ROLES_PAGOS_REPORTADOS } from "@/lib/cxc/pagosReportados";

export const dynamic = "force-dynamic";

// GET /api/superadmin/cuentas-por-cobrar/pagos-reportados?empresa=&estado=por_revisar|aplicado|rechazado
// Los pagos que reportaron los clientes en la tienda web, con el saldo de hoy de cada factura (lib/cxc/pagosReportados.ts).
export async function GET(request: NextRequest) {
  const auth = await requireRoles(request, ROLES_PAGOS_REPORTADOS);
  if (auth.error) return auth.error;
  const sp = request.nextUrl.searchParams;
  const companyIds = companyIdsEnAlcance(auth.payload, sp.get("empresa") || "");
  if (!companyIds.length) return NextResponse.json({ error: "No tienes acceso a esa sede" }, { status: 403 });
  try {
    return NextResponse.json({ success: true, data: { companyIds, ...(await listarPagos(companyIds, sp.get("estado") || "")) } });
  } catch (e: any) {
    console.error("[cxc/pagos-reportados]", e?.message || e);
    return NextResponse.json({ error: "No se pudieron leer los pagos reportados. Intenta de nuevo." }, { status: 500 });
  }
}
