import { jwtVerify } from "jose";
import { esRolBI } from "@/lib/auth/inteligenciaNegocio";
import { esRolMarketingElectro } from "@/lib/auth/marketingElectro";
import { NextRequest } from "next/server";
import { jwtSecretBytes } from "@/lib/secretos";
import { esRolContenido } from "@/lib/auth/marketingContenido";

const JWT_SECRET = jwtSecretBytes();

export interface AuthUser {
  role: string;
  cids: number;
}

// Mismos roles que el middleware deja ver las páginas de Plan de Contenido
// (superadmin, adminleads, gerente de operaciones, diseñador, Inteligencia de
// Negocio).
export async function getAuthUser(request: NextRequest): Promise<AuthUser | null> {
  try {
    const token = request.cookies.get("token")?.value;
    if (!token) return null;
    const { payload } = await jwtVerify(token, JWT_SECRET);
    const role = ((payload.role as string) || "").toLowerCase().trim();
    const cids = Number(payload.cids);
    return { role, cids };
  } catch {
    return null;
  }
}

export function canViewCustomPlan(user: AuthUser | null): boolean {
  if (!user) return false;
  return (
    user.role === "superadmin" ||
    esRolContenido(user.role) ||
    user.role === "gerente de operaciones" ||
    user.role === "diseñador" ||
    esRolBI(user.role) ||
    esRolMarketingElectro(user.role)
  );
}

// Guardar lo que se marca o escribe dentro del plan (estado, checks): todos
// los que lo ven menos Inteligencia de Negocio y Marketing y Electrodomésticos,
// que solo leen.
export function canEditCustomPlan(user: AuthUser | null): boolean {
  return canViewCustomPlan(user) && !esRolBI(user?.role) && !esRolMarketingElectro(user?.role);
}

// Solo quien tiene el botón "Actualizar HTML" en la UI (superadmin o
// adminleads de Valencia) puede sobrescribir el contenido compartido.
export function canUploadCustomPlan(user: AuthUser | null): boolean {
  if (!user) return false;
  return user.role === "superadmin" || (esRolContenido(user.role) && user.cids === 9);
}
