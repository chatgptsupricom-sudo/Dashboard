import { NextRequest, NextResponse } from "next/server";
import { requireRoles, ROLES_LEADS } from "@/lib/auth/roles";
import { ROL_MARKETING_CONTENIDO } from "@/lib/auth/marketingContenido";
import { productosCatalogo, sedesCatalogo } from "@/lib/adminleads/catalogo";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * GET /api/adminleads/catalogo?sede=9|10|todas[&sinStock=1]
 * Productos a la venta con precio de la sede (lib/adminleads/catalogo.ts).
 * Marca y «sin imagen» se filtran en la pantalla.
 */
export async function GET(request: NextRequest) {
  const auth = await requireRoles(request, [...ROLES_LEADS, ROL_MARKETING_CONTENIDO]);
  if (auth.error) return auth.error;

  try {
    const { searchParams } = new URL(request.url);
    const sedes = sedesCatalogo(searchParams.get("sede"));
    if (!sedes) return NextResponse.json({ error: "Sede no válida" }, { status: 400 });
    const resultado = await productosCatalogo(sedes, { sinStock: searchParams.get("sinStock") === "1" });
    return NextResponse.json(resultado);
  } catch (error: any) {
    console.error("Error en API de catálogo adminLeads:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
