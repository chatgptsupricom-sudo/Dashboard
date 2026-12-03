// Mapa de clientes (solo cantidades) para los usuarios habilitados por correo
// (lib/mapaClientes/accesoCorreo.ts), sea cual sea su rol. Es la misma pantalla
// de /disenador/mapa-clientes.
import MapaClientesDisenador from "@/components/mapaClientes/MapaClientesDisenador";

export default function MapaClientesPorCorreoPage() {
  return <MapaClientesDisenador />;
}
