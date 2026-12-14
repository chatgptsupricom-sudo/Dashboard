import { createHash } from "crypto";
import { db } from "@/lib/db";
import { leerConIA } from "@/lib/administracion/binance";
import { MAX_CV_BYTES, esPdf, limpiarLectura, nombreDesdeArchivo, type LecturaCV } from "@/lib/seleccion/cvTipos";

/**
 * CV en PDF de los candidatos de Selección (dic-2026). RRHH sube los PDF que
 * baja del portal, la IA del panel (`leerConIA`: OpenAI si hay key, si no
 * Claude) lee nombre, contacto y un resumen, RRHH lo revisa y se crea el
 * candidato con su CV. Tabla `seleccion_cv` (se crea sola): el PDF en
 * LONGBLOB, lo que leyó la IA y el candidato (NULL mientras se revisa; los
 * que nunca se agregaron se borran a los 2 días). Un PDF ya leído (mismo
 * SHA-256) no se vuelve a mandar a la IA.
 */

let tablaLista: Promise<void> | null = null;
export function ensureTablaCV(): Promise<void> {
  if (!tablaLista) {
    tablaLista = db
      .execute(
        `CREATE TABLE IF NOT EXISTS seleccion_cv (
          id INT AUTO_INCREMENT PRIMARY KEY,
          candidato_id INT NULL,
          nombre_archivo VARCHAR(200) NOT NULL DEFAULT '',
          tamano INT NOT NULL DEFAULT 0,
          archivo_sha CHAR(64) NOT NULL,
          datos LONGBLOB NOT NULL,
          leido_json TEXT NULL,
          subido_por VARCHAR(190) NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          KEY idx_candidato (candidato_id),
          KEY idx_sha (archivo_sha)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
      )
      .then(() => undefined)
      .catch((e) => {
        tablaLista = null;
        throw e;
      });
  }
  return tablaLista;
}

const INSTRUCCIONES = `Eres asistente de Recursos Humanos de una empresa venezolana.
Te mandan el CV (hoja de vida) de una persona que se postuló a un empleo. Lee:
- nombre: nombre y apellido completos de la persona, tal como aparecen.
- telefono: su celular o teléfono principal, tal cual (ej. "0414-1234567", "+58 412 1234567").
- correo: su correo electrónico.
- cedula: su cédula de identidad si aparece (ej. "V-12.345.678"); si no, vacío.
- ciudad: dónde vive (ciudad y estado si aparecen).
- resumen: una o dos frases cortas con su experiencia y estudios más relevantes (ej. "6 años en ventas de tecnología; TSU en Administración").
- es_cv: false si el documento no es un CV o una hoja de vida.
No inventes: lo que no aparece va vacío.`;

const ESQUEMA = {
  type: "object",
  additionalProperties: false,
  required: ["es_cv", "nombre", "telefono", "correo", "cedula", "ciudad", "resumen"],
  properties: {
    es_cv: { type: "boolean" },
    nombre: { type: "string" },
    telefono: { type: "string" },
    correo: { type: "string" },
    cedula: { type: "string" },
    ciudad: { type: "string" },
    resumen: { type: "string" },
  },
} as const;

export class CVInvalido extends Error {}

/** Lee un CV, lo guarda sin candidato y devuelve su id y lo que se leyó. */
export async function subirCV(buf: Buffer, nombreArchivo: string, por: string): Promise<{ cv_id: number; lectura: LecturaCV }> {
  if (buf.length > MAX_CV_BYTES) throw new CVInvalido("El PDF pesa más de 10 MB.");
  if (!esPdf(buf)) throw new CVInvalido("El archivo no es un PDF.");
  await ensureTablaCV();
  // Los que se subieron y nunca se agregaron como candidatos.
  await db.execute("DELETE FROM seleccion_cv WHERE candidato_id IS NULL AND created_at < NOW() - INTERVAL 2 DAY");

  const sha = createHash("sha256").update(buf).digest("hex");
  const [prev] = await db.execute("SELECT leido_json FROM seleccion_cv WHERE archivo_sha = ? AND leido_json IS NOT NULL LIMIT 1", [sha]);
  let crudo: any = null;
  try {
    crudo = (prev as any[])[0]?.leido_json ? JSON.parse((prev as any[])[0].leido_json) : null;
  } catch {
    crudo = null;
  }
  if (!crudo) {
    crudo = await leerConIA(INSTRUCCIONES, ESQUEMA, [{ mime: "application/pdf", data: buf.toString("base64") }], "Lee este CV.", 800);
    if (!crudo) throw new CVInvalido("No se pudo leer el PDF.");
  }
  const lectura = limpiarLectura(crudo);
  if (!lectura.nombre) lectura.nombre = nombreDesdeArchivo(nombreArchivo);

  const [res] = await db.execute(
    "INSERT INTO seleccion_cv (nombre_archivo, tamano, archivo_sha, datos, leido_json, subido_por) VALUES (?,?,?,?,?,?)",
    [nombreArchivo.slice(0, 200), buf.length, sha, buf, JSON.stringify(crudo), por],
  );
  return { cv_id: (res as any).insertId, lectura };
}

/** Le pone el CV al candidato recién creado (solo si todavía no es de otro). */
export async function enlazarCV(cvId: number, candidatoId: number): Promise<void> {
  await ensureTablaCV();
  await db.execute("UPDATE seleccion_cv SET candidato_id = ? WHERE id = ? AND candidato_id IS NULL", [candidatoId, cvId]);
}

/** Id del CV más reciente de cada candidato. */
export async function cvsPorCandidato(): Promise<Map<number, number>> {
  await ensureTablaCV();
  const [filas] = await db.execute("SELECT candidato_id, MAX(id) AS id FROM seleccion_cv WHERE candidato_id IS NOT NULL GROUP BY candidato_id");
  return new Map((filas as any[]).map((f) => [Number(f.candidato_id), Number(f.id)]));
}

export async function cvDeCandidato(candidatoId: number): Promise<{ nombre: string; datos: Buffer } | null> {
  await ensureTablaCV();
  const [filas] = await db.execute(
    "SELECT nombre_archivo, datos FROM seleccion_cv WHERE candidato_id = ? ORDER BY id DESC LIMIT 1",
    [candidatoId],
  );
  const f = (filas as any[])[0];
  return f ? { nombre: f.nombre_archivo || "cv.pdf", datos: Buffer.from(f.datos) } : null;
}

export async function borrarCVsDe(candidatoId: number): Promise<void> {
  await ensureTablaCV();
  await db.execute("DELETE FROM seleccion_cv WHERE candidato_id = ?", [candidatoId]);
}
