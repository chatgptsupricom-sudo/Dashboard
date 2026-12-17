import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/roles";
import { respuestaSedeNoPermitida, sedeDelToken } from "@/lib/auth/sedeRol";
import { query } from "@/lib/db";
import { callOdooRPC } from "@/lib/odoo";
import { sinRetirados } from "@/lib/vendedores/retirados";

/**
 * Acceso a la planificación de visitas:
 *  - Vendedor ("seller"/"vendedor"): solo su propio plan, puede editarlo.
 *  - Gerencia de Ventas, Gerente de operaciones y superadmin: cualquier
 *    asesor de su sede; además marcan las visitas como realizadas.
 */
export type RolPlan = "vendedor" | "gerencia" | "lectura";

export interface AccesoPlan {
  payload: any;
  rol: RolPlan;
  companyId: number;
  uid: number;
  usuario: string;
  error?: undefined;
}

export async function accesoPlanificacion(request: NextRequest): Promise<AccesoPlan | { error: NextResponse }> {
  const sesion = await requireSession(request);
  if (sesion.error) return { error: sesion.error };
  const payload = sesion.payload;
  const role = String(payload.role || "").toLowerCase().trim();
  const rol: RolPlan | null =
    role === "seller" || role === "vendedor" ? "vendedor"
    : role === "gerencia de ventas" || role === "gerente de operaciones" || role === "superadmin" ? "gerencia"
    : null;
  if (!rol) return { error: NextResponse.json({ error: "Permisos insuficientes" }, { status: 403 }) };

  // Solo el superadmin elige sede (y sin `cids` arranca en Valencia). El resto
  // sin `cids` válido no ve nada: antes caía en Valencia.
  const param = parseInt(request.nextUrl.searchParams.get("company_id") || "", 10);
  const propia = sedeDelToken(payload);
  const companyId = role === "superadmin" ? (Number.isFinite(param) ? param : propia ?? 9) : propia;
  if (companyId === null) return { error: respuestaSedeNoPermitida() };
  return {
    payload, rol, companyId,
    uid: Number(payload.uid),
    usuario: String(payload.email || payload.name || payload.uid || ""),
  };
}

/** Asesores activos de la sede (con usuario de Odoo). */
export async function asesoresDeSede(companyId: number): Promise<{ userId: number; nombre: string }[]> {
  // Todo vendedor con usuario activo en el panel, reciba leads o no: `sellers.activo`
  // es «recibe leads» (Monitoreo Leads) y dejaba fuera a casi todos los de Valencia.
  const r = await query(
    `SELECT uc.id AS user_id, COALESCE(MAX(NULLIF(TRIM(s.name), '')), MAX(uc.name)) AS name
       FROM users_config uc
       JOIN roles r ON r.id = uc.role_id
       LEFT JOIN sellers s ON s.user_id = uc.id
      WHERE LOWER(TRIM(r.name)) IN ('seller', 'vendedor') AND uc.cids = ?
      GROUP BY uc.id
      ORDER BY name`,
    [companyId],
  );
  const filas = sinRetirados(r.rows as any[]);
  if (filas.length === 0) return [];
  // Sin el usuario activo en Odoo no puede entrar al panel: no se le exige plan.
  const activos = await callOdooRPC<{ id: number }[]>("res.users", "search_read", [
    [["id", "in", filas.map((s) => Number(s.user_id))], ["active", "=", true]],
    ["id"],
  ]);
  const ok = activos ? new Set(activos.map((u) => u.id)) : null;
  return filas
    .filter((s) => !ok || ok.has(Number(s.user_id)))
    .map((s) => ({ userId: Number(s.user_id), nombre: String(s.name || "").trim() }));
}
