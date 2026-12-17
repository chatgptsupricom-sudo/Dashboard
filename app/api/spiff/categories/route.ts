import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/roles";
import { callOdooRPC } from "@/lib/odoo";

export const dynamic = "force-dynamic";

/**
 * Categorías de Odoo que tienen productos a la venta de una marca
 * (`?brand=`; sin marca, de todas), para las reglas de spiff por categoría.
 * Cada una con cuántos productos tiene.
 */
export async function GET(request: NextRequest) {
  const auth = await requireSession(request);
  if (auth.error) return auth.error;

  const brand = request.nextUrl.searchParams.get("brand") || "";
  try {
    const grupos = (await callOdooRPC<any[]>(
      "product.product",
      "read_group",
      [[["sale_ok", "=", true], ...(brand ? [["x_studio_marca", "=", brand]] : [])], ["categ_id"], ["categ_id"]],
      { lazy: false },
    )) || [];
    return NextResponse.json(
      grupos
        .filter((g) => g.categ_id)
        .map((g) => ({ id: g.categ_id[0], name: g.categ_id[1], productos: g.__count ?? g.categ_id_count ?? 0 }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    );
  } catch (e: any) {
    console.error("GET /api/spiff/categories error:", e?.message);
    return NextResponse.json([]);
  }
}
