import { NextRequest, NextResponse } from "next/server";
import { requireRoles } from "@/lib/auth/roles";
import { ROL_BI } from "@/lib/auth/inteligenciaNegocio";
import { ROLES_ADMINISTRACION, respuestaSedeNoPermitida } from "@/lib/auth/sedeRol";
import { query } from "@/lib/db";
import { editaReglasDe, eligeSedeSpiff, sedeDelSpiff } from "@/lib/spiff/acceso";
import { calcularSpiffDelMes } from "@/lib/spiff/calculo";
import { asegurarColumnasSpiff } from "@/lib/spiff/columnas";

export const dynamic = "force-dynamic";

/** DATE de MySQL (llega como Date local) a YYYY-MM-DD, sin pasar por UTC. */
const dia = (v: any): string | null => {
  if (!v) return null;
  if (v instanceof Date) {
    return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, "0")}-${String(v.getDate()).padStart(2, "0")}`;
  }
  return String(v).slice(0, 10);
};

/**
 * Todo lo de la sección Spiff para un mes y una sede, en una sola llamada:
 *  - `data`: lo ganado por cada vendedor, regla por regla, con las facturas
 *    (y sus líneas) que lo componen: el soporte para pagarlo.
 *  - `reglas`: todas las reglas de la sede (vigentes, próximas, vencidas e
 *    inactivas), para la pestaña Reglas.
 *  - `puedeEditar`: si quien pide crea/edita reglas de esa sede.
 *
 * `?mes=YYYY-MM` (por defecto el actual). La sede es la de `sedeDelSpiff`:
 * SuperAdmin, Gerencia, Operaciones y BI eligen con `?company_id=`;
 * Administración queda en la de su `cids` (sin sede, 403); el resto, la suya.
 */
export async function GET(request: NextRequest) {
  const auth = await requireRoles(request, [
    "gerencia de ventas", "asistente de ventas", "gerente de operaciones", ROL_BI, ...ROLES_ADMINISTRACION,
  ]);
  if (auth.error) return auth.error;

  try {
    const sp = request.nextUrl.searchParams;
    const companyId = sedeDelSpiff(auth.payload, sp);
    if (!companyId) return respuestaSedeNoPermitida();

    const now = new Date();
    const mesParam = sp.get("mes") || "";
    const [anio, mes] = /^\d{4}-\d{2}$/.test(mesParam)
      ? mesParam.split("-").map(Number)
      : [now.getFullYear(), now.getMonth() + 1];

    await asegurarColumnasSpiff();
    const [data, reglas] = await Promise.all([
      calcularSpiffDelMes(companyId, anio, mes, { conFacturas: true }),
      query(
        `SELECT id, company_id, brand_name, tipo, product_name, product_id, categ_id, categ_name, target_amount, spiff_amount,
                modo, fecha_inicio, fecha_fin, active, created_at
           FROM spiff_rules WHERE company_id = ? ORDER BY created_at DESC`,
        [companyId],
      ),
    ]);

    return NextResponse.json({
      success: true,
      data,
      reglas: (reglas.rows as any[]).map((r) => ({
        ...r,
        target_amount: Number(r.target_amount) || 0,
        spiff_amount: Number(r.spiff_amount) || 0,
        product_id: r.product_id != null ? Number(r.product_id) : null,
        categ_id: r.categ_id != null ? Number(r.categ_id) : null,
        active: Number(r.active) ? 1 : 0,
        fecha_inicio: dia(r.fecha_inicio),
        fecha_fin: dia(r.fecha_fin),
      })),
      companyId,
      eligeSede: eligeSedeSpiff(auth.payload),
      puedeEditar: editaReglasDe(auth.payload, companyId),
    });
  } catch (error: any) {
    console.error("Error en resumen de spiff:", error.message);
    return NextResponse.json({ error: "Error interno" }, { status: 500 });
  }
}
