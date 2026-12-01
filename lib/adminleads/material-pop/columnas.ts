import { query } from "@/lib/db";

let hayRecipiente = false;
let hayMinimo = false;

/**
 * `pop_products.min_stock` (stock mínimo; NULL = 4 semanas de consumo, piso 5,
 * lib/adminleads/material-pop/minimo.ts). Se agrega sola la primera vez.
 * Devuelve si la columna está; si el ALTER falla, el panel sigue con el
 * mínimo automático.
 */
export async function asegurarColumnaMinimo(): Promise<boolean> {
  if (hayMinimo) return true;
  try {
    const r = await query("SHOW COLUMNS FROM pop_products LIKE 'min_stock'");
    if (!(r.rows as any[]).length) {
      await query("ALTER TABLE pop_products ADD COLUMN min_stock DECIMAL(12,2) NULL");
    }
    hayMinimo = true;
  } catch (e: any) {
    console.error("Material POP: columna min_stock", e?.message);
  }
  return hayMinimo;
}

/**
 * Si ya se corrió sql/material_pop_007_movement_recipient.sql.
 *
 * Las migraciones se corren a mano después del despliegue: sin este chequeo,
 * todas las salidas fallarían con "Unknown column" en el rato entre una cosa y
 * la otra. Solo se recuerda el sí; el no se vuelve a preguntar, así el panel
 * se entera apenas se corre la migración sin reiniciar.
 */
export async function hayColumnaRecipiente(): Promise<boolean> {
  if (hayRecipiente) return true;
  try {
    const r = await query("SHOW COLUMNS FROM pop_movements LIKE 'recipient_name'");
    hayRecipiente = (r.rows as any[]).length > 0;
  } catch {
    hayRecipiente = false;
  }
  return hayRecipiente;
}
