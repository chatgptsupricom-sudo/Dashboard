import { TIPOS_SOLICITUD, type TipoSolicitud } from "@/lib/banco-imagenes/tiposFlyer";
import type { ProductoNuevo, Urgencia } from "@/lib/banco-imagenes/solicitudes";

const texto = (v: unknown, max = 500) => String(v ?? "").slice(0, max);
const fecha = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

/**
 * Lo que manda la pantalla «Pedir flyer» (vendedor) o «Pedir a Diseño»
 * (Marketing): el mismo cuerpo para las dos rutas. La sede, el país y quién
 * pide los pone la ruta desde la sesión, nunca desde aquí.
 */
export function datosDelPedido(body: any) {
  const tipo: TipoSolicitud = TIPOS_SOLICITUD.includes(body?.tipo) ? body.tipo : "productos";
  const nuevo = body?.productoNuevo;
  const productoNuevo: ProductoNuevo | null =
    tipo === "producto_nuevo" && nuevo
      ? {
          nombre: texto(nuevo.nombre, 255),
          sku: texto(nuevo.sku, 100),
          marca: texto(nuevo.marca, 100),
          categoria: texto(nuevo.categoria, 255),
          precio: Number(nuevo.precio) > 0 ? Number(nuevo.precio) : null,
          llegaAprox: fecha(nuevo.llegaAprox),
          referencia: texto(nuevo.referencia, 500),
        }
      : null;
  const promo = body?.promo;
  return {
    tipo,
    productos: Array.isArray(body?.productos) ? body.productos.map(Number) : [],
    categoriaId: Number(body?.categoriaId) || null,
    urgencia: (body?.urgencia === "alta" ? "alta" : "normal") as Urgencia,
    paraCuando: body?.paraCuando ? String(body.paraCuando) : null,
    motivo: String(body?.motivo || ""),
    tipoFlyer: body?.tipoFlyer === "promocional" ? ("promocional" as const) : ("generico" as const),
    promo: promo
      ? { precio: texto(promo.precio, 100), desde: fecha(promo.desde), hasta: fecha(promo.hasta), condiciones: texto(promo.condiciones, 500) }
      : null,
    marcaId: Number(body?.marcaId) || null,
    tema: texto(body?.tema, 255),
    marcaTexto: texto(body?.marcaTexto, 100),
    productoNuevo,
  };
}
