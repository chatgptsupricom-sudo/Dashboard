import { veTodasLasSedes } from "@/lib/auth/inteligenciaNegocio";
import { sedeElegida } from "@/lib/adminleads/sucursal";
import { ROL_MARKETING_CONTENIDO, esRolMarketingContenido } from "@/lib/auth/marketingContenido";
import type { SedeFlyers } from "@/lib/banco-imagenes/solicitudes";

/** Atienden las solicitudes los mismos que suben flyers al banco (superadmin siempre entra). */
export const ROLES_ADMIN_FLYERS = ["adminleads", ROL_MARKETING_CONTENIDO, "gerente de operaciones", "diseñador"];
export const ROLES_VENDEDOR_FLYERS = ["vendedor", "seller"];

/**
 * Sede de la bandeja: la del `cids` del token; el SuperAdmin ve todas. El banco
 * de flyers es uno solo para todas las sedes, así que quien lo administra sin
 * sede en el token (algún diseñador) ve todas las solicitudes en vez de ninguna.
 */
export function sedeDe(payload: any): SedeFlyers {
  if (veTodasLasSedes(payload?.role) || sedeElegida(payload) === "todas") return null;
  // Marketing y Contenido y Diseño (menos el de Panamá) atienden Venezuela: Valencia y Caracas.
  const rol = String(payload?.role ?? "").toLowerCase().trim();
  if (esRolMarketingContenido(rol)) return [9, 10];
  if (rol === "diseñador" && Number(payload?.cids) !== 7) return [9, 10];
  return sedeUnica(payload);
}

/** Sede donde nace una solicitud: la del `cids` del token (null = sin sede). */
export function sedeUnica(payload: any): number | null {
  const cids = Number(payload?.cids);
  return Number.isInteger(cids) && cids > 0 ? cids : null;
}

/** Id del vendedor en el panel (`sub` = users_config.id, el mismo que usa Material POP). */
export function vendedorDe(payload: any): number | null {
  const id = Number(payload?.sub);
  return Number.isInteger(id) && id > 0 ? id : null;
}

export const nombreDe = (payload: any): string => String(payload?.name || payload?.email || "Usuario");
