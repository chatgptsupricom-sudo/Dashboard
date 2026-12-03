import { NextRequest, NextResponse } from "next/server";
import { requireRoles } from "@/lib/auth/roles";
import { companyIdsEnAlcance } from "@/lib/cxc/alcance";
import { decidirPago, ErrorDecision, ROLES_PAGOS_REPORTADOS } from "@/lib/cxc/pagosReportados";

export const dynamic = "force-dynamic";

// PATCH /api/superadmin/cuentas-por-cobrar/pagos-reportados/<id> { accion: "aplicar" | "rechazar" | "reabrir", texto }
// «Aplicado» (nota opcional, solo para el panel), «Rechazar» (motivo obligatorio: lo ve el cliente) o volverlo a revisión.
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles(request, ROLES_PAGOS_REPORTADOS);
  if (auth.error) return auth.error;
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "Pago inválido" }, { status: 400 });
  const companyIds = companyIdsEnAlcance(auth.payload, "");
  const b = await request.json().catch(() => ({}));
  const quien = String(auth.payload?.name || auth.payload?.email || "Desconocido").slice(0, 160);
  try {
    return NextResponse.json({ success: true, data: await decidirPago(id, companyIds, quien, String(b?.accion || ""), String(b?.texto || "")) });
  } catch (e: any) {
    if (e instanceof ErrorDecision) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error("[cxc/pagos-reportados] decidir:", e?.message || e);
    return NextResponse.json({ error: "No se pudo guardar. Intenta de nuevo." }, { status: 500 });
  }
}
