import { NextRequest, NextResponse } from "next/server";
import { requireRoles } from "@/lib/auth/roles";
import { ROL_BI } from "@/lib/auth/inteligenciaNegocio";
import { consultaPermitida } from "@/lib/inteligencia-negocio/comercial/consultas";
import { consultarOdoo, ErrorOdoo } from "@/lib/inteligencia-negocio/comercial/odoo";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * POST {query}: una consulta del tablero a Odoo. Es POST porque el SQL no cabe
 * en una dirección, pero solo lee (`soloLee`). Se ejecuta únicamente si es una
 * de las consultas del tablero (lib/inteligencia-negocio/comercial/consultas.ts).
 */
export async function POST(request: NextRequest) {
  const auth = await requireRoles(request, [ROL_BI], { soloLee: true });
  if (auth.error) return auth.error;
  const q = consultaPermitida((await request.json().catch(() => null))?.query);
  if (!q) {
    return NextResponse.json({ error: { code: "tool_error", message: "consulta no autorizada en el panel." } }, { status: 400 });
  }
  try {
    return NextResponse.json({ valor: await consultarOdoo(q.sql) });
  } catch (e: any) {
    const conocido = e instanceof ErrorOdoo;
    console.error("[comercial odoo]", q.nombre, e?.message);
    return NextResponse.json(
      { error: { code: conocido ? e.code : "server_unavailable", message: conocido ? e.message : "No se pudo leer Odoo.", retryable: conocido && e.retryable } },
      { status: 502 },
    );
  }
}
