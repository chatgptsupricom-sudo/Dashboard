import { requireRoles } from "@/lib/auth/roles";
import { sedeDelToken } from "@/lib/auth/sedeRol";
import { facturadosSinMetodo } from "@/lib/ventas/metodoFacturados";
import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * GET: pedidos facturados que siguen sin método de retiro. Vendedor: los suyos;
 * Asistente y Gerencia de Ventas: los de su sede. Lo lee la franja de arriba
 * (components/ventas/AvisoMetodoRetiro.tsx).
 */
export async function GET(request: NextRequest) {
  const auth = await requireRoles(request, ["seller", "vendedor", "asistente de ventas", "gerencia de ventas"]);
  if (auth.error) return auth.error;
  const cid = sedeDelToken(auth.payload);
  if (cid === null) return NextResponse.json({ error: "Tu usuario no tiene sucursal asignada" }, { status: 403 });
  const esVendedor = ["seller", "vendedor"].includes(String(auth.payload?.role || "").toLowerCase().trim());
  const uid = Number(auth.payload?.uid);
  if (esVendedor && !(Number.isInteger(uid) && uid > 0)) {
    return NextResponse.json({ error: "Tu usuario no está enlazado a Odoo" }, { status: 403 });
  }
  try {
    return NextResponse.json({ success: true, pedidos: await facturadosSinMetodo(cid, esVendedor ? uid : null) });
  } catch (e: any) {
    console.error("GET /api/ventas/metodo-retiro/facturados error:", e?.message);
    return NextResponse.json({ error: "No se pudieron leer los pedidos facturados" }, { status: 502 });
  }
}
