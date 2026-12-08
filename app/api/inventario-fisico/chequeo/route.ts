import { NextRequest, NextResponse } from "next/server";
import { idValido, requireSupervisor, respuestaError } from "@/lib/inventario-fisico/acceso";
import { ErrorInventario, leerJornada } from "@/lib/inventario-fisico/datos";
import { chequeoPrevio } from "@/lib/inventario-fisico/chequeo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Chequeo previo al corte (lee Odoo y el panel; tarda unos segundos). */
export async function GET(request: NextRequest) {
  const { error } = await requireSupervisor(request);
  if (error) return error;
  try {
    const id = idValido(request.nextUrl.searchParams.get("jornada"));
    if (!id) throw new ErrorInventario("Falta la jornada");
    const j = await leerJornada(id);
    if (!j) throw new ErrorInventario("La jornada no existe", 404);
    return NextResponse.json(await chequeoPrevio(j));
  } catch (e) {
    return respuestaError(e, "GET chequeo");
  }
}
