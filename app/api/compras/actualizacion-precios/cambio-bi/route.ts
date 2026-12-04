import { requireRoles } from "@/lib/auth/roles";
import { aplicarPrecio, esPaisPrecios, LISTAS_POR_PAIS, leerCambios, preciosActuales, type PaisPrecios, type PrecioActual } from "@/lib/compras/actualizacionPrecios";
import {
  leerMotivo,
  listarCambiosBI,
  MAX_PRODUCTOS_BI,
  registrarCambioBI,
  SOLICITANTE_BI,
  type ProductoCambiado,
} from "@/lib/compras/cambioPrecioBI";
import { NextRequest, NextResponse } from "next/server";

/** GET — los últimos cambios de precio pedidos por Inteligencia de Negocio. */
export async function GET(request: NextRequest) {
  const auth = await requireRoles(request, ["compras"]);
  if (auth.error) return auth.error;
  try {
    return NextResponse.json({ data: await listarCambiosBI(50) });
  } catch (e: any) {
    console.error("❌ actualizacion-precios/cambio-bi GET:", e?.message);
    return NextResponse.json({ error: "No se pudo leer el historial" }, { status: 500 });
  }
}

const CLAVE: Record<string, keyof PrecioActual> = { Valencia: "valencia", Caracas: "caracas", "Panamá": "panama" };

/**
 * POST {pais, motivo, cambios: [{codigo, precio}], excel?} — pone cada precio en las
 * listas del país como el Excel, con la nota en Odoo del pedido de BI y su
 * motivo, y avisa por correo a Presidencia lo que sí se cambió.
 */
export async function POST(request: NextRequest) {
  const auth = await requireRoles(request, ["compras"]);
  if (auth.error) return auth.error;

  const body = await request.json().catch(() => ({}));
  const m = leerMotivo(body?.motivo);
  if ("error" in m) return NextResponse.json({ error: m.error }, { status: 400 });
  const leido = leerCambios(body?.cambios, MAX_PRODUCTOS_BI);
  if ("error" in leido) return NextResponse.json({ error: leido.error }, { status: 400 });
  const pais: PaisPrecios = esPaisPrecios(body?.pais) ? body.pais : "ve";

  const p = auth.payload as any;
  const autor = { uid: Number(p?.uid) || undefined, nombre: String(p?.name || p?.nombre || ""), email: String(p?.email || "") };
  const referencia = `el pedido de ${SOLICITANTE_BI}. Motivo: ${m.motivo}`;

  const resultados: { codigo: string; ok: boolean; error?: string }[] = [];
  const cambiados: ProductoCambiado[] = [];
  for (const c of leido.cambios) {
    try {
      const antes = await aplicarPrecio(c.codigo, c.precio, autor, referencia, pais);
      cambiados.push({
        codigo: c.codigo,
        nombre: antes.nombreOdoo,
        precio: c.precio,
        antes: LISTAS_POR_PAIS[pais].map((l) => ({ sede: l.nombre, precio: (antes[CLAVE[l.nombre]] as number | null) ?? null })),
      });
      resultados.push({ codigo: c.codigo, ok: true });
    } catch (e: any) {
      resultados.push({ codigo: c.codigo, ok: false, error: e?.message || "Error de Odoo" });
    }
  }

  const aviso = cambiados.length
    ? await registrarCambioBI({ pais, motivo: m.motivo, excel: String(body?.excel ?? "").trim().toUpperCase().slice(0, 60) || null, productos: cambiados, autor })
    : null;

  let data = null;
  try {
    data = await preciosActuales(leido.cambios.map((c) => c.codigo), pais);
  } catch {
    /* la pantalla se queda con lo que tenía */
  }
  return NextResponse.json({ resultados, data, aviso });
}
