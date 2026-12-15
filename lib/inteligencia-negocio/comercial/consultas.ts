import PLANTILLAS from "./consultas.json";

/**
 * Consultas a Odoo que puede pedir el tablero de Inteligencia Comercial.
 *
 * El tablero es un HTML que se sube desde el panel y arma su SQL en el
 * navegador. El servidor no ejecuta lo que llegue: solo estas consultas
 * (consultas.json, los 16 SELECT del tablero), donde lo único que cambia son
 * las fechas y, en «cambios_pares», ids y días. Huecos: `{f}` = una fecha,
 * `{fs}` = lista de fechas entre comillas, `{vs}` = filas (id, fecha, días, id).
 *
 * Si el tablero cambia o suma una consulta, se agrega aquí: sin eso responde
 * «consulta no autorizada».
 */

const FECHA = "\\d{4}-\\d{2}-\\d{2}";
const FILA = `\\(\\d{1,10},'${FECHA}'::date,\\d{1,4},\\d{1,10}\\)`;
const HUECOS: Record<string, string> = {
  "{f}": FECHA,
  "{fs}": `'${FECHA}'(?:,'${FECHA}'){0,59}`,
  "{vs}": `${FILA}(?:,${FILA}){0,1999}`,
};

const escapar = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const espacios = (t: string) => t.replace(/\s+/g, " ").trim();

const PERMITIDAS = Object.entries(PLANTILLAS as Record<string, string>).map(([nombre, sql]) => ({
  nombre,
  re: new RegExp(
    "^" +
      espacios(sql)
        .split(/(\{fs?\}|\{vs\})/)
        .map((p) => HUECOS[p] || escapar(p))
        .join("") +
      "$",
  ),
}));

export const MAX_CONSULTA = 120_000;

/** La consulta que se puede ejecutar (con su nombre), o null si no es una de las del tablero. */
export function consultaPermitida(sql: unknown): { nombre: string; sql: string } | null {
  if (typeof sql !== "string" || sql.length > MAX_CONSULTA) return null;
  const limpia = espacios(sql);
  const p = PERMITIDAS.find((x) => x.re.test(limpia));
  return p ? { nombre: p.nombre, sql: limpia } : null;
}
