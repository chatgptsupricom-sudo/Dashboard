import { NextRequest, NextResponse } from "next/server";
import { alcanceRotacion } from "@/lib/rotacion-inventario/alcance";
import { ErrorPromocion, editarPromocion } from "@/lib/rotacion-inventario/promociones";

export const dynamic = "force-dynamic";

/**
 * PATCH /api/rotacion-inventario/promociones/<id> {nombre?, desde?, hasta?,
 * conImpuesto?} cambia la promoción; {anular: motivo} la anula. Solo
 * SuperAdmin y Oscar de Compras.
 */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const a = await alcanceRotacion(request, { soloEdita: true });
  if (a.error) return a.error;
  const id = Number((await params).id);
  if (!(id > 0)) return NextResponse.json({ error: "Promoción inválida" }, { status: 400 });
  const body = await request.json().catch(() => ({}));
  try {
    await editarPromocion(id, body, a.usuario, a.sedesPermitidas);
    return NextResponse.json({ ok: true });
  } catch (e: any) {
    if (e instanceof ErrorPromocion) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error("[rotacion-inventario/promociones] PATCH", e?.message);
    return NextResponse.json({ error: "No se pudo guardar." }, { status: 500 });
  }
}
