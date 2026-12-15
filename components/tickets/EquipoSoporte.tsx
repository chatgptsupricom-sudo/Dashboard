"use client";

import { inputCls } from "@/components/rrhh/seleccion/comunes";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Loader2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { enviar } from "./comunes";

type Usuario = { email: string; nombre: string; rol: string };
const norm = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/** Quiénes atienden los tickets (Gabriel y el SuperAdmin lo eligen). */
export function EquipoSoporte({ abierto, onCerrar, onGuardado }: { abierto: boolean; onCerrar: () => void; onGuardado: () => void }) {
  const [usuarios, setUsuarios] = useState<Usuario[]>([]);
  const [elegidos, setElegidos] = useState<string[]>([]);
  const [busca, setBusca] = useState("");
  const [cargando, setCargando] = useState(true);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!abierto) return;
    setCargando(true);
    setError(null);
    setBusca("");
    fetch("/api/tickets/equipo")
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j?.error);
        const activos = new Set((j.usuarios as Usuario[]).map((u) => u.email));
        setUsuarios(j.usuarios);
        setElegidos((j.equipo as Usuario[]).map((m) => m.email).filter((e) => activos.has(e)));
      })
      .catch((e) => setError(e.message || "No se pudo cargar el equipo"))
      .finally(() => setCargando(false));
  }, [abierto]);

  // Sin buscar se ven los del equipo; buscando, cualquiera del panel.
  const lista = useMemo(() => {
    const q = norm(busca.trim());
    return usuarios.filter((u) => (q ? norm(`${u.nombre} ${u.email} ${u.rol}`).includes(q) : elegidos.includes(u.email))).slice(0, 40);
  }, [usuarios, busca, elegidos]);

  const guardar = async () => {
    setGuardando(true);
    setError(null);
    try {
      await enviar("/api/tickets/equipo", "PUT", { correos: elegidos });
      onGuardado();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Dialog open={abierto} onOpenChange={(o) => !o && onCerrar()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Equipo de soporte</DialogTitle>
          <DialogDescription>Ven todos los tickets, los atienden y responden. Busca a una persona para agregarla.</DialogDescription>
        </DialogHeader>
        <input className={inputCls} value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar por nombre, correo o rol" aria-label="Buscar usuario" />
        {cargando ? (
          <Loader2 className="mx-auto h-6 w-6 animate-spin text-slate-400" />
        ) : (
          <ul className="max-h-72 divide-y divide-slate-100 overflow-y-auto">
            {lista.map((u) => (
              <li key={u.email}>
                <label className="flex cursor-pointer items-center gap-3 px-1 py-2.5 hover:bg-slate-50">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-blue-600"
                    checked={elegidos.includes(u.email)}
                    onChange={(e) => setElegidos((x) => (e.target.checked ? [...x, u.email] : x.filter((c) => c !== u.email)))}
                  />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold text-slate-800">{u.nombre}</span>
                    <span className="block truncate text-xs text-slate-500">
                      {u.email}
                      {u.rol && ` · ${u.rol}`}
                    </span>
                  </span>
                </label>
              </li>
            ))}
            {lista.length === 0 && <li className="py-6 text-center text-sm text-slate-500">{busca ? "Nadie coincide." : "Todavía no hay nadie en el equipo."}</li>}
          </ul>
        )}
        {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onCerrar} disabled={guardando}>
            Cancelar
          </Button>
          <Button onClick={guardar} disabled={guardando || cargando || elegidos.length === 0}>
            {guardando && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Guardar equipo
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
