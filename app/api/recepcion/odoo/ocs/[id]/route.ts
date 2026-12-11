import { lineasDeLaOc } from "@/lib/recepcion/odoo";
import { requireRecepcion } from "@/lib/recepcion/servidor";
import { SUCURSALES } from "@/lib/recepcion/flujo";
import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * GET /api/recepcion/odoo/ocs/<id>?cids=9
 *
 * Productos de la OC de Odoo (codigo, nombre, pedido y pendiente): el
 * formulario del packing list cruza sus SKU con estos (lib/recepcion/skuOc.ts).
 * Sin precios. Almacen ve solo las de su sucursal.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { sesion, error } = await requireRecepcion(request);
    if (error) return error;
    const poId = Number((await params).id);
    if (!Number.isInteger(poId) || poId <= 0) {
      return NextResponse.json({ error: "OC invalida" }, { status: 400 });
    }
    const pedido = Number(new URL(request.url).searchParams.get("cids"));
    const cids = sesion!.cids ?? pedido;
    if (!SUCURSALES.some((s) => s.cids === cids)) {
      return NextResponse.json({ error: "Sucursal invalida" }, { status: 400 });
    }
    return NextResponse.json({ success: true, lineas: await lineasDeLaOc(cids, poId) });
  } catch (e: any) {
    console.error("[recepcion] error leyendo productos de la OC de Odoo:", e?.message);
    return NextResponse.json({ error: "No se pudieron leer los productos de la OC de Odoo" }, { status: 502 });
  }
}
