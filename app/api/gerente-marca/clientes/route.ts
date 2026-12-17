import { NextRequest, NextResponse } from "next/server";
import { hoyCaracas } from "@/lib/compras/datosOdoo";
import { OdooUnreachableError } from "@/lib/odoo";
import { alcanceGerente } from "@/lib/gerente-marca/acceso";
import { clientesGerente } from "@/lib/gerente-marca/comercial";

export const maxDuration = 60;

const DIA = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Clientes y vendedores de las marcas del Gerente de Marca
 * (lib/gerente-marca/comercial.ts): quién compra, quién dejó de comprar y
 * cuánto vende cada vendedor. Sin RIF ni datos de contacto.
 *
 * GET ?desde=YYYY-MM-DD&hasta=YYYY-MM-DD&sede=9|10|ambas&gerente=correo
 * (sin fechas: los últimos 90 días).
 */
export async function GET(request: NextRequest) {
  const a = await alcanceGerente(request);
  if (a.error) return a.error;
  const sp = request.nextUrl.searchParams;
  const hoy = hoyCaracas();
  const hace90 = new Date(Date.parse(`${hoy}T00:00:00Z`) - 89 * 86_400_000).toISOString().slice(0, 10);
  const desde = sp.get("desde") || hace90;
  const hasta = sp.get("hasta") || hoy;
  if (!DIA.test(desde) || !DIA.test(hasta) || desde > hasta) {
    return NextResponse.json({ error: "Rango de fechas inválido" }, { status: 400 });
  }
  try {
    const data = await clientesGerente(a.asignaciones, a.sedes, desde, hasta > hoy ? hoy : hasta);
    return NextResponse.json({ success: true, data: { ...data, generado: new Date().toISOString() } });
  } catch (error: any) {
    console.error("Error en gerente-marca/clientes:", error?.message);
    const status = error instanceof OdooUnreachableError ? 503 : 500;
    return NextResponse.json({ error: status === 503 ? "Odoo no responde" : "No se pudieron leer los clientes de Odoo" }, { status });
  }
}
