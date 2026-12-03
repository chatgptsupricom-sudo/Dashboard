import { NextRequest, NextResponse } from "next/server";
import { requireRoles } from "@/lib/auth/roles";
import { eligePaisMapa, ROLES_MAPA_CLIENTES } from "@/lib/mapaClientes/acceso";
import { contarClientesPorZona } from "@/lib/mapaClientes/conteoClientes";
import { paisDeSede, type PaisMapa } from "@/lib/mapaClientes/zonas";

/**
 * Mapa de clientes del Diseñador: cantidad de clientes por estado y ciudad,
 * ya agregada (lib/mapaClientes/conteoClientes). El país sale del `cids` del
 * token: Valencia y Caracas → Venezuela, Panamá → Panamá. Solo el SuperAdmin
 * (sin sede) y AdminLeads (cualquier sede, lib/mapaClientes/acceso.ts) eligen
 * con `?pais=VE|PA`; sin elegir, el de su sede.
 */
export async function GET(request: NextRequest) {
  const auth = await requireRoles(request, ["diseñador", ...ROLES_MAPA_CLIENTES]);
  if (auth.error) return auth.error;

  const payload = auth.payload!;
  const elige = eligePaisMapa(payload.role);
  const pedido = request.nextUrl.searchParams.get("pais");
  let pais: PaisMapa | null;
  if (elige && (pedido === "VE" || pedido === "PA")) {
    pais = pedido;
  } else {
    // Sin elegir: el país de su sede; quien elige y no tiene sede, Venezuela.
    pais = paisDeSede(payload.cids) ?? (elige ? "VE" : null);
    if (!pais) return NextResponse.json({ error: "Tu usuario no tiene una sede asignada" }, { status: 403 });
  }

  try {
    const datos = await contarClientesPorZona(pais);
    return NextResponse.json(
      { ...datos, puede_elegir_pais: elige },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error: any) {
    console.error("[disenador/mapa-clientes]", error);
    return NextResponse.json({ error: "No se pudo leer Odoo" }, { status: 502 });
  }
}
