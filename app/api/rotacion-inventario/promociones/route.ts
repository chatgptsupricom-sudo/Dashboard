import { NextRequest, NextResponse } from "next/server";
import { OdooUnreachableError } from "@/lib/odoo";
import { alcanceRotacion, sedesPedidas } from "@/lib/rotacion-inventario/alcance";
import { ErrorPromocion, crearPromocion, promocionesDeSedes } from "@/lib/rotacion-inventario/promociones";
import type { RespuestaPromociones } from "@/lib/rotacion-inventario/promocionesTipos";

export const dynamic = "force-dynamic";

/**
 * Productos en promoción (lib/rotacion-inventario/promociones.ts).
 * GET ?sede=9|10|7|todas — las promociones de la sede con la rotación de cada
 * producto. POST {sedes, nombre, desde, hasta, conImpuesto, archivo,
 * renglones: [{codigo, descripcion, precio, precioNormal?, porSede?}]} — carga una promoción (una por
 * sede); solo SuperAdmin y Oscar de Compras.
 */
export async function GET(request: NextRequest) {
  const a = await alcanceRotacion(request);
  if (a.error) return a.error;
  const sedes = sedesPedidas(a, request.nextUrl.searchParams.get("sede") ?? String(a.sedesPermitidas[0]));
  if (!sedes.length) return NextResponse.json({ error: "Sede inválida" }, { status: 400 });
  try {
    const r = await promocionesDeSedes(sedes);
    const respuesta: RespuestaPromociones = {
      ...r,
      sedes,
      puedeEditar: a.puedeEditar,
      eligeSede: a.eligeSede,
      sedesPermitidas: a.sedesPermitidas,
    };
    return NextResponse.json(respuesta);
  } catch (e: any) {
    console.error("[rotacion-inventario/promociones]", e?.message);
    return NextResponse.json(
      { error: "No se pudieron leer las promociones. Intenta de nuevo.", odooCaido: e instanceof OdooUnreachableError },
      { status: 502 },
    );
  }
}

export async function POST(request: NextRequest) {
  const a = await alcanceRotacion(request, { soloEdita: true });
  if (a.error) return a.error;
  const body = await request.json().catch(() => ({}));
  const pedidas: number[] = (Array.isArray(body.sedes) ? body.sedes : [body.sedes]).map(Number);
  const sedes = [...new Set(pedidas)].filter((s) => a.sedesPermitidas.includes(s));
  if (!sedes.length || sedes.length !== pedidas.length) return NextResponse.json({ error: "Sede inválida" }, { status: 400 });
  try {
    const ids = await crearPromocion(
      {
        sedes,
        nombre: body.nombre,
        desde: body.desde,
        hasta: body.hasta || null,
        conImpuesto: !!body.conImpuesto,
        archivo: body.archivo ?? null,
        renglones: body.renglones,
      },
      a.usuario,
    );
    return NextResponse.json({ ids });
  } catch (e: any) {
    if (e instanceof ErrorPromocion) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error("[rotacion-inventario/promociones] POST", e?.message);
    return NextResponse.json({ error: "No se pudo guardar la promoción." }, { status: 500 });
  }
}
