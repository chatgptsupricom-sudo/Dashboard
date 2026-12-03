import PreciosFaltantes from "@/components/tienda-web/PreciosFaltantes";

/**
 * Precios faltantes de la tienda web: lo publicado sin precio en la lista de la sede (lib/tienda-web/preciosFaltantes.ts).
 * SuperAdmin, Compras y BI eligen sede; Gerencia de Ventas ve la suya, sin costo.
 */
export default function PreciosTiendaPage() {
  return <PreciosFaltantes />;
}
