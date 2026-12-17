import { requireRoles } from "@/lib/auth/roles";
import { sedeRma } from "@/lib/rma/sedeSesion";
import { ErrorPresupuesto, guardarRenglon, listarTabulador } from "@/lib/rma/presupuesto/datos";
import { validarRenglon } from "@/lib/rma/presupuesto/tipos";
import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/** Sedes con RMA: Valencia, Caracas y Panamá. */
const SEDES = [9, 10, 7];

/**
 * Tabulador de RMA: los precios con que se arma el presupuesto previo
 * (lib/rma/presupuesto). Cada RMA ve y cambia el de su sede; el SuperAdmin
 * elige la sede (`?company_id=` / `company_id`).
 *
 *   GET  ?company_id=&activos=1    renglones (activos = solo los que se usan)
 *   POST {id?, company_id?, tipo, concepto, detalle, precio, activo}   crea o cambia uno
 *
 * Un renglón no se borra: se desactiva (los presupuestos guardan su copia).
 */
export async function GET(request: NextRequest) {
  const auth = await requireRoles(request, ["rma"]);
  if (auth.error) return auth.error;
  const p = new URL(request.url).searchParams;
  const sede = sedeRma(auth.payload, p.get("company_id"));
  if (sede.error) return sede.error;
  try {
    const renglones = await listarTabulador(sede.companyId, p.get("activos") === "1");
    return NextResponse.json({ success: true, renglones });
  } catch (e: any) {
    console.error("GET /api/rma/tabulador:", e?.message);
    return NextResponse.json({ error: "No se pudo leer el tabulador" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireRoles(request, ["rma"]);
  if (auth.error) return auth.error;
  const body = await request.json().catch(() => ({}));
  const sede = sedeRma(auth.payload, body?.company_id != null ? String(body.company_id) : null);
  if (sede.error) return sede.error;
  const companyId = sede.companyId;
  if (!companyId || !SEDES.includes(companyId)) {
    return NextResponse.json({ error: "Elige la sede del tabulador." }, { status: 400 });
  }
  const v = validarRenglon(body || {});
  if (v.error) return NextResponse.json({ error: v.error }, { status: 400 });
  try {
    const id = await guardarRenglon(
      companyId,
      Number.isInteger(body.id) && body.id > 0 ? body.id : null,
      v.renglon!,
      auth.payload?.name || auth.payload?.email || "RMA",
    );
    return NextResponse.json({ success: true, id });
  } catch (e: any) {
    if (e instanceof ErrorPresupuesto) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error("POST /api/rma/tabulador:", e?.message);
    return NextResponse.json({ error: "No se pudo guardar" }, { status: 500 });
  }
}
