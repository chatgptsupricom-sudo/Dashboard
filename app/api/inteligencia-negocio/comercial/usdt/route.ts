import { NextRequest, NextResponse } from "next/server";
import { requireRoles } from "@/lib/auth/roles";
import { ROL_BI } from "@/lib/auth/inteligenciaNegocio";
import { leerTasas } from "@/lib/inteligencia-negocio/comercial/usdt";

export const dynamic = "force-dynamic";

/** GET: tasa USDT y BCV del día (brecha cambiaria del tablero). */
export async function GET(request: NextRequest) {
  const auth = await requireRoles(request, [ROL_BI]);
  if (auth.error) return auth.error;
  try {
    return NextResponse.json({ valor: { content: [{ type: "text", text: await leerTasas() }] } });
  } catch (e: any) {
    console.error("[comercial usdt]", e?.message);
    return NextResponse.json({ error: { code: "upstream_error", message: "la página de referencia no respondió" } }, { status: 502 });
  }
}
