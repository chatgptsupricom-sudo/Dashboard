import { NextRequest, NextResponse } from "next/server";
import { requireRoles } from "@/lib/auth/roles";
import { ROL_MARKETING_CONTENIDO } from "@/lib/auth/marketingContenido";
import { ROL_BI } from "@/lib/auth/inteligenciaNegocio";
import { agregarCuenta, quitarCuenta, resumenCompetencia } from "@/lib/marketing/competencia";

export const runtime = "nodejs";
export const maxDuration = 120;

// BI entra a leer: requireRoles le responde 403 a POST/DELETE.
const ROLES = ["adminleads", ROL_MARKETING_CONTENIDO, ROL_BI];

/** GET /api/marketing/competencia?dias=30|90: cada cuenta con su perfil, métricas, puestos y top publicaciones. */
export async function GET(request: NextRequest) {
  const auth = await requireRoles(request, ROLES);
  if (auth.error) return auth.error;
  try {
    const dias = new URL(request.url).searchParams.get("dias") === "90" ? 90 : 30;
    return NextResponse.json({ dias, ...(await resumenCompetencia(dias)) });
  } catch (error: any) {
    console.error("[competencia] GET:", error);
    return NextResponse.json({ error: error?.message || "No se pudo leer la competencia" }, { status: 500 });
  }
}

/** POST {username}: agrega un competidor si Instagram lo deja leer. */
export async function POST(request: NextRequest) {
  const auth = await requireRoles(request, ROLES);
  if (auth.error) return auth.error;
  try {
    const body = await request.json().catch(() => ({}));
    const cids = Number(auth.payload?.cids);
    const r = await agregarCuenta(
      String(body?.username ?? ""),
      String(auth.payload?.email || auth.payload?.name || "usuario"),
      Number.isFinite(cids) && cids > 0 ? cids : null,
    );
    if (r.error) return NextResponse.json({ error: r.error }, { status: 400 });
    return NextResponse.json({ ok: true });
  } catch (error: any) {
    console.error("[competencia] POST:", error);
    return NextResponse.json({ error: error?.message || "No se pudo agregar la cuenta" }, { status: 500 });
  }
}

/** DELETE ?id=: deja de seguir la cuenta (la nuestra no se quita). */
export async function DELETE(request: NextRequest) {
  const auth = await requireRoles(request, ROLES);
  if (auth.error) return auth.error;
  const id = Number(new URL(request.url).searchParams.get("id"));
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "Cuenta no válida" }, { status: 400 });
  try {
    if (!(await quitarCuenta(id))) return NextResponse.json({ error: "No se puede quitar esa cuenta" }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (error: any) {
    console.error("[competencia] DELETE:", error);
    return NextResponse.json({ error: error?.message || "No se pudo quitar la cuenta" }, { status: 500 });
  }
}
