"use client";
import MiSpiff from "@/components/spiff/MiSpiff";

// El spiff del vendedor en sesión (su sede): mismo cálculo que ven Gerencia y Administración.
export default function SpiffVendedorPage() {
  return (
    <div className="bg-slate-50/50 p-4 sm:p-8 min-h-screen">
      <MiSpiff />
    </div>
  );
}
