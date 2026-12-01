/**
 * Rol Marketing y Contenido (nov-2026).
 *
 * Es el AdminLeads sin Leads: la persona que lleva el contenido (Plan de
 * Contenido, Frecuencia CPM, Banco de Flyers, Material POP, Rotación de
 * productos, Catálogo y Packing List). Usa las mismas pantallas de
 * /adminleads y escribe donde escribe AdminLeads, pero no entra a nada de
 * Leads (ni páginas ni APIs: no está en `ROLES_LEADS`). Los demás AdminLeads
 * siguen igual.
 *
 * Sin dependencias de servidor: lo importan también el sidebar y las
 * pantallas.
 */
export const ROL_MARKETING_CONTENIDO = "marketing y contenido";

export function esRolMarketingContenido(rol: unknown): boolean {
  return String(rol ?? "").toLowerCase().trim() === ROL_MARKETING_CONTENIDO;
}

/** Páginas de /adminleads que puede abrir (el resto es de Leads). */
export const RUTAS_MARKETING_CONTENIDO = /\/adminleads\/(vista-custom|frecuencia-cpm|banco-imagenes|material-pop|dashboard|catalogo|competencia|kpi-contenido|clientes)(\/|$)/;

/** Adonde entra al iniciar sesión (y adonde vuelve si abre algo de Leads). */
export const INICIO_MARKETING_CONTENIDO = "/adminleads/vista-custom";

/**
 * AdminLeads o Marketing y Contenido: para las pantallas y guardas que no son
 * de Leads (contenido, flyers, POP, catálogo, rotación).
 */
export function esRolContenido(rol: unknown): boolean {
  const r = String(rol ?? "").toLowerCase().trim();
  return r === "adminleads" || r === ROL_MARKETING_CONTENIDO;
}
