import { NextRequest, NextResponse } from "next/server";
import { requireRoles } from "@/lib/auth/roles";
import { ROL_BI } from "@/lib/auth/inteligenciaNegocio";
import { tableroActivo } from "@/lib/inteligencia-negocio/comercial/datos";
import { CSP_TABLERO } from "@/lib/inteligencia-negocio/comercial/puente";

export const dynamic = "force-dynamic";

/**
 * GET: el HTML del tablero activo, para el iframe de /inteligencia_negocio/precios.
 * Trae adentro costos, márgenes y clientes: solo con sesión de quien ve la
 * sección, y aislado (CSP sandbox) para que el HTML no pueda usar esa sesión.
 */
export async function GET(request: NextRequest) {
  const auth = await requireRoles(request, [ROL_BI]);
  if (auth.error) return auth.error;
  try {
    const t = await tableroActivo();
    if (!t) return NextResponse.json({ error: "Todavía no se ha subido el tablero." }, { status: 404 });
    return new NextResponse(new Uint8Array(t.gz), {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Encoding": "gzip",
        "Content-Security-Policy": CSP_TABLERO,
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (e: any) {
    console.error("[comercial tablero]", e?.message);
    return NextResponse.json({ error: "No se pudo leer el tablero." }, { status: 502 });
  }
}
