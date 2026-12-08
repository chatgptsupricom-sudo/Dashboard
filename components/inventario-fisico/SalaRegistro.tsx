"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { EstadoRegistro } from "@/lib/inventario-fisico/registro";
import { armarSala, type Silla } from "@/lib/inventario-fisico/sala";

/**
 * La sala del registro, estilo cómic: a la izquierda la puerta y a la
 * derecha una silla por persona que viene. Cada uno que escanea el QR y pone
 * su nombre entra por la puerta, saluda y camina hasta su silla. Las sillas
 * son del color de su grupo (antes de armarlos, el cupo de cada grupo); al
 * armar los grupos cada uno se levanta y se cambia a la silla de su grupo, y
 * a quien sacan se va por la puerta. El almacenista lleva casco.
 *
 * Quién se sienta dónde lo decide `armarSala` (lib/inventario-fisico/sala.ts);
 * aquí solo se dibuja y se anima. Al abrir la pantalla todos aparecen ya
 * sentados: solo caminan los que llegan o cambian de silla mientras se mira.
 * Con «reducir movimiento» del sistema no hay animación.
 */

const ANCHO = 1000;
const X_SILLAS = 180;
const ANCHO_SILLAS = ANCHO - X_SILLAS - 24;
/** Unidades del dibujo por segundo. */
const VELOCIDAD = 260;
/** Alto máximo que ocupan las filas de sillas antes de achicarlas más. */
const ALTO_FILAS = 400;
/** Alto de una fila (con k = 1): cartel del grupo, persona sentada y su nombre en la grada. */
const ALTO_FILA = 140;
const TRAZO = "#111827";
const FUENTE = "'Comic Neue','Comic Sans MS','Chalkboard SE','Marker Felt',cursive";

const COLORES = ["#f87171", "#60a5fa", "#4ade80", "#facc15", "#c084fc", "#f472b6", "#22d3ee", "#fb923c", "#a3e635", "#2dd4bf", "#818cf8", "#fda4af"];
export const colorGrupo = (n: number) => (n >= 1 && n <= COLORES.length ? COLORES[n - 1] : `hsl(${(n * 47) % 360} 80% 66%)`);

type Lugar = { x: number; piso: number; k: number; grupo: number | null; fila: number; etiqueta: boolean };
type Pose = "parado" | "camina" | "sentado";
/** Una figura del dibujo. `silla`: índice de su silla; -1 se va; -2 recién entra. */
type Figura = { id: number; x: number; y: number; k: number; pose: Pose; dur: number; v: number; silla: number };
type Destino = { x: number; y: number; k: number; silla: number };

/** Sillas en filas (la primera abajo, junto a la puerta), lo más grandes que quepan. */
function ubicar(sillas: Silla[]) {
  const flujo = (ancho: number) => {
    let x = 0;
    let fila = 0;
    const pos: Array<{ cx: number; fila: number; etiqueta: boolean }> = [];
    sillas.forEach((s, i) => {
      const nuevoGrupo = i > 0 && s.grupo !== sillas[i - 1].grupo;
      if (nuevoGrupo && x > 0) x += ancho * 0.35;
      let saltoFila = false;
      if (x > 0 && x + ancho > ANCHO_SILLAS + 0.01) {
        fila++;
        x = 0;
        saltoFila = true;
      }
      pos.push({ cx: x + ancho / 2, fila, etiqueta: s.grupo !== null && (i === 0 || nuevoGrupo || saltoFila) });
      x += ancho;
    });
    return { pos, filas: fila + 1 };
  };
  // Lo más grande que quepa, pero sin partir en filas si con sillas de buen
  // tamaño (≥ 56) caben en menos.
  const candidatos: Array<{ a: number; r: ReturnType<typeof flujo>; alto: number }> = [];
  for (let a = 96; a >= 30; a -= 2) {
    const r = flujo(a);
    candidatos.push({ a, r, alto: r.filas * ALTO_FILA * Math.min(1.25, a / 72) });
  }
  const validos = candidatos.filter((c) => c.alto <= ALTO_FILAS);
  const grandes = validos.filter((c) => c.a >= 56);
  const minFilas = grandes.length ? Math.min(...grandes.map((c) => c.r.filas)) : 0;
  const elegido = grandes.find((c) => c.r.filas === minFilas) ?? validos[0] ?? candidatos[candidatos.length - 1];
  const r = elegido.r;
  const k = Math.min(1.25, elegido.a / 72);
  const altoFila = ALTO_FILA * k;
  const kPuerta = Math.min(1.15, Math.max(0.75, k));
  const altoPuerta = 128 * kPuerta;
  const alto = Math.max(altoPuerta + 100, r.filas * altoFila + 100);
  const pisoFrente = alto - 28;
  const lugares: Lugar[] = r.pos.map((p, i) => ({
    x: X_SILLAS + p.cx,
    piso: pisoFrente - p.fila * altoFila,
    k,
    grupo: sillas[i].grupo,
    fila: p.fila,
    etiqueta: p.etiqueta,
  }));
  return { lugares, alto, pisoFrente, filas: r.filas, k, kPuerta, altoPuerta };
}

const primerNombre = (n: string, max: number) => {
  const p = n.trim().split(/\s+/)[0] || n;
  return p.length > max ? `${p.slice(0, Math.max(1, max - 1))}…` : p;
};

export function SalaRegistro({
  registro,
  registradas,
  sinNombre,
}: {
  registro: EstadoRegistro;
  registradas: number;
  sinNombre: number;
}) {
  const idPatron = `invf-puntos-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const sala = useMemo(
    () =>
      armarSala({
        personas: registro.personas,
        grupos: registro.grupos,
        armados: registro.armados,
        esperadas: registro.esperadas,
        numGrupos: registro.num_grupos,
      }),
    [registro.personas, registro.grupos, registro.armados, registro.esperadas, registro.num_grupos],
  );
  const esc = useMemo(() => ubicar(sala.sillas), [sala.sillas]);
  const puerta = { x: 26, ancho: 88 * esc.kPuerta, alto: esc.altoPuerta };
  const enPuerta = { x: puerta.x + puerta.ancho / 2, y: esc.pisoFrente, k: Math.min(1.2, Math.max(0.6, esc.k)) };

  const personas = useMemo(() => new Map(registro.personas.map((p) => [p.id, p])), [registro.personas]);
  const personasRef = useRef(personas);
  personasRef.current = personas;
  const destinos = useMemo(() => {
    const d: Record<number, Destino> = {};
    for (const [id, silla] of Object.entries(sala.asiento)) {
      const l = esc.lugares[silla];
      if (l) d[Number(id)] = { x: l.x, y: l.piso, k: l.k, silla };
    }
    return d;
  }, [sala.asiento, esc.lugares]);
  const claveDestinos = useMemo(
    () =>
      Object.entries(destinos)
        .map(([id, d]) => `${id}:${d.silla}:${Math.round(d.x)}:${Math.round(d.y)}:${d.k.toFixed(3)}`)
        .join("|"),
    [destinos],
  );

  // ─── Animación: un modelo mutable y un «pintar» para redibujar ──────────
  const mundo = useRef<Record<number, Figura>>({});
  const [, setTick] = useState(0);
  const pintar = () => setTick((t) => t + 1);
  const destinosRef = useRef(destinos);
  destinosRef.current = destinos;
  const enPuertaRef = useRef(enPuerta);
  enPuertaRef.current = enPuerta;
  const iniciado = useRef(false);
  const cola = useRef<number[]>([]);
  const procesando = useRef(false);
  const turnos = useRef<Record<number, number>>({});
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const [puertaAbierta, setPuertaAbierta] = useState(false);
  const cierrePuerta = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [globo, setGlobo] = useState<{ id: number; texto: string } | null>(null);
  const [reducido, setReducido] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (!mq) return;
    setReducido(mq.matches);
    const cambio = () => setReducido(mq.matches);
    mq.addEventListener?.("change", cambio);
    return () => mq.removeEventListener?.("change", cambio);
  }, []);

  useEffect(() => {
    const t = timers.current;
    return () => {
      t.forEach(clearTimeout);
      t.clear();
      if (cierrePuerta.current) clearTimeout(cierrePuerta.current);
    };
  }, []);

  const luego = (fn: () => void, ms: number) => {
    const t = setTimeout(() => {
      timers.current.delete(t);
      fn();
    }, ms);
    timers.current.add(t);
  };

  const abrirPuerta = (ms: number) => {
    setPuertaAbierta(true);
    if (cierrePuerta.current) clearTimeout(cierrePuerta.current);
    cierrePuerta.current = setTimeout(() => setPuertaAbierta(false), ms);
  };

  /** Camina hasta su silla (o hasta la puerta para irse). */
  const caminar = (id: number, a: Destino | "puerta") => {
    const f = mundo.current[id];
    if (!f) return;
    const p = enPuertaRef.current;
    const d = a === "puerta" ? { x: p.x, y: p.y, k: p.k, silla: -1 } : a;
    const dist = Math.hypot(d.x - f.x, d.y - f.y);
    const dur = dist < 1 ? 0 : Math.max(450, (dist / VELOCIDAD) * 1000);
    const v = f.v + 1;
    mundo.current[id] = { ...f, x: d.x, y: d.y, k: d.k, pose: dur ? "camina" : f.pose, dur, v, silla: d.silla };
    if (a === "puerta") abrirPuerta(dur + 900);
    pintar();
    luego(() => {
      const g = mundo.current[id];
      if (!g || g.v !== v) return;
      if (a === "puerta") delete mundo.current[id];
      else mundo.current[id] = { ...g, pose: "sentado", dur: 0 };
      pintar();
    }, dur + 40);
  };

  /** De a uno: se abre la puerta, aparece, saluda y camina a su silla. */
  const procesarCola = () => {
    if (procesando.current) return;
    procesando.current = true;
    const siguiente = () => {
      const id = cola.current.shift();
      if (id === undefined) {
        procesando.current = false;
        return;
      }
      if (!destinosRef.current[id] || mundo.current[id]) return siguiente();
      abrirPuerta(1500);
      luego(() => {
        if (mundo.current[id] || !destinosRef.current[id]) return;
        const p = enPuertaRef.current;
        mundo.current[id] = { id, x: p.x, y: p.y, k: p.k, pose: "parado", dur: 0, v: 0, silla: -2 };
        const nombre = personasRef.current.get(id)?.nombre ?? "";
        setGlobo({ id, texto: `¡Hola, soy ${primerNombre(nombre, 14)}!` });
        luego(() => setGlobo((g) => (g?.id === id ? null : g)), 2200);
        pintar();
        luego(() => caminar(id, destinosRef.current[id] ?? "puerta"), 650);
      }, 260);
      luego(siguiente, 950);
    };
    siguiente();
  };

  useEffect(() => {
    const m = mundo.current;
    // Al abrir la pantalla (o sin animación): todos ya sentados.
    if (!iniciado.current || reducido) {
      const nuevo: Record<number, Figura> = {};
      for (const [ids, d] of Object.entries(destinos)) {
        const id = Number(ids);
        nuevo[id] = { id, x: d.x, y: d.y, k: d.k, pose: "sentado", dur: 0, v: (m[id]?.v ?? 0) + 1, silla: d.silla };
      }
      mundo.current = nuevo;
      iniciado.current = true;
      pintar();
      return;
    }
    for (const [ids, d] of Object.entries(destinos)) {
      const id = Number(ids);
      const f = m[id];
      if (!f) {
        if (!cola.current.includes(id)) cola.current.push(id);
        continue;
      }
      if (f.silla === d.silla && Math.abs(f.x - d.x) < 0.5 && Math.abs(f.y - d.y) < 0.5 && Math.abs(f.k - d.k) < 0.001) continue;
      if (f.silla === -2) continue; // recién entra: camina a lo último cuando le toque
      // Se levantan casi a la vez, no en fila india.
      const turno = (turnos.current[id] = (turnos.current[id] ?? 0) + 1);
      luego(() => {
        if (turnos.current[id] === turno) caminar(id, destinosRef.current[id] ?? "puerta");
      }, Math.random() * 400);
    }
    for (const ids of Object.keys(m)) {
      const id = Number(ids);
      if (!destinos[id] && m[id].silla !== -1 && m[id].silla !== -2) {
        const turno = (turnos.current[id] = (turnos.current[id] ?? 0) + 1);
        luego(() => {
          if (turnos.current[id] === turno && !destinosRef.current[id]) caminar(id, "puerta");
        }, 150);
      }
    }
    procesarCola();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [claveDestinos, reducido]);

  // Orden fijo (por id): si el orden cambiara al caminar, React movería el
  // nodo en el DOM y el navegador cortaría la transición (salta sin caminar).
  const figuras = Object.values(mundo.current).sort((a, b) => a.id - b.id);
  // «¡Están todos!» cuando ya se sentaron (no apenas el último pone su nombre).
  const completos =
    !!registro.esperadas &&
    registradas >= registro.esperadas &&
    figuras.length >= registradas &&
    figuras.every((f) => f.pose === "sentado");
  const kTexto = Math.max(esc.k, 0.6);
  const kCartel = Math.max(esc.k, 0.45);

  return (
    <div className="rounded-xl border-[3px] border-slate-900 overflow-hidden bg-amber-50 shadow-[4px_4px_0_0_rgba(15,23,42,1)]">
      <svg
        viewBox={`0 0 ${ANCHO} ${esc.alto}`}
        className="invf-escena block w-full h-auto select-none"
        role="img"
        aria-label={`${registradas} personas sentadas${registro.esperadas ? ` de ${registro.esperadas}` : ""}`}
        style={{ fontFamily: FUENTE }}
      >
        <style>{CSS}</style>
        <defs>
          <pattern id={idPatron} width="14" height="14" patternUnits="userSpaceOnUse">
            <circle cx="3" cy="3" r="1.6" fill="#fcd34d" opacity="0.55" />
            <circle cx="10" cy="10" r="1.6" fill="#fcd34d" opacity="0.55" />
          </pattern>
        </defs>

        {/* Pared con puntos de cómic y el piso */}
        <rect x="0" y="0" width={ANCHO} height={esc.alto} fill="#fffbeb" />
        <rect x="0" y="0" width={ANCHO} height={esc.alto} fill={`url(#${idPatron})`} />
        <rect x="0" y={esc.pisoFrente} width={ANCHO} height={esc.alto - esc.pisoFrente} fill="#e7e5e4" />
        <line x1="0" y1={esc.pisoFrente} x2={ANCHO} y2={esc.pisoFrente} stroke={TRAZO} strokeWidth="4" />

        {/* Gradas para las filas de atrás */}
        {Array.from({ length: esc.filas - 1 }, (_, i) => {
          const y = esc.pisoFrente - (i + 1) * ALTO_FILA * esc.k;
          return (
            <rect key={i} x={X_SILLAS - 14} y={y} width={ANCHO - X_SILLAS - 2} height={24 * esc.k} rx="3" fill="#e7e5e4" stroke={TRAZO} strokeWidth="3" />
          );
        })}

        {/* La puerta */}
        <g>
          <text
            x={puerta.x + puerta.ancho / 2}
            y={esc.pisoFrente - puerta.alto - 14}
            textAnchor="middle"
            fontSize={15 * esc.kPuerta}
            fontWeight="800"
            fill={TRAZO}
          >
            ENTRADA
          </text>
          <rect x={puerta.x - 6} y={esc.pisoFrente - puerta.alto - 6} width={puerta.ancho + 12} height={puerta.alto + 6} fill="#7c2d12" stroke={TRAZO} strokeWidth="4" rx="3" />
          <rect x={puerta.x} y={esc.pisoFrente - puerta.alto} width={puerta.ancho} height={puerta.alto} fill="#1f2937" />
          <g className={`invf-puerta ${puertaAbierta ? "invf-puerta-abierta" : ""}`}>
            <rect x={puerta.x} y={esc.pisoFrente - puerta.alto} width={puerta.ancho} height={puerta.alto} fill="#f59e0b" stroke={TRAZO} strokeWidth="4" />
            <rect
              x={puerta.x + 12 * esc.kPuerta}
              y={esc.pisoFrente - puerta.alto + 12 * esc.kPuerta}
              width={puerta.ancho - 24 * esc.kPuerta}
              height={puerta.alto * 0.36}
              rx="3"
              fill="#fbbf24"
              stroke={TRAZO}
              strokeWidth="3"
            />
            <rect
              x={puerta.x + 12 * esc.kPuerta}
              y={esc.pisoFrente - puerta.alto * 0.5}
              width={puerta.ancho - 24 * esc.kPuerta}
              height={puerta.alto * 0.36}
              rx="3"
              fill="#fbbf24"
              stroke={TRAZO}
              strokeWidth="3"
            />
            <circle cx={puerta.x + puerta.ancho - 12 * esc.kPuerta} cy={esc.pisoFrente - puerta.alto * 0.48} r={5 * esc.kPuerta} fill="#fde68a" stroke={TRAZO} strokeWidth="3" />
          </g>
        </g>

        {/* Sillas */}
        {esc.lugares.map((l, i) => {
          const color = l.grupo === null ? "#ffffff" : colorGrupo(l.grupo);
          const giro = ((i * 37) % 5) - 2;
          return (
            <g key={i} transform={`translate(${l.x} ${l.piso}) scale(${l.k}) rotate(${giro} 0 -20)`}>
              <line x1="-13" y1="-20" x2="-16" y2="0" stroke={TRAZO} strokeWidth="4.5" strokeLinecap="round" />
              <line x1="13" y1="-20" x2="16" y2="0" stroke={TRAZO} strokeWidth="4.5" strokeLinecap="round" />
              <rect x="-16" y="-58" width="32" height="34" rx="6" fill={color} stroke={TRAZO} strokeWidth="4" />
              <line x1="-9" y1="-51" x2="-9" y2="-33" stroke="#fff" strokeOpacity="0.75" strokeWidth="3" strokeLinecap="round" />
              <rect x="-19" y="-27" width="38" height="9" rx="3.5" fill={color} stroke={TRAZO} strokeWidth="4" />
            </g>
          );
        })}

        {/* Cartel de cada grupo */}
        {esc.lugares.map((l, i) =>
          l.etiqueta && l.grupo !== null ? (
            <g key={`g${i}`} transform={`translate(${l.x - 19 * l.k} ${l.piso - 100 * l.k})`}>
              <rect x="0" y={-17 * kCartel} width={74 * kCartel} height={22 * kCartel} rx={11 * kCartel} fill={colorGrupo(l.grupo)} stroke={TRAZO} strokeWidth="3" />
              <text x={37 * kCartel} y={0} textAnchor="middle" fontSize={13 * kCartel} fontWeight="800" fill={TRAZO}>
                Grupo {l.grupo}
              </text>
            </g>
          ) : null,
        )}

        {/* Personas */}
        {figuras.map((f) => {
          const p = personas.get(f.id);
          const nombre = p?.nombre ?? "";
          return (
            <g
              key={f.id}
              style={{
                transform: `translate(${f.x}px, ${f.y}px) scale(${f.k})`,
                transition: f.dur && !reducido ? `transform ${f.dur}ms linear` : "none",
              }}
            >
              <title>{nombre}</title>
              <Persona pose={f.pose} almacenista={p?.rol === "almacenista"} desfase={(f.id * 0.37) % 2.6} />
              {f.pose === "sentado" && nombre && (
                <text y="17" textAnchor="middle" fontSize="13" fontWeight="800" fill={TRAZO} stroke="#fffbeb" strokeWidth="3" paintOrder="stroke">
                  {primerNombre(nombre, 10)}
                </text>
              )}
            </g>
          );
        })}

        {/* Alguien escaneó y todavía no pone su nombre: se asoma por la puerta */}
        {sinNombre > 0 && !puertaAbierta && (
          <g transform={`translate(${puerta.x + puerta.ancho + 4}, ${esc.pisoFrente - puerta.alto * 0.62})`}>
            <title>{sinNombre === 1 ? "1 persona escaneó y está poniendo su nombre" : `${sinNombre} personas escanearon y están poniendo su nombre`}</title>
            <g className="invf-asoma">
              <circle cx="0" cy="0" r={11 * kTexto} fill="#fff" stroke={TRAZO} strokeWidth="3.5" />
              <circle cx={3 * kTexto} cy={-2 * kTexto} r={1.6 * kTexto} fill={TRAZO} />
              <circle cx={-3 * kTexto} cy={-2 * kTexto} r={1.6 * kTexto} fill={TRAZO} />
              <path d={`M ${-3 * kTexto} ${5 * kTexto} q ${3 * kTexto} ${-2 * kTexto} ${6 * kTexto} 0`} stroke={TRAZO} strokeWidth="2.5" fill="none" strokeLinecap="round" />
              <g transform={`translate(${12 * kTexto}, ${-22 * kTexto})`}>
                <circle r={11 * kTexto} fill="#fff" stroke={TRAZO} strokeWidth="3" />
                <text y={5 * kTexto} textAnchor="middle" fontSize={15 * kTexto} fontWeight="900" fill={TRAZO}>
                  ?
                </text>
                {sinNombre > 1 && (
                  <text x={14 * kTexto} y={-6 * kTexto} fontSize={12 * kTexto} fontWeight="900" fill="#b45309" stroke="#fffbeb" strokeWidth="3" paintOrder="stroke">
                    ×{sinNombre}
                  </text>
                )}
              </g>
            </g>
          </g>
        )}

        {/* Globo de saludo junto a la puerta */}
        {globo && (
          <g transform={`translate(${puerta.x + puerta.ancho + 14}, ${esc.pisoFrente - puerta.alto - 6})`}>
            <g className="invf-pop" key={globo.id}>
              <path d={globoPath(Math.max(140, globo.texto.length * 9 + 24))} fill="#fff" stroke={TRAZO} strokeWidth="3.5" strokeLinejoin="round" />
              <text x={Math.max(140, globo.texto.length * 9 + 24) / 2} y="29" textAnchor="middle" fontSize="16" fontWeight="800" fill={TRAZO}>
                {globo.texto}
              </text>
            </g>
          </g>
        )}

        {/* ¡Están todos! */}
        {completos && (
          <g transform={`translate(${ANCHO - 88}, 52)`}>
            <g className="invf-pop">
              <polygon points={estrella(16, 48, 30)} fill="#facc15" stroke={TRAZO} strokeWidth="4" strokeLinejoin="round" />
              <text y="-2" textAnchor="middle" fontSize="17" fontWeight="900" fill="#b91c1c">
                ¡ESTÁN
              </text>
              <text y="16" textAnchor="middle" fontSize="17" fontWeight="900" fill="#b91c1c">
                TODOS!
              </text>
            </g>
          </g>
        )}

        {!sala.sillas.length && (
          <text x={X_SILLAS + ANCHO_SILLAS / 2} y={esc.pisoFrente - 60} textAnchor="middle" fontSize="20" fontWeight="800" fill="#57534e">
            Escribe cuántas personas vienen y pongo las sillas
          </text>
        )}
      </svg>

      {sala.grupos.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-t-[3px] border-slate-900 bg-white px-3 py-2 text-xs">
          {sala.grupos.map((g) => (
            <span key={g.numero} className="inline-flex items-center gap-1.5 rounded-full border-2 border-slate-900 px-2 py-0.5 font-semibold" style={{ background: colorGrupo(g.numero) }}>
              Grupo {g.numero} · {g.sillas} {g.sillas === 1 ? "silla" : "sillas"}
            </span>
          ))}
          {sala.previsto && (
            <span className="text-gray-600">
              Los colores son el cupo de cada grupo. Cada uno se sienta donde haya lugar; al armar los grupos se cambia a la silla de su grupo.
            </span>
          )}
        </div>
      )}
    </div>
  );
}

/** Globo de cómic de ancho `w` con la cola abajo a la izquierda (hacia la puerta). */
const globoPath = (w: number) =>
  `M 12 0 h ${w - 24} a 12 12 0 0 1 12 12 v 22 a 12 12 0 0 1 -12 12 h ${-(w - 58)} l -22 16 l 4 -16 h -16 a 12 12 0 0 1 -12 -12 v -22 a 12 12 0 0 1 12 -12 z`;

/** Puntos de una estrella de cómic de `n` picos. */
function estrella(n: number, rFuera: number, rDentro: number) {
  const pts: string[] = [];
  for (let i = 0; i < n * 2; i++) {
    const r = i % 2 ? rDentro : rFuera * (i % 4 === 0 ? 1 : 0.9);
    const a = (Math.PI * i) / n - Math.PI / 2;
    pts.push(`${(Math.cos(a) * r * 1.35).toFixed(1)},${(Math.sin(a) * r).toFixed(1)}`);
  }
  return pts.join(" ");
}

/** El muñequito de palitos, de pie (0,0 = los pies) o sentado en la silla. */
function Persona({ pose, almacenista, desfase }: { pose: Pose; almacenista: boolean; desfase: number }) {
  const sentado = pose === "sentado";
  const cy = sentado ? -62 : -70;
  const linea = { stroke: TRAZO, strokeWidth: 4.5, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, fill: "none" };
  return (
    <g className={`invf-fig invf-${pose}`}>
      <g className="invf-cuerpo">
        {sentado ? (
          <>
            <polyline points="-3,-26 -11,-24 -12,0" {...linea} />
            <polyline points="3,-26 11,-24 12,0" {...linea} />
            <line x1="0" y1="-52" x2="0" y2="-26" {...linea} />
            <polyline points="0,-46 -9,-36 -5,-28" {...linea} />
            <polyline points="0,-46 9,-36 5,-28" {...linea} />
            {!almacenista && <rect x="-3" y="-34" width="7" height="10" rx="1.5" fill="#334155" stroke={TRAZO} strokeWidth="2" />}
          </>
        ) : (
          <>
            <line className="invf-pierna invf-pierna-a" x1="0" y1="-34" x2="0" y2="0" {...linea} />
            <line className="invf-pierna invf-pierna-b" x1="0" y1="-34" x2="0" y2="0" {...linea} />
            <line x1="0" y1="-60" x2="0" y2="-34" {...linea} />
            <line className="invf-brazo invf-brazo-a" x1="0" y1="-55" x2="0" y2="-36" {...linea} />
            <line className="invf-brazo invf-brazo-b" x1="0" y1="-55" x2="0" y2="-36" {...linea} />
          </>
        )}
        <g className="invf-cabeza" style={{ animationDelay: `-${desfase}s` }}>
          <circle cx="0" cy={cy} r="10.5" fill="#fff" stroke={TRAZO} strokeWidth="4" />
          <circle cx="-3.8" cy={cy - 1.5} r="1.6" fill={TRAZO} />
          <circle cx="3.8" cy={cy - 1.5} r="1.6" fill={TRAZO} />
          <path d={`M -4 ${cy + 3.5} Q 0 ${cy + 7.5} 4 ${cy + 3.5}`} stroke={TRAZO} strokeWidth="2.4" fill="none" strokeLinecap="round" />
          {almacenista && (
            <>
              <path d={`M -11 ${cy - 3} A 11 10.5 0 0 1 11 ${cy - 3} Z`} fill="#facc15" stroke={TRAZO} strokeWidth="3" strokeLinejoin="round" />
              <line x1="-15" y1={cy - 3} x2="15" y2={cy - 3} stroke={TRAZO} strokeWidth="4" strokeLinecap="round" />
              <line x1="0" y1={cy - 13} x2="0" y2={cy - 5} stroke={TRAZO} strokeWidth="2.5" strokeLinecap="round" />
            </>
          )}
        </g>
      </g>
    </g>
  );
}

const CSS = `
.invf-pierna, .invf-brazo { transform-box: fill-box; transform-origin: 50% 0%; }
.invf-pierna-a { transform: rotate(13deg); }
.invf-pierna-b { transform: rotate(-13deg); }
.invf-brazo-a { transform: rotate(24deg); }
.invf-brazo-b { transform: rotate(-24deg); }
.invf-camina .invf-pierna-a { animation: invf-paso .4s ease-in-out infinite alternate; }
.invf-camina .invf-pierna-b { animation: invf-paso .4s ease-in-out infinite alternate-reverse; }
.invf-camina .invf-brazo-a { animation: invf-braceo .4s ease-in-out infinite alternate-reverse; }
.invf-camina .invf-brazo-b { animation: invf-braceo .4s ease-in-out infinite alternate; }
.invf-camina .invf-cuerpo { animation: invf-rebote .2s ease-in-out infinite alternate; }
.invf-parado .invf-brazo-a { animation: invf-saludo .32s ease-in-out infinite alternate; }
.invf-sentado .invf-cabeza { animation: invf-respira 2.6s ease-in-out infinite; }
@keyframes invf-paso { from { transform: rotate(30deg); } to { transform: rotate(-30deg); } }
@keyframes invf-braceo { from { transform: rotate(38deg); } to { transform: rotate(-38deg); } }
@keyframes invf-rebote { from { transform: translateY(0); } to { transform: translateY(-3px); } }
@keyframes invf-saludo { from { transform: rotate(160deg); } to { transform: rotate(118deg); } }
@keyframes invf-respira { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-1.6px); } }
.invf-puerta { transform-box: fill-box; transform-origin: 0% 50%; transition: transform .35s ease; }
.invf-puerta-abierta { transform: scaleX(.16) skewY(10deg); }
.invf-pop { transform-box: fill-box; transform-origin: 50% 50%; animation: invf-pop .5s cubic-bezier(.2,1.6,.4,1) both; }
@keyframes invf-pop { from { transform: scale(0) rotate(-18deg); } to { transform: scale(1) rotate(-6deg); } }
.invf-asoma { animation: invf-asoma 1.6s ease-in-out infinite; }
@keyframes invf-asoma { 0%, 100% { transform: translateX(0); } 50% { transform: translateX(-5px); } }
@media (prefers-reduced-motion: reduce) {
  .invf-escena *, .invf-escena *::before { animation: none !important; transition: none !important; }
}
`;
