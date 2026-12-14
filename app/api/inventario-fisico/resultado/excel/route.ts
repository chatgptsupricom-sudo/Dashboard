import { NextRequest, NextResponse } from "next/server";
import { idValido, jornadaDeSesion, requireSupervisor, respuestaError } from "@/lib/inventario-fisico/acceso";
import { ErrorInventario } from "@/lib/inventario-fisico/datos";
import { armarExcel, libroExcel } from "@/lib/inventario-fisico/excel";
import { movidosDurante, resultadoFinal } from "@/lib/inventario-fisico/resultado";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Excel del resultado de una jornada (lib/inventario-fisico/excel.ts):
 * Resumen, Diferencias e Inventario completo.
 * GET ?jornada=[&costo=1] → .xlsx. Los valores al costo solo para el
 * SuperAdmin y solo si los pide (así el que se reparte no los lleva).
 * Lee Odoo para saber qué se movió durante el conteo; nunca escribe.
 */
export async function GET(request: NextRequest) {
  const { sesion, error } = await requireSupervisor(request);
  if (error) return error;
  const params = request.nextUrl.searchParams;
  try {
    const id = idValido(params.get("jornada"));
    if (!id) throw new ErrorInventario("Falta la jornada");
    await jornadaDeSesion(sesion!, id);
    const conCosto = sesion!.rol === "superadmin" && params.get("costo") === "1";
    const r = await resultadoFinal(id, conCosto, sesion!.por);
    if (!r) throw new ErrorInventario("La jornada no existe", 404);

    let movidos: Awaited<ReturnType<typeof movidosDurante>> | undefined;
    try {
      movidos = await movidosDurante(r.jornada);
    } catch (e: any) {
      console.error("[inventario] Excel: no se pudo leer lo movido en Odoo:", e?.message || e);
    }

    const plan = armarExcel({
      jornada: r.jornada,
      resumen: r.resumen,
      filas: r.filas,
      participantes: r.participantes,
      conCosto,
      movidos: movidos === undefined ? null : movidos?.productos ?? {},
      generada: { por: sesion!.por, at: new Date().toISOString() },
    });
    const bytes = await libroExcel(plan);
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${plan.archivo}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    return respuestaError(e, "GET resultado excel");
  }
}
