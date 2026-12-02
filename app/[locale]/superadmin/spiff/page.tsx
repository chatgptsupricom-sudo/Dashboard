"use client";
import SpiffSeccion from "@/components/spiff/SpiffSeccion";
import { useAuthStore } from "@/lib/stores/auth.store";
import { esRolBI } from "@/lib/auth/inteligenciaNegocio";

// La usan también Inteligencia de Negocio y Marketing y Electrodomésticos
// (re-export), que solo leen.
export default function SuperadminSpiffPage() {
  const { user } = useAuthStore();
  return (
    <div className="bg-slate-50/50 p-4 sm:p-8 min-h-screen">
      <SpiffSeccion readonly={esRolBI(user?.role)} />
    </div>
  );
}
