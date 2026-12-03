/**
 * Mapa de clientes por cantidad (el del Diseñador, lib/mapaClientes): además
 * del rol Diseñador y el SuperAdmin, lo ven estos usuarios por correo, sea
 * cual sea su rol. Solo cantidades de clientes por estado y ciudad: sin
 * nombres, RIF, montos ni vendedores.
 *
 * - community.manager@: dónde están los clientes, para el contenido (dic-2026).
 *
 * Sin dependencias de servidor: lo importan el middleware, el sidebar y la API.
 */
export const CORREOS_MAPA_CLIENTES = ["community.manager@supricom.com.ve"];

export function veMapaClientesPorCorreo(email: unknown): boolean {
  return CORREOS_MAPA_CLIENTES.includes(String(email ?? "").toLowerCase().trim());
}
