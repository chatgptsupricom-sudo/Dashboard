"use client";

/**
 * Elegir una persona escribiendo: busca por nombre, correo, rol o sede
 * (`buscarPersonas` de `lib/actividades/tipos.ts`), con flechas y Enter.
 * `fijas` son las opciones que van arriba ("Yo", "Mis actividades"...).
 */
import { Check, ChevronsUpDown } from "lucide-react";
import { useMemo, useState } from "react";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { type PersonaVisible, buscarPersonas, coincide } from "@/lib/actividades/tipos";

export default function SelectorPersona({
  id,
  valor,
  personas,
  fijas = [],
  onElegir,
  disabled,
  className = "",
  ariaLabel,
}: {
  id?: string;
  /** Id de la persona o el `valor` de una opción fija. */
  valor: string;
  personas: PersonaVisible[];
  fijas?: { valor: string; etiqueta: string }[];
  onElegir: (valor: string) => void;
  disabled?: boolean;
  className?: string;
  ariaLabel?: string;
}) {
  const [abierto, setAbierto] = useState(false);
  const [q, setQ] = useState("");

  const elegida = personas.find((p) => String(p.id) === valor);
  const texto = fijas.find((f) => f.valor === valor)?.etiqueta ?? elegida?.name ?? "Elige una persona";
  const grupos = useMemo(() => {
    const yaFijas = new Set(fijas.map((f) => f.valor));
    return buscarPersonas(
      q,
      personas.filter((p) => !yaFijas.has(String(p.id))),
    );
  }, [q, personas, fijas]);
  const fijasVisibles = fijas.filter((f) => {
    const p = personas.find((x) => String(x.id) === f.valor);
    return coincide(q, f.etiqueta, p?.name ?? "");
  });

  const elegir = (v: string) => {
    onElegir(v);
    setAbierto(false);
  };
  const marca = (v: string) => <Check className={v === valor ? "opacity-100" : "opacity-0"} />;

  return (
    <Popover
      open={abierto}
      onOpenChange={(v) => {
        setAbierto(v);
        if (v) setQ("");
      }}
    >
      <PopoverTrigger asChild>
        <button
          id={id}
          type="button"
          disabled={disabled}
          aria-label={ariaLabel ? `${ariaLabel}: ${texto}` : undefined}
          className={`flex items-center justify-between gap-2 text-left ${className}`}
        >
          <span className="truncate">
            {texto}
            {elegida?.role && !fijas.some((f) => f.valor === valor) && (
              <span className="text-slate-400"> · {elegida.role}</span>
            )}
          </span>
          <ChevronsUpDown size={14} className="shrink-0 text-slate-400" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="z-[210] w-[min(22rem,calc(100vw-2rem))] p-0"
        // Un Dialog abierto frena la rueda y el dedo fuera de él: sin esto la lista no se desplaza.
        // (Con `modal` también se desplaza, pero se pierde el clic que sigue a elegir.)
        onWheel={(e) => e.stopPropagation()}
        onTouchMove={(e) => e.stopPropagation()}
      >
        <Command shouldFilter={false}>
          <CommandInput value={q} onValueChange={setQ} placeholder="Escribe un nombre, rol o sede…" />
          <CommandList>
            <CommandEmpty>Nadie coincide con «{q}»</CommandEmpty>
            {fijasVisibles.length > 0 && (
              <CommandGroup>
                {fijasVisibles.map((f) => (
                  <CommandItem key={f.valor} value={f.valor} onSelect={() => elegir(f.valor)}>
                    {marca(f.valor)} {f.etiqueta}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {grupos.map(([sede, lista]) => (
              <CommandGroup key={sede} heading={sede}>
                {lista.map((p) => (
                  <CommandItem key={p.id} value={String(p.id)} onSelect={() => elegir(String(p.id))}>
                    {marca(String(p.id))}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{p.name}</span>
                      {p.role && <span className="block truncate text-xs text-slate-500">{p.role}</span>}
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
