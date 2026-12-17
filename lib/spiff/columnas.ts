import { query } from "@/lib/db";

/**
 * Las reglas por categoría (dic-2026) guardan `categ_id`/`categ_name` en
 * `spiff_rules`, y `tipo` pasa a aceptar "categoria". Se agregan solas la
 * primera vez: en el phpMyAdmin de producción no se lee information_schema,
 * así que se mira con `SHOW COLUMNS`. Si falla se reintenta en la próxima.
 */
let lista: Promise<void> | null = null;

export function asegurarColumnasSpiff(): Promise<void> {
  if (!lista) {
    lista = (async () => {
      const cols = (await query("SHOW COLUMNS FROM spiff_rules")).rows as any[];
      const col = (n: string) => cols.find((c) => c.Field === n);
      const tipo = col("tipo");
      // Si `tipo` es un ENUM sin "categoria", se pasa a VARCHAR (los valores quedan igual).
      if (tipo && /^enum\(/i.test(tipo.Type) && !/'categoria'/i.test(tipo.Type)) {
        await query(`ALTER TABLE spiff_rules MODIFY tipo VARCHAR(20) ${tipo.Null === "YES" ? "NULL" : "NOT NULL"} DEFAULT 'marca'`);
      }
      const agregar = async (sql: string) => {
        try { await query(sql); } catch (e: any) { if (!String(e?.message || "").includes("Duplicate")) throw e; }
      };
      if (!col("categ_id")) await agregar("ALTER TABLE spiff_rules ADD COLUMN categ_id INT DEFAULT NULL");
      if (!col("categ_name")) await agregar("ALTER TABLE spiff_rules ADD COLUMN categ_name VARCHAR(255) DEFAULT NULL");
    })().catch((e) => {
      console.error("[spiff] no se pudieron agregar las columnas de categoría:", e?.message);
      lista = null;
      throw e;
    });
  }
  return lista;
}
