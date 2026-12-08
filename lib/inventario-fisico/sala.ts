/**
 * La «sala» del registro (pantalla de quien dirige): una silla por persona
 * que viene y, a medida que cada una escanea el QR y pone su nombre, entra
 * por la puerta y se sienta. Aquí solo se decide qué sillas hay, de qué grupo
 * es cada una y quién se sienta en cuál; el dibujo y la animación están en
 * components/inventario-fisico/SalaRegistro.tsx. Puro (lo prueba
 * scripts/check-inventario-fisico.cjs).
 *
 *   - Sillas = las personas que se esperan, o las que entraron si son más.
 *   - Antes de armar los grupos: si ya se sabe cuántos grupos habrá, las
 *     sillas salen de colores, repartidas parejo (cuántos se sientan en cada
 *     grupo), y cada uno que llega se sienta en el grupo que sigue, en ronda.
 *     Es solo para ver el cupo: el grupo de verdad sale al armarlos.
 *   - Con los grupos armados: las sillas de cada grupo (el almacenista
 *     primero) y cada persona en la de su grupo; los que llegaron después,
 *     sin grupo, y las sillas que sobran, sin color.
 */

export type PersonaSala = {
  id: number;
  nombre: string | null;
  activa: boolean;
  grupo_numero: number | null;
  nombre_at: string | null;
};

export type GrupoSala = {
  numero: number;
  almacenista: { id: number } | null;
  contadores: Array<{ id: number }>;
};

/** `grupo` null = silla sin color (sin grupo o de sobra). */
export type Silla = { grupo: number | null };

export type Sala = {
  sillas: Silla[];
  /** Persona → índice de su silla. */
  asiento: Record<number, number>;
  /** Grupos que se dibujan, con cuántas sillas tiene cada uno. */
  grupos: Array<{ numero: number; sillas: number }>;
  /** true = los colores son el cupo de los grupos por armar, no el grupo de cada uno. */
  previsto: boolean;
};

/** Repartir n sillas en g grupos, lo más parejo posible (los primeros, una más). */
export function sillasPorGrupo(n: number, g: number): number[] {
  if (g <= 0) return [];
  const base = Math.floor(n / g);
  return Array.from({ length: g }, (_, i) => base + (i < n % g ? 1 : 0));
}

const llegada = (a: PersonaSala, b: PersonaSala) => {
  const ta = a.nombre_at ? Date.parse(a.nombre_at) : Number.POSITIVE_INFINITY;
  const tb = b.nombre_at ? Date.parse(b.nombre_at) : Number.POSITIVE_INFINITY;
  return ta - tb || a.id - b.id;
};

export function armarSala(d: {
  personas: PersonaSala[];
  grupos: GrupoSala[];
  armados: boolean;
  esperadas: number | null;
  numGrupos: number | null;
}): Sala {
  // Solo se sienta quien ya puso su nombre y sigue en el inventario.
  const presentes = d.personas.filter((p) => p.activa && !!p.nombre).sort(llegada);
  const ids = new Set(presentes.map((p) => p.id));
  const esperadas = Math.max(0, Math.floor(Number(d.esperadas) || 0));
  const sillas: Silla[] = [];
  const asiento: Record<number, number> = {};

  if (d.armados) {
    const grupos: Sala["grupos"] = [];
    for (const g of [...d.grupos].sort((a, b) => a.numero - b.numero)) {
      const miembros = [g.almacenista?.id, ...g.contadores.map((c) => c.id)].filter(
        (id): id is number => id !== undefined && ids.has(id) && asiento[id] === undefined,
      );
      if (!miembros.length) continue;
      for (const id of miembros) {
        asiento[id] = sillas.length;
        sillas.push({ grupo: g.numero });
      }
      grupos.push({ numero: g.numero, sillas: miembros.length });
    }
    for (const p of presentes) {
      if (asiento[p.id] !== undefined) continue;
      asiento[p.id] = sillas.length;
      sillas.push({ grupo: null });
    }
    for (let i = presentes.length; i < esperadas; i++) sillas.push({ grupo: null });
    return { sillas, asiento, grupos, previsto: false };
  }

  const n = Math.max(esperadas, presentes.length);
  const g = d.numGrupos && d.numGrupos > 0 ? Math.min(Math.floor(d.numGrupos), n) : 0;
  if (!g) {
    for (let i = 0; i < n; i++) sillas.push({ grupo: null });
    presentes.forEach((p, i) => (asiento[p.id] = i));
    return { sillas, asiento, grupos: [], previsto: false };
  }

  const tamanos = sillasPorGrupo(n, g);
  const inicio: number[] = [];
  tamanos.forEach((t, i) => {
    inicio.push(sillas.length);
    for (let k = 0; k < t; k++) sillas.push({ grupo: i + 1 });
  });
  const ocupadas = tamanos.map(() => 0);
  presentes.forEach((p, i) => {
    // En ronda: el primero al grupo 1, el segundo al 2… Con las sillas
    // repartidas parejo nunca se llena uno antes de tiempo, pero por si acaso
    // se busca el siguiente con lugar.
    for (let k = 0; k < g; k++) {
      const grupo = (i + k) % g;
      if (ocupadas[grupo] < tamanos[grupo]) {
        asiento[p.id] = inicio[grupo] + ocupadas[grupo]++;
        return;
      }
    }
  });
  return { sillas, asiento, grupos: tamanos.map((t, i) => ({ numero: i + 1, sillas: t })), previsto: true };
}

/** Color de cada grupo (la sala del registro y el chat): el 1 rojo, el 2 azul, el 3 verde… */
const COLORES = ["#f87171", "#60a5fa", "#4ade80", "#facc15", "#c084fc", "#f472b6", "#22d3ee", "#fb923c", "#a3e635", "#2dd4bf", "#818cf8", "#fda4af"];
export const colorGrupo = (n: number) => (n >= 1 && n <= COLORES.length ? COLORES[n - 1] : `hsl(${(n * 47) % 360} 80% 66%)`);
