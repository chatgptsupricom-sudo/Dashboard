"use client";
import SpiffSeccion from "@/components/spiff/SpiffSeccion";
import { useAuthStore } from "@/lib/stores/auth.store";

export default function GerenteVentaSpiffPage() {
  const { user } = useAuthStore();
  // El Asistente de Ventas ve las reglas de spiff pero no las edita.
  const readonly = (user?.role || "").toLowerCase().trim() === "asistente de ventas";
  return (
    <div className="bg-slate-50/50 p-4 sm:p-8 min-h-screen">
      <SpiffSeccion readonly={readonly} />
    </div>
  );
}
