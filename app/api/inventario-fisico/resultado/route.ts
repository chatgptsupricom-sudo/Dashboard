import { NextRequest, NextResponse } from "next/server";
import { idValido, jornadaDeSesion, requireSupervisor, respuestaError } from "@/lib/inventario-fisico/acceso";
import { ErrorInventario, leerJornada } from "@/lib/inventario-fisico/datos";
import { movidosDurante, resultadoFinal } from "@/lib/inventario-fisico/resultado";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Resultado final de una jornada (lib/inventario-fisico/resultado.ts): el
 * resumen y el inventario final producto por producto. No se pasa nada a Odoo.
 * GET ?jornada=              → {jornada, con_costo, resumen, filas, participantes, quien_mira}. El costo, solo al SuperAdmin.
 * GET ?jornada=&movidos=1    → {movidos}: qué se movió en Odoo en el Central durante el conteo
 *                              (solo lee Odoo; &refrescar=1 salta la memoria).
 */
export async function GET(request: NextRequest) {
  const { sesion, error } = await requireSupervisor(request);
  if (error) return error;
  const params = request.nextUrl.searchParams;
  try {
    const jornada = idValido(params.get("jornada"));
    if (!jornada) throw new ErrorInventario("Falta la jornada");
    await jornadaDeSesion(sesion!, jornada);
    if (params.get("movidos") === "1") {
      const j = await leerJornada(jornada);
      if (!j) throw new ErrorInventario("La jornada no existe", 404);
      try {
        return NextResponse.json({ movidos: await movidosDurante(j, params.get("refrescar") === "1") });
      } catch (e: any) {
        console.error("[inventario] GET resultado movidos:", e?.message || e);
        throw new ErrorInventario("No se pudo leer Odoo. Vuelve a intentar.", 502);
      }
    }
    const r = await resultadoFinal(jornada, sesion!.rol === "superadmin", sesion!.por);
    if (!r) throw new ErrorInventario("La jornada no existe", 404);
    // La llave del QR no sale de la ruta del registro.
    const { registro_token: _llave, ...jornadaSinLlave } = r.jornada;
    return NextResponse.json({ ...r, jornada: jornadaSinLlave });
  } catch (e) {
    return respuestaError(e, "GET resultado");
  }
}
