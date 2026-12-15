"use client";

import { Pastilla } from "@/components/rrhh/seleccion/comunes";
import { SEDES_SELECCION } from "@/lib/seleccion/tipos";
import { duracion, ESTADOS, etiquetaEstado, PRIORIDADES, type Prioridad, type Ticket } from "@/lib/tickets/tipos";
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ChevronDown, ChevronsUp, ChevronUp, GripVertical } from "lucide-react";

type Mover = (id: number, antesDe: number | null) => void;

/**
 * La cola en el orden en que se atiende. Quien ordena (Gabriel) arrastra cada
 * ticket o usa las flechas, y cambia la prioridad ahí mismo.
 */
export function ColaSoporte({
  tickets,
  ordena,
  atiende,
  filtrada,
  onAbrir,
  onMover,
  onPrioridad,
}: {
  tickets: Ticket[];
  ordena: boolean;
  /** El punto «sin ver» es del equipo de soporte: quien solo ordena no lo puede apagar. */
  atiende: boolean;
  /** Con filtros no se mueve: no se ve delante de cuál queda. */
  filtrada: boolean;
  onAbrir: (id: number) => void;
  onMover: Mover;
  onPrioridad: (id: number, p: Prioridad) => void;
}) {
  const sensores = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const ids = tickets.map((t) => t.id);
  const mueve = ordena && !filtrada;

  const alSoltar = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const de = ids.indexOf(Number(active.id));
    const a = ids.indexOf(Number(over.id));
    // Bajando, queda detrás de donde se soltó: delante del siguiente.
    onMover(ids[de], a > de ? (ids[a + 1] ?? null) : ids[a]);
  };

  return (
    <DndContext sensors={sensores} collisionDetection={closestCenter} onDragEnd={alSoltar}>
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        <ol className="space-y-2">
          {tickets.map((t, i) => (
            <Fila
              key={t.id}
              t={t}
              ordena={ordena}
              sinVer={atiende && t.nov_soporte}
              mueve={mueve}
              onAbrir={() => onAbrir(t.id)}
              onPrioridad={(p) => onPrioridad(t.id, p)}
              primero={mueve && i > 0 ? () => onMover(t.id, ids[0]) : undefined}
              subir={mueve && i > 0 ? () => onMover(t.id, ids[i - 1]) : undefined}
              bajar={mueve && i < ids.length - 1 ? () => onMover(t.id, ids[i + 2] ?? null) : undefined}
            />
          ))}
        </ol>
      </SortableContext>
    </DndContext>
  );
}

const botonCls = "rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-blue-700 disabled:opacity-25 disabled:hover:bg-transparent";

function Fila({
  t,
  ordena,
  sinVer,
  mueve,
  onAbrir,
  onPrioridad,
  primero,
  subir,
  bajar,
}: {
  t: Ticket;
  ordena: boolean;
  sinVer: boolean;
  mueve: boolean;
  onAbrir: () => void;
  onPrioridad: (p: Prioridad) => void;
  primero?: () => void;
  subir?: () => void;
  bajar?: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: t.id, disabled: !mueve });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border bg-white p-3 sm:flex-nowrap ${
        isDragging ? "relative z-10 border-blue-400 shadow-lg" : "border-slate-200"
      }`}
    >
      {mueve && (
        <button
          type="button"
          {...attributes}
          {...listeners}
          aria-label={`Mover el ticket ${t.id}`}
          className="-mr-1 cursor-grab touch-none rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 active:cursor-grabbing"
        >
          <GripVertical className="h-5 w-5" />
        </button>
      )}
      <span className="w-7 shrink-0 text-center text-lg font-bold tabular-nums text-slate-700">{t.posicion}</span>

      <button type="button" onClick={onAbrir} className="min-w-0 flex-1 basis-48 rounded-md text-left outline-offset-4">
        <span className="flex items-center gap-2 font-semibold text-slate-900">
          {sinVer && <span className="h-2 w-2 shrink-0 rounded-full bg-red-500" role="img" aria-label="Sin ver" />}
          <span className="truncate hover:text-blue-700">{t.titulo}</span>
        </span>
        <span className="mt-0.5 block text-xs text-slate-500">
          {t.solicitante_nombre}
          {t.solicitante_cids && SEDES_SELECCION[t.solicitante_cids] ? `, ${SEDES_SELECCION[t.solicitante_cids]}` : ""}
          {t.seccion && ` · ${t.seccion.split(" · ").pop()}`} · hace {duracion(t.created_at)}
        </span>
      </button>

      <span className="flex w-full shrink-0 flex-wrap items-center gap-2 sm:w-auto">
        <span className="flex flex-col items-start gap-0.5 sm:w-36">
          <Pastilla tono={ESTADOS[t.estado].tono}>{etiquetaEstado(t.estado, false)}</Pastilla>
          {t.asignado_nombre && <span className="max-w-36 truncate text-xs text-slate-500">{t.asignado_nombre}</span>}
        </span>
        {ordena ? (
          <select
            aria-label={`Prioridad del ticket ${t.id}`}
            value={t.prioridad}
            onChange={(e) => onPrioridad(e.target.value as Prioridad)}
            className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-sm font-medium text-slate-700"
          >
            {(Object.keys(PRIORIDADES) as Prioridad[]).map((p) => (
              <option key={p} value={p}>
                {PRIORIDADES[p].etiqueta}
              </option>
            ))}
          </select>
        ) : (
          <span className="sm:w-16">
            <Pastilla tono={PRIORIDADES[t.prioridad].tono}>{PRIORIDADES[t.prioridad].etiqueta}</Pastilla>
          </span>
        )}
        {mueve && (
          <span className="flex">
            <button type="button" className={botonCls} disabled={!primero} onClick={primero} title="Poner de primero" aria-label={`Poner de primero el ticket ${t.id}`}>
              <ChevronsUp className="h-4 w-4" />
            </button>
            <button type="button" className={botonCls} disabled={!subir} onClick={subir} title="Subir" aria-label={`Subir el ticket ${t.id}`}>
              <ChevronUp className="h-4 w-4" />
            </button>
            <button type="button" className={botonCls} disabled={!bajar} onClick={bajar} title="Bajar" aria-label={`Bajar el ticket ${t.id}`}>
              <ChevronDown className="h-4 w-4" />
            </button>
          </span>
        )}
      </span>
    </li>
  );
}
