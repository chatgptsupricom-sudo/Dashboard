import { NextRequest, NextResponse } from "next/server";
import { accesoPlanificacion } from "@/lib/visitas/acceso";
import { ahoraEnSede, lunesDeFecha } from "@/lib/visitas/planObligatorio";
import { faltantesSemana } from "@/lib/visitas/planObligatorioDatos";

export const dynamic = "force-dynamic";

/**
 * GET ?semana=YYYY-MM-DD (por defecto la de hoy en la sede) → plazo y meta de
 * la semana y quién no cargó el plan (lib/visitas/planObligatorio.ts). El
 * vendedor solo se ve a sí mismo (`falta`); la gerencia, a toda su sede.
 */
export async function GET(request: NextRequest) {
  const acceso = await accesoPlanificacion(request);
  if (acceso.error) return acceso.error;
  try {
    const p = request.nextUrl.searchParams.get("semana") || "";
    const lunes = lunesDeFecha(/^\d{4}-\d{2}-\d{2}$/.test(p) ? p : ahoraEnSede(acceso.companyId).slice(0, 10));
    const { estado, total, faltantes } = await faltantesSemana(acceso.companyId, lunes);
    if (acceso.rol === "vendedor") {
      return NextResponse.json({ success: true, data: { estado, falta: faltantes.some((f) => f.userId === acceso.uid) } });
    }
    return NextResponse.json({ success: true, data: { estado, total, faltantes } });
  } catch (error: any) {
    console.error("Error en faltantes de planificación:", error.message);
    return NextResponse.json({ error: "Error interno" }, { status: 500 });
  }
}
