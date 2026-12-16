// El cliente de un comprobante de Binance sale del nombre del archivo. Puro: lo usan
// binance.ts y binancePagadores.ts, y el chequeo scripts/check-binance.cjs.

// Nombres que pone el teléfono o la PC, no el de un cliente.
const NOMBRE_DE_ARCHIVO = /^(whatsapp image|img[-_ ]?\d|image\s*\d|screenshot|captura|photo|foto\s*\d|pxl_|\d{6,})/i;

/**
 * El cliente sin la carpeta delante ("11-2026/CLIENTE", "01.- 02-11-2026/…"), sin la
 * fecha detrás ("JOSE LINAREZ 30-10-2026", "KIMBERLY 14-12-26", "SERVICIOS AS 14-12-2026 -1")
 * y vacío si el archivo se llama como lo puso el teléfono ("WhatsApp Image 2026-11-06…").
 * Se aplica también al leer: lo ya guardado sale limpio sin tocar la base.
 */
export function limpiarCliente(cliente: string | null | undefined) {
  const limpio = String(cliente ?? "")
    .replace(/^.*[\\/]/, "")
    // "2 - JOSE LINARES", "5 SUPERTINTA": el número con que se ordenan varios del mismo cliente.
    .replace(/^\s*(?:\d{1,2}\s*-\s*|\d\s+)/, "")
    .replace(/(?:[\s_-]+\d{1,2}[-./]\d{1,2}[-./]\d{2,5}|[\s_-]+\d{8})(?:\s*-\s*\d{1,2})?$/, "")
    // "JOSE LINARES -2": la copia numerada (con espacio antes: "ABC-1" se deja).
    .replace(/\s+-\s*\d{1,2}$/, "")
    .trim();
  return NOMBRE_DE_ARCHIVO.test(limpio) ? "" : limpio;
}
