"use client";

import { useAuthStore } from "@/lib/stores/auth.store";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";

export type InfoDemo = {
  activo: boolean;
  pideClave: boolean;
  roles: { role: string; etiqueta: string; sede: boolean }[];
  sedes: { id: number; nombre: string }[];
};

/**
 * Login del deploy de demo (`lib/demo/modo.ts`): se elige con qué rol y sede
 * mostrar el panel. Los datos son inventados.
 */
export function EntradaDemo({ info }: { info: InfoDemo }) {
  const router = useRouter();
  const params = useParams();
  const busqueda = useSearchParams();
  const locale = params?.locale || "es";
  const enlace = busqueda?.get("enlace") || "";
  const { setUser } = useAuthStore();

  const [role, setRole] = useState(info.roles[0]?.role || "superAdmin");
  const [sede, setSede] = useState(info.sedes[0]?.id || 9);
  const [clave, setClave] = useState("");
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState("");

  const rol = info.roles.find((r) => r.role === role);
  const pideClave = info.pideClave && !enlace;

  const entrar = async (e: React.FormEvent) => {
    e.preventDefault();
    setCargando(true);
    setError("");
    try {
      const res = await fetch("/api/auth/demo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role, sede, clave, enlace }),
      });
      const datos = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(datos.error || "No se pudo entrar a la demo");
        return;
      }
      setUser(datos.user);
      router.push(`/${locale}${datos.ruta}`);
    } catch {
      setError("Error de conexión");
    } finally {
      setCargando(false);
    }
  };

  const campo =
    "w-full rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-sm text-gray-800 focus:border-blue-500 focus:outline-none";

  return (
    <form onSubmit={entrar} className="space-y-4">
      <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-center text-xs text-amber-800">
        Modo demostración: todos los datos son ficticios.
      </div>

      <label className="block space-y-1">
        <span className="text-xs font-medium text-gray-500">Ver el panel como</span>
        <select className={campo} value={role} onChange={(e) => setRole(e.target.value)}>
          {info.roles.map((r) => (
            <option key={r.role} value={r.role}>
              {r.etiqueta}
            </option>
          ))}
        </select>
      </label>

      {rol?.sede && (
        <label className="block space-y-1">
          <span className="text-xs font-medium text-gray-500">Sede</span>
          <select className={campo} value={sede} onChange={(e) => setSede(Number(e.target.value))}>
            {info.sedes.map((s) => (
              <option key={s.id} value={s.id}>
                {s.nombre}
              </option>
            ))}
          </select>
        </label>
      )}

      {pideClave && (
        <label className="block space-y-1">
          <span className="text-xs font-medium text-gray-500">Clave de la demo</span>
          <input
            type="password"
            className={campo}
            value={clave}
            onChange={(e) => setClave(e.target.value)}
            required
            autoComplete="off"
          />
        </label>
      )}

      {error && <p className="rounded-md border border-red-100 bg-red-50 py-2 text-center text-sm text-red-500">{error}</p>}

      <button
        type="submit"
        disabled={cargando}
        className="h-12 w-full rounded-xl bg-blue-600 font-bold text-white shadow-lg shadow-blue-500/30 transition-all hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {cargando ? "Entrando…" : "Entrar a la demo"}
      </button>
    </form>
  );
}
