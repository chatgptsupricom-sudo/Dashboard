"use client";

import { type Departamento, type Prioridad, type TipoTicket } from "@/lib/tickets/tipos";
import {
  BarChart3,
  Bug,
  Building2,
  Cpu,
  Crown,
  Handshake,
  HeartHandshake,
  Landmark,
  Megaphone,
  Rocket,
  ShoppingCart,
  Wand2,
  Warehouse,
  Wrench,
  type LucideIcon,
} from "lucide-react";

/**
 * Cómo se ve cada departamento en el tablero de tickets (las clases van
 * escritas enteras para que Tailwind las encuentre). Departamento = rol de
 * quien abrió el ticket, `departamentoDe` de lib/tickets/tipos.ts.
 */
export type Tema = {
  icono: LucideIcon;
  /** Degradado de la banda de arriba de la tarjeta. */
  banda: string;
  /** Fondo suave (chips, avatar). */
  suave: string;
  texto: string;
  /** Color sólido (punto del filtro, avatar). */
  solido: string;
  /** Borde de la tarjeta al pasar el mouse. */
  borde: string;
};

export const TEMAS: Record<Departamento, Tema> = {
  direccion: {
    icono: Crown,
    banda: "from-slate-800 via-slate-900 to-amber-800",
    suave: "bg-amber-50",
    texto: "text-amber-800",
    solido: "bg-slate-800",
    borde: "hover:border-amber-400",
  },
  ventas: {
    icono: Handshake,
    banda: "from-emerald-500 via-emerald-600 to-teal-700",
    suave: "bg-emerald-50",
    texto: "text-emerald-700",
    solido: "bg-emerald-600",
    borde: "hover:border-emerald-400",
  },
  finanzas: {
    icono: Landmark,
    banda: "from-amber-400 via-orange-500 to-orange-600",
    suave: "bg-orange-50",
    texto: "text-orange-700",
    solido: "bg-orange-500",
    borde: "hover:border-orange-400",
  },
  almacen: {
    icono: Warehouse,
    banda: "from-sky-500 via-cyan-600 to-blue-700",
    suave: "bg-sky-50",
    texto: "text-sky-700",
    solido: "bg-sky-600",
    borde: "hover:border-sky-400",
  },
  compras: {
    icono: ShoppingCart,
    banda: "from-violet-500 via-purple-600 to-fuchsia-700",
    suave: "bg-violet-50",
    texto: "text-violet-700",
    solido: "bg-violet-600",
    borde: "hover:border-violet-400",
  },
  marketing: {
    icono: Megaphone,
    banda: "from-pink-500 via-rose-500 to-fuchsia-600",
    suave: "bg-pink-50",
    texto: "text-pink-700",
    solido: "bg-pink-500",
    borde: "hover:border-pink-400",
  },
  rma: {
    icono: Wrench,
    banda: "from-orange-500 via-red-500 to-rose-600",
    suave: "bg-red-50",
    texto: "text-red-700",
    solido: "bg-red-500",
    borde: "hover:border-red-400",
  },
  talento: {
    icono: HeartHandshake,
    banda: "from-indigo-500 via-indigo-600 to-blue-800",
    suave: "bg-indigo-50",
    texto: "text-indigo-700",
    solido: "bg-indigo-600",
    borde: "hover:border-indigo-400",
  },
  bi: {
    icono: BarChart3,
    banda: "from-blue-500 via-blue-600 to-indigo-700",
    suave: "bg-blue-50",
    texto: "text-blue-700",
    solido: "bg-blue-600",
    borde: "hover:border-blue-400",
  },
  tecnologia: {
    icono: Cpu,
    banda: "from-teal-500 via-teal-600 to-emerald-800",
    suave: "bg-teal-50",
    texto: "text-teal-700",
    solido: "bg-teal-600",
    borde: "hover:border-teal-400",
  },
  otro: {
    icono: Building2,
    banda: "from-slate-400 via-slate-500 to-slate-600",
    suave: "bg-slate-100",
    texto: "text-slate-700",
    solido: "bg-slate-500",
    borde: "hover:border-slate-400",
  },
};

export const TEMA_TIPO: Record<TipoTicket, { icono: LucideIcon; chip: string }> = {
  falla: { icono: Bug, chip: "bg-red-50 text-red-700 ring-red-200" },
  mejora: { icono: Wand2, chip: "bg-amber-50 text-amber-800 ring-amber-200" },
  implementacion: { icono: Rocket, chip: "bg-violet-50 text-violet-700 ring-violet-200" },
};

/** Prioridad: la pastilla y el brillo de la tarjeta (la crítica late). */
export const TEMA_PRIORIDAD: Record<Prioridad, { chip: string; brillo: string; punto: string }> = {
  critica: { chip: "bg-red-600 text-white", brillo: "shadow-[0_0_0_2px_rgba(220,38,38,.45),0_10px_30px_-10px_rgba(220,38,38,.6)]", punto: "bg-red-500" },
  alta: { chip: "bg-amber-500 text-white", brillo: "shadow-[0_0_0_1px_rgba(245,158,11,.35)]", punto: "bg-amber-500" },
  media: { chip: "bg-blue-600 text-white", brillo: "", punto: "bg-blue-500" },
  baja: { chip: "bg-slate-200 text-slate-700", brillo: "", punto: "bg-slate-400" },
};

/** "Ana María Pérez" → "AP". */
export const iniciales = (n: string) =>
  n
    .replace(/@.*/, "")
    .split(/[\s._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join("") || "?";
