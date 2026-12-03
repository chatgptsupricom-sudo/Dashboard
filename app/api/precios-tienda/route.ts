import { NextRequest, NextResponse } from "next/server";
import { requireRoles } from "@/lib/auth/roles";
import { sedeDelToken } from "@/lib/auth/sedeRol";
import { OdooUnreachableError } from "@/lib/odoo";
import { preciosFaltantes } from "@/lib/tienda-web/preciosFaltantes";
import { COMPANIAS_TIENDA } from "@/lib/tienda-web/clientes/tipos";
import { eligeSedePrecios, ROLES_PRECIOS_FALTANTES } from "@/lib/tienda-web/preciosFaltantesTipos";

export const dynamic = "force-dynamic";

/**
 * GET /api/precios-tienda?sede=9|10|7[&lista=<product.pricelist>]
 * Lo publicado en la tienda web de la sede que no tiene precio en esa lista (lib/tienda-web/preciosFaltantes.ts).
 * SuperAdmin, Compras y BI eligen sede y ven el costo; Gerencia de Ventas, su sede y sin costo. Solo lee Odoo.
 * `cargaPrecios`: Compras y el SuperAdmin en Valencia o Caracas tienen además el Excel con el formato de
 * «Actualización de precios» de Compras (/compras/actualizacion-precios), que pone el precio en las dos listas.
 */
export async function GET(request: NextRequest) {
  const auth = await requireRoles(request, ROLES_PRECIOS_FALTANTES);
  if (auth.error) return auth.error;
  const sp = request.nextUrl.searchParams;
  const elige = eligeSedePrecios(auth.payload?.role);
  const sede = elige ? Number(sp.get("sede") || 9) : sedeDelToken(auth.payload);
  if (!sede) return NextResponse.json({ error: "Tu usuario no tiene sede asignada" }, { status: 403 });
  if (!COMPANIAS_TIENDA.includes(sede)) return NextResponse.json({ error: "Sede inválida" }, { status: 400 });
  const lista = Number(sp.get("lista")) || null;

  try {
    const datos = await preciosFaltantes(sede, lista, elige);
    // Compras (y el SuperAdmin) los carga con su «Actualización de precios», que escribe las listas de Valencia y Caracas.
    const rol = String(auth.payload?.role || "").toLowerCase().trim();
    const cargaPrecios = (rol === "compras" || rol === "superadmin") && (sede === 9 || sede === 10);
    return NextResponse.json({
      success: true,
      data: { ...datos, eligeSede: elige, conCosto: elige, cargaPrecios, actualizado: new Date().toISOString() },
    });
  } catch (e: any) {
    console.error("[precios-tienda]", e?.message || e);
    return NextResponse.json(
      { error: "No se pudo leer Odoo. Intenta de nuevo.", odooCaido: e instanceof OdooUnreachableError },
      { status: 502 },
    );
  }
}
