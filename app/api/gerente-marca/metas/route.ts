import { NextRequest, NextResponse } from "next/server";
import { OdooUnreachableError } from "@/lib/odoo";
import { alcanceGerente } from "@/lib/gerente-marca/acceso";
import { metasGerente } from "@/lib/gerente-marca/comercial";
import { mesActual, mesValido } from "@/lib/metas-marca/servicio";

export const maxDuration = 60;

/**
 * Meta del mes de las marcas del Gerente de Marca (lib/gerente-marca/comercial.ts):
 * la meta de Metas por marca, lo vendido, el cumplimiento y el mismo período
 * del año anterior.
 *
 * GET ?mes=YYYY-MM&sede=9|10|ambas&gerente=correo (sin mes: el mes en curso).
 */
export async function GET(request: NextRequest) {
  const a = await alcanceGerente(request);
  if (a.error) return a.error;
  const sp = request.nextUrl.searchParams;
  const mes = sp.get("mes") ? mesValido(sp.get("mes")) : mesActual();
  if (!mes) return NextResponse.json({ error: "Mes inválido" }, { status: 400 });
  try {
    const data = await metasGerente(a.asignaciones, a.sedes, mes);
    return NextResponse.json({ success: true, data: { ...data, generado: new Date().toISOString() } });
  } catch (error: any) {
    console.error("Error en gerente-marca/metas:", error?.message);
    const status = error instanceof OdooUnreachableError ? 503 : 500;
    return NextResponse.json({ error: status === 503 ? "Odoo no responde" : "No se pudo leer la meta del mes" }, { status });
  }
}
