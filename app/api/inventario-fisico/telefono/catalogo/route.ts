import { NextRequest, NextResponse } from "next/server";
import { requireTelefono, respuestaError } from "@/lib/inventario-fisico/acceso";
import { catalogoTelefono } from "@/lib/inventario-fisico/tareas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET → el catálogo de la jornada para buscar sin señal (sin cantidades de
 * Odoo; con el grupo que cuenta cada producto). Va con su versión: el
 * teléfono lo vuelve a bajar cuando cambia.
 */
export async function GET(request: NextRequest) {
  const { ctx, error } = await requireTelefono(request);
  if (error) return error;
  try {
    const j = ctx!.jornada;
    if (!["conteo", "revision"].includes(j.estado)) {
      return NextResponse.json({ version: j.catalogo_version, productos: [], listo: false });
    }
    return NextResponse.json({ version: j.catalogo_version, productos: await catalogoTelefono(j.id), listo: true });
  } catch (e) {
    return respuestaError(e, "GET catalogo");
  }
}
