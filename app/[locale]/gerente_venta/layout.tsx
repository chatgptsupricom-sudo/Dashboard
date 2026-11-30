"use client";

import { Sidebar } from "@/components/dashboard/sidebar";
import { TopBar } from "@/components/dashboard/top-bar";
import { FondoMenuMovil, useMenuLateral } from "@/components/dashboard/menu-movil";

export default function GerenteVentaLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [sidebarOpen, setSidebarOpen] = useMenuLateral();

  return (
    <div className="flex min-h-screen bg-[#f8fafc]">
      <FondoMenuMovil abierto={sidebarOpen} onCerrar={() => setSidebarOpen(false)} />
      {/* Sidebar - Usarás el mismo componente, la lógica de rutas estará en el Sidebar */}
      <Sidebar
        open={sidebarOpen}
        onToggle={() => setSidebarOpen(!sidebarOpen)}
      />

      {/* Contenedor Principal */}
      <div
        className={`flex-1 min-w-0 flex flex-col transition-all duration-300 ${
          sidebarOpen ? "md:pl-72" : "pl-0"
        }`}
      >
        <TopBar onToggleSidebar={() => setSidebarOpen(!sidebarOpen)} />

        <main className="flex-1 overflow-y-auto">
          {/* Aumenté el max-w ligeramente si el admin necesita ver tablas más anchas */}
          <div className="p-4 md:p-8 max-w-[1800px] mx-auto">{children}</div>
        </main>
      </div>
    </div>
  );
}
