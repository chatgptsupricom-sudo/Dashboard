import { NextRequest, NextResponse } from "next/server";
import { requireRoles } from "@/lib/auth/roles";
import { ROL_MARKETING_CONTENIDO } from "@/lib/auth/marketingContenido";
import { ROL_BI } from "@/lib/auth/inteligenciaNegocio";
import { kpiContenido } from "@/lib/marketing/kpiContenido";
import { diasPeriodo } from "@/lib/marketing/kpiContenidoTipos";

export const runtime = "nodejs";
export const maxDuration = 120;

const FECHA = /^\d{4}-\d{2}-\d{2}$/;

/** GET /api/marketing/kpi-contenido?desde=&hasta= (por defecto, los últimos 30 días). Solo lee. */
export async function GET(request: NextRequest) {
  const auth = await requireRoles(request, ["adminleads", ROL_MARKETING_CONTENIDO, ROL_BI]);
  if (auth.error) return auth.error;

  const sp = new URL(request.url).searchParams;
  const hoy = new Date().toLocaleDateString("en-CA", { timeZone: "America/Caracas" });
  const hasta = sp.get("hasta") || hoy;
  const desde = sp.get("desde") || new Date(new Date(`${hasta}T00:00:00Z`).getTime() - 29 * 86400000).toISOString().slice(0, 10);
  if (!FECHA.test(desde) || !FECHA.test(hasta) || isNaN(Date.parse(desde)) || isNaN(Date.parse(hasta))) {
    return NextResponse.json({ error: "Fechas no válidas" }, { status: 400 });
  }
  const dias = diasPeriodo(desde, hasta);
  if (dias < 1 || dias > 93 || hasta > hoy) {
    return NextResponse.json({ error: "El período va de 1 a 93 días y no puede pasar de hoy" }, { status: 400 });
  }
  try {
    return NextResponse.json(await kpiContenido(desde, hasta));
  } catch (error: any) {
    console.error("[kpi-contenido] GET:", error);
    return NextResponse.json({ error: error?.message || "No se pudieron leer los KPI" }, { status: 500 });
  }
}
