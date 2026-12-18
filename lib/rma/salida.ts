/**
 * Qué pasa con el equipo cuando RMA termina (ticket #21 del panel, dic-2026):
 *
 *   reparado / no_procesado   el equipo vuelve al cliente: queda "por salir"
 *                             hasta el despacho de Seguridad (o de RMA en una
 *                             sede sin Seguridad) o la entrega que marca RMA.
 *   nota_credito              el cliente recibe la nota de crédito y el equipo
 *                             se queda en el almacén: no se despacha nunca, así
 *                             que no cuenta como pendiente de salir ni como
 *                             plazo vencido.
 *
 * Sin dependencias del servidor: lo usan las APIs y las pantallas.
 */

/** Terminado por RMA y tiene que salir (volver al cliente). */
export const ESTADOS_POR_SALIR = ["reparado", "no_procesado"] as const;

/** El mismo conjunto, para un `IN` de SQL. */
export const SQL_ESTADOS_POR_SALIR = "('reparado','no_procesado')";

/** Con nota de crédito el equipo se queda en el almacén. */
export const ESTADO_SE_QUEDA = "nota_credito";

export const salePorDespacho = (estado: string | null | undefined): boolean =>
  !!estado && (ESTADOS_POR_SALIR as readonly string[]).includes(estado);

export const seQuedaEnAlmacen = (estado: string | null | undefined): boolean => estado === ESTADO_SE_QUEDA;
