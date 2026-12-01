/**
 * Alta rápida de "Mi día": interpreta una línea como
 * `Llamar a Canon mañana @Pedro #ventas !alta`. Puro (sin servidor); la
 * pantalla muestra cada pieza como chip antes de crear.
 *
 * - `@Nombre`: responsable = la persona visible cuyo nombre empieza así (sin
 *   mayúsculas ni acentos; `_` o `.` valen como espacio). Si no hay o hay
 *   varias, queda en el título y sale un aviso.
 * - `#etiqueta`, `!alta` / `!urgente` (= alta) / `!media` / `!baja`.
 * - Fecha: `hoy`, `mañana`, un día de la semana (el próximo; el de hoy = la
 *   semana que viene) o `dd/mm` (este año, o el que viene si ya pasó).
 */
import { type Prioridad, LARGO_ETIQUETA, LIMITE_ETIQUETAS, diaSemana, sumarDias } from "./tipos";

export interface ResultadoAlta {
  titulo: string;
  responsableId: number | null;
  etiquetas: string[];
  prioridad: Prioridad | null;
  vence: string | null;
  avisos: string[];
}

const DIAS = ["domingo", "lunes", "martes", "miercoles", "jueves", "viernes", "sabado"];
const PRIORIDAD: Record<string, Prioridad> = { alta: "alta", urgente: "alta", media: "media", baja: "baja" };

const sinAcentos = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();

function fechaDe(palabra: string, hoy: string): string | null {
  const p = sinAcentos(palabra);
  if (p === "hoy") return hoy;
  if (p === "manana") return sumarDias(hoy, 1);
  const dia = DIAS.indexOf(p);
  if (dia >= 0) return sumarDias(hoy, (dia - diaSemana(hoy) + 7) % 7 || 7);
  const m = /^(\d{1,2})\/(\d{1,2})$/.exec(p);
  if (!m) return null;
  const d = Number(m[1]);
  const mes = Number(m[2]);
  const armar = (anio: number) => {
    const f = `${anio}-${String(mes).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    const real = new Date(`${f}T12:00:00Z`);
    return !Number.isNaN(real.getTime()) && real.toISOString().slice(0, 10) === f ? f : null;
  };
  const anio = Number(hoy.slice(0, 4));
  const f = armar(anio);
  if (!f) return armar(anio + 1); // 29/02 de un año que no es bisiesto
  return f < hoy ? armar(anio + 1) : f;
}

export function interpretarAlta(
  linea: string,
  hoy: string,
  personas: { id: number; name: string }[],
): ResultadoAlta {
  const r: ResultadoAlta = { titulo: "", responsableId: null, etiquetas: [], prioridad: null, vence: null, avisos: [] };
  const quedan: string[] = [];
  for (const token of linea.split(/\s+/).filter(Boolean)) {
    const limpio = token.replace(/[.,;:]+$/, "");
    const cuerpo = limpio.slice(1);
    if (limpio.startsWith("@") && cuerpo) {
      const buscado = sinAcentos(cuerpo.replace(/[_.]/g, " "));
      const candidatos = personas.filter((p) => sinAcentos(p.name).startsWith(buscado));
      if (candidatos.length === 1 && r.responsableId === null) {
        r.responsableId = candidatos[0].id;
        continue;
      }
      r.avisos.push(
        r.responsableId !== null && candidatos.length === 1
          ? `Solo va un responsable: "${limpio}" quedó en el texto`
          : candidatos.length
            ? `"${limpio}" puede ser: ${candidatos.slice(0, 4).map((p) => p.name).join(", ")}`
            : `No encontré a "${limpio}"`,
      );
      quedan.push(token);
      continue;
    }
    if (limpio.startsWith("#") && cuerpo) {
      const e = cuerpo.toLowerCase().replace(/^#+/, "").slice(0, LARGO_ETIQUETA);
      if (e && !r.etiquetas.includes(e) && r.etiquetas.length < LIMITE_ETIQUETAS) r.etiquetas.push(e);
      continue;
    }
    if (limpio.startsWith("!") && PRIORIDAD[sinAcentos(cuerpo)]) {
      r.prioridad = PRIORIDAD[sinAcentos(cuerpo)];
      continue;
    }
    if (r.vence === null) {
      const f = fechaDe(limpio, hoy);
      if (f) {
        r.vence = f;
        continue;
      }
    }
    quedan.push(token);
  }
  r.titulo = quedan.join(" ").trim();
  return r;
}
