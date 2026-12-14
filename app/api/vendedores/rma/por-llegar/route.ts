import { NextRequest, NextResponse } from "next/server";
import { requireRoles } from "@/lib/auth/roles";
import { atrasadoParaVendedor, DIAS_AVISO_VENDEDOR, porLlegarDelVendedor, porLlegarTodos } from "@/lib/rma/porLlegarVendedor";

export const dynamic = "force-dynamic";

/**
 * GET /api/vendedores/rma/por-llegar
 * Tickets de RMA de los clientes del vendedor cuyo equipo todavía no llegó
 * (lib/rma/porLlegarVendedor.ts), los más viejos primero, y cuántos pasan de
 * `DIAS_AVISO_VENDEDOR` días hábiles (el aviso del panel). Solo lectura; el
 * SuperAdmin ve todos. `?atrasados=1`: solo esos.
 */
export async function GET(request: NextRequest) {
  const auth = await requireRoles(request, ["vendedor", "seller"]);
  if (auth.error) return auth.error;

  try {
    const esSuperAdmin = String(auth.payload.role || "").toLowerCase().trim() === "superadmin";
    let casos;
    if (esSuperAdmin) casos = await porLlegarTodos();
    else {
      const sellerId = parseInt(String(auth.payload.uid || ""), 10);
      if (!sellerId) return NextResponse.json({ error: "Token inválido: falta UID" }, { status: 401 });
      casos = await porLlegarDelVendedor(sellerId);
    }
    const atrasados = casos.filter(atrasadoParaVendedor);
    const soloAtrasados = request.nextUrl.searchParams.get("atrasados") === "1";
    return NextResponse.json({
      success: true,
      dias_aviso: DIAS_AVISO_VENDEDOR,
      total: casos.length,
      atrasados: atrasados.length,
      casos: soloAtrasados ? atrasados : casos,
    });
  } catch (error: any) {
    console.error("GET /api/vendedores/rma/por-llegar:", error?.message);
    return NextResponse.json({ error: "No se pudieron cargar los equipos por llegar" }, { status: 500 });
  }
}
