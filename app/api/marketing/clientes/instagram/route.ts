import { NextRequest, NextResponse } from "next/server";
import { requireRoles } from "@/lib/auth/roles";
import { instagramDe } from "@/lib/tienda-web/clientes/redes";
import { ROLES_CLIENTES_MARKETING, fueraDeClientes } from "@/lib/marketing/clientes";

export const runtime = "nodejs";

/** GET ?usuario=: perfil público de Instagram (business_discovery), al tocar el botón de la ficha. */
export async function GET(request: NextRequest) {
  const auth = await requireRoles(request, ROLES_CLIENTES_MARKETING);
  if (auth.error) return auth.error;
  if (fueraDeClientes(auth.payload)) return NextResponse.json({ error: "Sin acceso" }, { status: 403 });
  const usuario = (new URL(request.url).searchParams.get("usuario") || "").trim().slice(0, 100);
  if (!usuario) return NextResponse.json({ error: "Falta la cuenta" }, { status: 400 });
  try {
    return NextResponse.json(await instagramDe(usuario));
  } catch (error: any) {
    console.error("[marketing/clientes] instagram:", error);
    return NextResponse.json({ error: error?.message || "No se pudo leer Instagram" }, { status: 500 });
  }
}
