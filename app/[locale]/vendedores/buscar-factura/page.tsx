import { BuscarFactura } from "@/components/rma/BuscarFactura";

/**
 * Buscar factura de RMA para el vendedor: solo la sede de su `cids` (lo
 * impone GET /api/rma/buscar-factura). La ruta no lleva "/rma" porque el guard
 * de middleware.ts manda todo lo que la contiene al rol RMA.
 */
export default function VendedorBuscarFacturaPage() {
  return <BuscarFactura vendedor />;
}
