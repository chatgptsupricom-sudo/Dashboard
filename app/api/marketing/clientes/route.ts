import { NextRequest, NextResponse } from "next/server";
import { requireRoles } from "@/lib/auth/roles";
import { ROLES_CLIENTES_MARKETING, fueraDeClientes, listaClientes } from "@/lib/marketing/clientes";
import { paisValido } from "@/lib/marketing/clientesTipos";

export const runtime = "nodejs";
export const maxDuration = 300;

/** GET /api/marketing/clientes?pais=VE|PA: clientes activos del país con segmento, tendencia y acciones. */
export async function GET(request: NextRequest) {
  const auth = await requireRoles(request, ROLES_CLIENTES_MARKETING);
  if (auth.error) return auth.error;
  if (fueraDeClientes(auth.payload)) return NextResponse.json({ error: "Sin acceso" }, { status: 403 });
  try {
    const pais = paisValido(new URL(request.url).searchParams.get("pais"));
    return NextResponse.json({ pais, ...(await listaClientes(pais)) });
  } catch (error: any) {
    console.error("[marketing/clientes] GET:", error);
    return NextResponse.json({ error: error?.message || "No se pudieron leer los clientes" }, { status: 500 });
  }
}
