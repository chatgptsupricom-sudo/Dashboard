"use client";

import { useEffect, useState } from "react";

// En el celular (< 768 px, el `md` de Tailwind) el menú lateral no empuja el
// contenido: se dibuja encima, mide 288 px y mientras está abierto el Sidebar
// le bloquea el scroll a la página. Por eso tiene que arrancar cerrado ahí y
// abrirse solo en pantallas grandes; antes varios layouts lo abrían siempre y
// en el teléfono el panel quedaba tapado y sin poder desplazarse.
export function useMenuLateral() {
  const [abierto, setAbierto] = useState(false);

  useEffect(() => {
    if (window.matchMedia("(min-width: 768px)").matches) setAbierto(true);
  }, []);

  return [abierto, setAbierto] as const;
}

/** Fondo oscuro detrás del menú en el celular: tocarlo cierra el menú. */
export function FondoMenuMovil({ abierto, onCerrar }: { abierto: boolean; onCerrar: () => void }) {
  if (!abierto) return null;
  return (
    <div
      className="fixed inset-0 bg-black/40 z-[99] md:hidden"
      onClick={onCerrar}
      aria-hidden="true"
    />
  );
}
