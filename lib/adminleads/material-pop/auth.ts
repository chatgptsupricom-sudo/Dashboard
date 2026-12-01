import { NextRequest, NextResponse } from "next/server";
import { ROL_BI, veTodasLasSedes } from "@/lib/auth/inteligenciaNegocio";
import { esRolMarketingElectro, ROL_MARKETING_ELECTRO } from "@/lib/auth/marketingElectro";
import { requireRoles } from "@/lib/auth/roles";
import { esRolContenido, ROL_MARKETING_CONTENIDO } from "@/lib/auth/marketingContenido";

/**
 * Guard para el módulo Material POP.
 *
 * Acceso exclusivo para:
 * - superAdmin
 * - adminLeads con cids = 9 (Valencia)
 * - Inteligencia de Negocio, solo lectura (requireRoles le corta lo que escribe)
 */
export async function requireAdminLeadsValencia(
  request: NextRequest,
): Promise<{ payload?: any; error?: NextResponse }> {
  const auth = await requireRoles(request, ["adminleads", ROL_MARKETING_CONTENIDO, ROL_BI, ROL_MARKETING_ELECTRO]);
  if (auth.error) return auth;

  const payload = auth.payload!;
  const userRole = String(payload.role || "").toLowerCase().trim();

  if (veTodasLasSedes(userRole)) {
    return { payload };
  }
  // Marketing y Electrodomésticos lee el módulo (es de Valencia) sea cual sea
  // su cids; requireRoles le corta lo que escribe.
  if (esRolMarketingElectro(userRole)) {
    return { payload };
  }

  const cids = Number(payload.cids);
  if (esRolContenido(userRole) && cids === 9) {
    return { payload };
  }

  return {
    error: NextResponse.json(
      { error: "Este módulo solo está disponible para AdminLeads de Valencia" },
      { status: 403 },
    ),
  };
}

/**
 * Resuelve el cids de la sesión.
 * superAdmin y BI => null (ven todo).
 * adminLeads => 9.
 */
export function resolveMaterialPopCids(payload: any): number | null {
  const userRole = String(payload.role || "").toLowerCase().trim();
  if (veTodasLasSedes(userRole)) return null;
  return 9;
}

/**
 * Guard para la vista de solicitudes del vendedor.
 *
 * Mismo corte por sede que el módulo: solo Valencia (cids 9). superAdmin entra
 * para poder probar.
 */
export async function requireVendedorValencia(
  request: NextRequest,
): Promise<{ payload?: any; error?: NextResponse }> {
  const auth = await requireRoles(request, ["vendedor", "seller"]);
  if (auth.error) return auth;

  const payload = auth.payload!;
  const userRole = String(payload.role || "").toLowerCase().trim();
  if (userRole === "superadmin") return { payload };

  if (Number(payload.cids) === 9) return { payload };

  return {
    error: NextResponse.json(
      { error: "Material POP solo está disponible para vendedores de Valencia" },
      { status: 403 },
    ),
  };
}

/**
 * Lectura del catálogo: la necesitan el adminLeads que administra el módulo y
 * el vendedor que arma una solicitud. Solo para GET; todo lo que escribe sigue
 * pidiendo `requireAdminLeadsValencia`.
 */
export async function requireLecturaMaterialPop(
  request: NextRequest,
): Promise<{ payload?: any; error?: NextResponse }> {
  const comoAdmin = await requireAdminLeadsValencia(request);
  if (!comoAdmin.error) return comoAdmin;

  const comoVendedor = await requireVendedorValencia(request);
  if (!comoVendedor.error) return comoVendedor;

  return comoAdmin;
}
