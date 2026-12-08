import { NextRequest, NextResponse } from "next/server";
import { idValido, requireSupervisor, respuestaError } from "@/lib/inventario-fisico/acceso";
import { ErrorInventario } from "@/lib/inventario-fisico/datos";
import { resultadoFinal } from "@/lib/inventario-fisico/resultado";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Resultado final de una jornada (lib/inventario-fisico/resultado.ts): el
 * resumen y el inventario final producto por producto. No se pasa nada a Odoo.
 * GET ?jornada=  → {jornada, con_costo, resumen, filas}. El costo, solo al SuperAdmin.
 */
export async function GET(request: NextRequest) {
  const { sesion, error } = await requireSupervisor(request);
  if (error) return error;
  try {
    const jornada = idValido(request.nextUrl.searchParams.get("jornada"));
    if (!jornada) throw new ErrorInventario("Falta la jornada");
    const r = await resultadoFinal(jornada, sesion!.rol === "superadmin");
    if (!r) throw new ErrorInventario("La jornada no existe", 404);
    return NextResponse.json(r);
  } catch (e) {
    return respuestaError(e, "GET resultado");
  }
}
