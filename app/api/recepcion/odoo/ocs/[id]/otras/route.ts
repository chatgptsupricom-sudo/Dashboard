import { skusEnOtrasOcs } from "@/lib/recepcion/odoo";
import { requireRecepcion } from "@/lib/recepcion/servidor";
import { SUCURSALES } from "@/lib/recepcion/flujo";
import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * GET /api/recepcion/odoo/ocs/<id>/otras?cids=9&codigos=["C11CL65301",...]
 *
 * En que otras OC de la sucursal estan los SKU del packing list que no estan
 * en la OC <id> (lib/recepcion/skuOc.ts, buscarEnOtrasOcs): la alerta de SKU
 * del formulario lo muestra. Sin precios.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { sesion, error } = await requireRecepcion(request);
    if (error) return error;
    const poId = Number((await params).id);
    if (!Number.isInteger(poId) || poId <= 0) {
      return NextResponse.json({ error: "OC invalida" }, { status: 400 });
    }
    const url = new URL(request.url);
    const cids = sesion!.cids ?? Number(url.searchParams.get("cids"));
    if (!SUCURSALES.some((s) => s.cids === cids)) {
      return NextResponse.json({ error: "Sucursal invalida" }, { status: 400 });
    }
    let codigos: string[] = [];
    try {
      const v = JSON.parse(url.searchParams.get("codigos") || "[]");
      if (Array.isArray(v)) codigos = v.map((c) => String(c || "").slice(0, 100)).filter((c) => c.trim());
    } catch {
      return NextResponse.json({ error: "Codigos invalidos" }, { status: 400 });
    }
    codigos = [...new Set(codigos)].slice(0, 200);
    return NextResponse.json({ success: true, otras: await skusEnOtrasOcs(cids, poId, codigos) });
  } catch (e: any) {
    console.error("[recepcion] error buscando SKU en otras OC de Odoo:", e?.message);
    return NextResponse.json({ error: "No se pudieron leer las otras OC de Odoo" }, { status: 502 });
  }
}
