"use client";
import SpiffSeccion from "@/components/spiff/SpiffSeccion";

// Administración: el Spiff de su sede (la API la fija por su `cids`), en solo
// lectura, con las facturas que lo soportan para pagarlo.
export default function AdministracionSpiffPage() {
  return (
    <div className="bg-slate-50/50 p-4 sm:p-8 min-h-screen">
      <SpiffSeccion readonly />
    </div>
  );
}
