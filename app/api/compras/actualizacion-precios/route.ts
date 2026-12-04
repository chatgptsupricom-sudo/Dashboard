import { requireRoles } from "@/lib/auth/roles";
import { aplicarPrecio, esPaisPrecios, leerCambios, MAX_CAMBIOS, preciosActuales } from "@/lib/compras/actualizacionPrecios";
import { NextRequest, NextResponse } from "next/server";

const MAX = MAX_CAMBIOS;

/** POST {codigos, pais?} — precio actual de cada SKU en las listas del país (ve = Valencia y Caracas, pa = Panamá). Solo lee. */
export async function POST(request: NextRequest) {
  const auth = await requireRoles(request, ["compras"], { soloLee: true });
  if (auth.error) return auth.error;

  const body = await request.json().catch(() => ({}));
  const codigos = Array.isArray(body?.codigos) ? body.codigos.map((c: unknown) => String(c ?? "").trim()).filter(Boolean) : [];
  if (!codigos.length) return NextResponse.json({ error: "No hay códigos" }, { status: 400 });
  if (codigos.length > MAX) return NextResponse.json({ error: `Máximo ${MAX} productos por Excel` }, { status: 400 });

  const pais = esPaisPrecios(body?.pais) ? body.pais : "ve";
  try {
    return NextResponse.json({ data: await preciosActuales(codigos, pais) });
  } catch (e: any) {
    console.error("❌ actualizacion-precios POST:", e?.message);
    return NextResponse.json({ error: "No se pudo leer Odoo" }, { status: 502 });
  }
}

/**
 * PUT {cambios: [{codigo, precio}], referencia?, pais?} — pone cada precio en las
 * listas del país (ve = Valencia y Caracas, pa = Panamá). Uno que falla no frena a los demás; responde el resultado de cada uno
 * y los precios como quedaron.
 */
export async function PUT(request: NextRequest) {
  const auth = await requireRoles(request, ["compras"]);
  if (auth.error) return auth.error;

  const body = await request.json().catch(() => ({}));
  const leido = leerCambios(body?.cambios, MAX);
  if ("error" in leido) return NextResponse.json({ error: leido.error }, { status: 400 });
  const { cambios } = leido;

  const p = auth.payload as any;
  const autor = { uid: Number(p?.uid) || undefined, nombre: String(p?.name || p?.nombre || ""), email: String(p?.email || "") };
  const referencia = String(body?.referencia ?? "").slice(0, 120);
  const pais = esPaisPrecios(body?.pais) ? body.pais : "ve";

  const resultados: { codigo: string; ok: boolean; error?: string }[] = [];
  for (const c of cambios) {
    try {
      await aplicarPrecio(c.codigo, c.precio, autor, referencia, pais);
      resultados.push({ codigo: c.codigo, ok: true });
    } catch (e: any) {
      resultados.push({ codigo: c.codigo, ok: false, error: e?.message || "Error de Odoo" });
    }
  }

  let data = null;
  try {
    data = await preciosActuales(cambios.map((c) => c.codigo), pais);
  } catch {
    /* la pantalla se queda con lo que tenía */
  }
  return NextResponse.json({ resultados, data });
}
