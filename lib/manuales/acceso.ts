import { requireSession } from "@/lib/auth/roles";
import { editaManuales } from "@/lib/manuales/permisos";
import { NextRequest, NextResponse } from "next/server";

/**
 * Guardia de lo que escribe en Manuales: Procesos y el SuperAdmin.
 * (requireRoles no sirve: Manuales no es un rol de la lista de secciones.)
 */
export async function requireProcesos(request: NextRequest): Promise<{ payload?: any; error?: NextResponse }> {
  const auth = await requireSession(request);
  if (auth.error) return auth;
  if (!editaManuales(auth.payload?.role))
    return { error: NextResponse.json({ error: "Permisos insuficientes" }, { status: 403 }) };
  return auth;
}

/**
 * Guardia de lectura: cualquier sesión. Quien no es Procesos solo ve lo
 * publicado para su rol (`puedeLeerManual`); eso lo filtra cada ruta.
 */
export async function requireLector(
  request: NextRequest,
): Promise<{ payload?: any; editor?: boolean; error?: NextResponse }> {
  const auth = await requireSession(request);
  if (auth.error) return auth;
  return { payload: auth.payload, editor: editaManuales(auth.payload?.role) };
}
