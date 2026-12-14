import { NextRequest, NextResponse } from "next/server";
import { idValido, jornadaDeSesion, requireSupervisor, respuestaError } from "@/lib/inventario-fisico/acceso";
import { ErrorInventario, borrarUnidad, guardarUnidad, listarUnidades } from "@/lib/inventario-fisico/datos";
import { buscarProductosOdoo } from "@/lib/inventario-fisico/odoo";
import { sedeDeJornada } from "@/lib/inventario-fisico/tipos";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * "Cómo se cuenta" cada producto (supervisor).
 * GET ?jornada=            → notas
 * GET ?jornada=&buscar=    → productos de Odoo para elegir
 * POST {jornada, accion: guardar | borrar, product_id, codigo?, nombre?, nota?}
 */
export async function GET(request: NextRequest) {
  const { sesion, error } = await requireSupervisor(request);
  if (error) return error;
  try {
    const sp = request.nextUrl.searchParams;
    const jornada = idValido(sp.get("jornada"));
    if (!jornada) throw new ErrorInventario("Falta la jornada");
    const j = await jornadaDeSesion(sesion!, jornada);
    const buscar = (sp.get("buscar") || "").trim();
    if (buscar) {
      const productos = await buscarProductosOdoo(sedeDeJornada(j), buscar.slice(0, 80));
      return NextResponse.json({
        productos: productos.map((p) => ({ id: p.id, codigo: p.codigo, nombre: p.nombre, unidad: p.unidad, activo: p.activo })),
      });
    }
    return NextResponse.json({ unidades: await listarUnidades(jornada) });
  } catch (e) {
    return respuestaError(e, "GET unidades");
  }
}

export async function POST(request: NextRequest) {
  const { sesion, error } = await requireSupervisor(request);
  if (error) return error;
  try {
    const body = await request.json().catch(() => ({}));
    const jornada = idValido(body?.jornada);
    if (!jornada) throw new ErrorInventario("Falta la jornada");
    await jornadaDeSesion(sesion!, jornada);
    if (body?.accion === "borrar") {
      const producto = idValido(body?.product_id);
      if (!producto) throw new ErrorInventario("Falta el producto");
      await borrarUnidad(jornada, producto, sesion!.por);
    } else {
      await guardarUnidad(jornada, body, sesion!.por);
    }
    return NextResponse.json({ ok: true, unidades: await listarUnidades(jornada) });
  } catch (e) {
    return respuestaError(e, "POST unidades");
  }
}
