import type { Metadata, Viewport } from "next";
import PantallaTelefono from "@/components/inventario-fisico/PantallaTelefono";

/**
 * Página pública del teléfono del inventario físico: se entra con el QR que
 * muestra quien dirige (`?r=`), sin usuario del panel. Ver
 * components/inventario-fisico/PantallaTelefono.tsx y lib/inventario-fisico/.
 */
export const metadata: Metadata = {
  title: "Inventario físico · SUPRICOM",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, maximumScale: 1 };

export default function ConteoInventarioPage() {
  return <PantallaTelefono />;
}
