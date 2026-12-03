import { NextRequest, NextResponse } from "next/server";
import { requireRoles } from "@/lib/auth/roles";
import { companyIdsEnAlcance } from "@/lib/cxc/alcance";
import { archivoPago, ROLES_PAGOS_REPORTADOS } from "@/lib/cxc/pagosReportados";

export const dynamic = "force-dynamic";

// GET /api/superadmin/cuentas-por-cobrar/pagos-reportados/<id>/archivo — el comprobante que subió el cliente.
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles(request, ROLES_PAGOS_REPORTADOS);
  if (auth.error) return auth.error;
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "Pago inválido" }, { status: 400 });
  const a = await archivoPago(id, companyIdsEnAlcance(auth.payload, ""));
  if (!a) return NextResponse.json({ error: "Comprobante no encontrado" }, { status: 404 });
  return new NextResponse(new Uint8Array(a.datos), {
    headers: {
      "Content-Type": a.mime,
      "Content-Disposition": `inline; filename="${a.nombre.replace(/[^\w.\- ]+/g, "_")}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
