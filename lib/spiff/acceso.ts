import { ROLES_BI } from "@/lib/auth/inteligenciaNegocio";
import { esRolAdministracion, sedeDelToken } from "@/lib/auth/sedeRol";

/**
 * Roles que ven el Spiff de cualquier sede (con `?company_id=`). Gerencia de
 * Ventas y Gerente de Operaciones NO: van clavados a su `cids` (dic-2026,
 * Gerencia de Caracas veía lo facturado y las facturas de Valencia).
 */
const ROLES_ELIGEN_SEDE = ["superadmin", ...ROLES_BI];

/** Roles que crean, editan y borran reglas (los gerentes, solo las de su sede). */
const ROLES_EDITAN_REGLAS = ["superadmin", "gerencia de ventas", "gerente de operaciones"];

/**
 * Roles que abren las facturas de cualquier vendedor de la sede (el soporte
 * del spiff); el resto solo las suyas. Administración las necesita para
 * pagarlo, de su sede.
 */
const ROLES_VEN_FACTURAS_DE_OTROS = [
  ...ROLES_ELIGEN_SEDE,
  "gerencia de ventas",
  "gerente de operaciones",
  "asistente de ventas",
];

const rolDe = (payload: any) => String(payload?.role || "").toLowerCase().trim();

export const eligeSedeSpiff = (payload: any) => ROLES_ELIGEN_SEDE.includes(rolDe(payload));

/**
 * Sede del Spiff: la de `?company_id=` si el rol puede elegirla; si no, la de
 * su `cids`. Quien elige sede y no pide ninguna arranca en Valencia; el resto
 * (Administración incluida) sin `cids` válido recibe `null` (la ruta responde
 * 403, no ve Valencia).
 */
export function sedeDelSpiff(payload: any, sp: URLSearchParams): number | null {
  if (eligeSedeSpiff(payload)) {
    const param = parseInt(sp.get("company_id") || "", 10);
    return Number.isFinite(param) ? param : sedeDelToken(payload) ?? 9;
  }
  return sedeDelToken(payload);
}

export const veFacturasDeOtros = (payload: any) =>
  ROLES_VEN_FACTURAS_DE_OTROS.includes(rolDe(payload)) || esRolAdministracion(payload?.role);

/** Si puede crear/editar reglas de esa sede: el SuperAdmin todas, los gerentes la suya. */
export function editaReglasDe(payload: any, companyId: number): boolean {
  const rol = rolDe(payload);
  if (!ROLES_EDITAN_REGLAS.includes(rol)) return false;
  if (rol === "superadmin") return true;
  return Number(payload?.cids) === companyId;
}

export const editaReglas = (payload: any) => ROLES_EDITAN_REGLAS.includes(rolDe(payload));
