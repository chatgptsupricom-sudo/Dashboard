import { esRolBI } from "@/lib/auth/inteligenciaNegocio";

/** Sede que ven Inteligencia de Negocio y el Diseñador: Valencia. */
export const SEDE_CATALOGO_VALENCIA = 9;

/**
 * Sede del Catálogo de los vendedores (`/api/vendedores/catalogo` y su
 * export): la del `cids` del token. BI no tiene `cids` y el Diseñador
 * trabaja el catálogo de Valencia, así que esos dos ven la sede 9.
 */
export function sedeDelCatalogo(
  payload: { role?: unknown; cids?: unknown } | null,
): number | null {
  if (!payload) return null;
  const rol = String(payload.role ?? "").toLowerCase().trim();
  if (esRolBI(rol) || rol === "diseñador") return SEDE_CATALOGO_VALENCIA;
  const cids = parseInt(String(payload.cids ?? ""));
  return Number.isInteger(cids) && cids > 0 ? cids : null;
}

/**
 * Los que en el Catálogo de AdminLeads (app/api/adminleads/catalogo: Leads,
 * Marketing y Contenido, BI y el SuperAdmin) eligen Valencia o Caracas: piden
 * el Catálogo PDF de la sede que ven en pantalla.
 */
const ELIGEN_SEDE = ["superadmin", "adminleads", "gerente de operaciones", "marketing y contenido"];

/** Sede del Catálogo PDF: la pedida (9 o 10) si el rol elige sede, si no la de siempre. */
export function sedePedidaCatalogo(
  payload: { role?: unknown; cids?: unknown } | null,
  pedida: string | null,
): number | null {
  if (!payload) return null;
  const n = Number(pedida);
  const rol = String(payload.role ?? "").toLowerCase().trim();
  if ((n === 9 || n === 10) && (ELIGEN_SEDE.includes(rol) || esRolBI(rol))) return n;
  return sedeDelCatalogo(payload);
}
