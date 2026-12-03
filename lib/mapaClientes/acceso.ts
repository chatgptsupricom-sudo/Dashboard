/**
 * Mapa de clientes por cantidad (el del Diseñador, lib/mapaClientes): solo
 * cuántos clientes hay por estado y ciudad, sin nombres, RIF, montos ni
 * vendedores.
 *
 * - Diseñador: en /disenador/mapa-clientes, el país de su sede.
 * - AdminLeads (todas las sedes; dic-2026, para el contenido: dónde están los
 *   clientes): en la ruta común /mapa-clientes y **elige Venezuela o Panamá**.
 * - SuperAdmin: las dos rutas y elige país.
 *
 * Sin dependencias de servidor: lo importan el middleware, el sidebar y la API.
 */
const normalizar = (v: unknown) => String(v ?? "").toLowerCase().trim();

/** Roles que entran a la ruta común /mapa-clientes y eligen país. */
export const ROLES_MAPA_CLIENTES = ["adminleads"];

export function veMapaClientes(rol: unknown): boolean {
  const r = normalizar(rol);
  return r === "superadmin" || r === "diseñador" || ROLES_MAPA_CLIENTES.includes(r);
}

/** Quién elige Venezuela o Panamá (el Diseñador ve el país de su sede). */
export function eligePaisMapa(rol: unknown): boolean {
  const r = normalizar(rol);
  return r === "superadmin" || ROLES_MAPA_CLIENTES.includes(r);
}
