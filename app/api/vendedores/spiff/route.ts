import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/roles";
import { respuestaSedeNoPermitida } from "@/lib/auth/sedeRol";
import { sedeDelSpiff } from "@/lib/spiff/acceso";
import { calcularSpiffDelMes } from "@/lib/spiff/calculo";

export const dynamic = "force-dynamic";

/**
 * El spiff del vendedor en sesión para un mes (`?mes=YYYY-MM`, por defecto el
 * actual), en su sede (`cids`): sus reglas del mes con lo que lleva en cada
 * una y las facturas/NC que lo soportan. Es el MISMO cálculo que ve Gerencia
 * y Administración (`calcularSpiffDelMes`), así lo que ve es lo que se le paga.
 *
 * De los demás vendedores solo sale su posición en el ranking (por spiff) y
 * cuántos son: ni nombres, ni montos, ni facturas.
 */
export async function GET(request: NextRequest) {
  const sesion = await requireSession(request);
  if (sesion.error) return sesion.error;
  const payload = sesion.payload;

  try {
    const sp = request.nextUrl.searchParams;
    const companyId = sedeDelSpiff(payload, sp);
    if (companyId === null) return respuestaSedeNoPermitida();

    const now = new Date();
    const mesParam = sp.get("mes") || "";
    const [anio, mes] = /^\d{4}-\d{2}$/.test(mesParam)
      ? mesParam.split("-").map(Number)
      : [now.getFullYear(), now.getMonth() + 1];

    const resumen = await calcularSpiffDelMes(companyId, anio, mes, { conFacturas: true });
    const uid = Number(payload.uid);
    const yo = resumen.vendedores.find((v) => v.userId === uid) || null;

    // Ranking por spiff (y lo facturado de desempate), sin asistentes ni cuentas internas.
    const ranking = resumen.vendedores
      .filter((v) => !v.excluido && (v.facturado > 0 || v.totalSpiff > 0))
      .sort((a, b) => b.totalSpiff - a.totalSpiff || b.facturado - a.facturado);
    const posicion = yo ? ranking.findIndex((v) => v.userId === uid) + 1 : 0;

    return NextResponse.json({
      success: true,
      mes: resumen.mes,
      companyId,
      reglas: resumen.reglasDelMes,
      yo,
      posicion,
      vendedores: ranking.length,
    });
  } catch (e: any) {
    console.error("Error API spiff del vendedor:", e.message);
    return NextResponse.json({ error: "Error interno" }, { status: 500 });
  }
}
