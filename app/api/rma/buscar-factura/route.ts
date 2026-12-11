import { NextRequest, NextResponse } from "next/server";
import { requireRoles } from "@/lib/auth/roles";
import { buscarFacturaConSeriales, OdooNoDisponibleError } from "@/lib/servicio-tecnico/factura";
import { buscarSerial, limpiarSerial, serialDeSede } from "@/lib/rma/buscarSerial";
import { sedeDelToken } from "@/lib/auth/sedeRol";
import { comprasDelProducto, facturasSmartbit, idsDeProducto, serialSmartbit } from "@/lib/rma/buscarCompras";
import { casosDelSerial, reportePortal } from "@/lib/rma/reportePortal";

export const dynamic = "force-dynamic";

const SEDES = [7, 9, 10];
const ROLES_VENDEDOR = ["vendedor", "seller"];
const comparable = (s: string) => s.trim().toUpperCase();

/**
 * GET /api/rma/buscar-factura?factura=&serial=&producto=&cliente=&sede=7|9|10
 *
 * Buscar Factura de RMA: valida si un equipo se compró en la empresa, con
 * Odoo (desde abril 2026) y Smartbit (antes). Cualquier combinación:
 * - factura: la de Odoo con sus productos, seriales y garantía
 *   (lib/servicio-tecnico/factura.ts, sin pedir RIF) y la de Smartbit con sus
 *   productos y seriales, o lo que ese cliente compró ese día si la sede no
 *   se cargó con número (lib/rma/buscarCompras.ts).
 * - serial: por dónde pasó en Odoo y el veredicto (lib/rma/buscarSerial.ts), y
 *   en qué facturas de Smartbit salió (`serialSmartbit`, sedes cargadas con
 *   serial). Con producto, solo los seriales de ese producto.
 * - producto y/o cliente: quién lo compró y cuándo (o qué compró ese cliente),
 *   en Odoo y en Smartbit, con factura y serial.
 * - Factura + serial: `enFactura` dice si el serial es de esa factura de Odoo
 *   (en Smartbit lo marca la pantalla con los seriales de cada producto).
 * Busca en las tres sedes salvo que se pida una. No devuelve precios ni montos.
 *
 * El vendedor (`/vendedores/buscar-factura`) consulta solo la sede de su
 * `cids`, aunque pida otra: factura, compras y serial (los movimientos del
 * serial en otras sedes no salen) y los casos de RMA de ese serial en su sede.
 * Sin `cids` válido responde 403.
 */
export async function GET(request: NextRequest) {
  const auth = await requireRoles(request, ["rma", ...ROLES_VENDEDOR]);
  if (auth.error) return auth.error;
  const esVendedor = ROLES_VENDEDOR.includes(String(auth.payload.role || "").toLowerCase().trim());
  const sedeVendedor = esVendedor ? sedeDelToken(auth.payload) : null;
  if (esVendedor && !sedeVendedor) {
    return NextResponse.json({ error: "Tu usuario no tiene sede asignada." }, { status: 403 });
  }

  const sp = request.nextUrl.searchParams;
  const numero = (sp.get("factura") || "").trim();
  const serial = limpiarSerial(sp.get("serial") || "");
  const producto = (sp.get("producto") || "").trim();
  const cliente = (sp.get("cliente") || "").trim();
  const sedePedida = Number(sp.get("sede"));
  const sede = sedeVendedor ?? (SEDES.includes(sedePedida) ? sedePedida : undefined);
  if (!numero && !serial && !producto && !cliente) {
    return NextResponse.json({ error: "Escribe una factura, un serial, un producto o un cliente." }, { status: 400 });
  }
  if (cliente && cliente.length < 3) {
    return NextResponse.json({ error: "El cliente debe tener al menos 3 caracteres." }, { status: 400 });
  }
  if (serial && serial.length < 3) {
    return NextResponse.json({ error: "El serial debe tener al menos 3 caracteres." }, { status: 400 });
  }
  if (producto && producto.length < 3) {
    return NextResponse.json({ error: "El producto debe tener al menos 3 caracteres." }, { status: 400 });
  }

  try {
    const productoIds = serial && producto ? (await idsDeProducto(producto)).ids : [];
    const [factura, smartbit, serialOdoo, resultadoSerialSb, compras] = await Promise.all([
      numero ? buscarFacturaConSeriales(numero, undefined, sede) : Promise.resolve(null),
      numero ? facturasSmartbit(numero, sede) : Promise.resolve(null),
      serial ? buscarSerial(serial, productoIds) : Promise.resolve(null),
      serial ? serialSmartbit(serial, producto, sede) : Promise.resolve(null),
      producto || cliente ? comprasDelProducto(producto, cliente, sede) : Promise.resolve(null),
    ]);
    const resultadoSerial = serialOdoo && sedeVendedor ? serialDeSede(serialOdoo, sedeVendedor) : serialOdoo;
    // partner_id es interno de la creación de tickets: no sale.
    const facturaPublica = factura && factura.estado === "ok" ? (({ partner_id, ...resto }) => resto)(factura) : factura;
    const enFactura =
      factura?.estado === "ok" && serial
        ? factura.items.some((i) => i.serial && comparable(i.serial) === comparable(serial))
        : null;

    // La factura con la que el cliente reportaría el equipo en el portal: la
    // de la venta del serial (Odoo primero, si no Smartbit) o, sin serial
    // vendido, la que se buscó si es una sola.
    const venta =
      (resultadoSerial?.veredicto === "comprado" && resultadoSerial.venta) ||
      (resultadoSerialSb?.veredicto === "comprado" && resultadoSerialSb.venta) ||
      null;
    const sbUnica = (smartbit ?? []).filter((x) => !x.devolucion && x.porNumero);
    const objetivo =
      venta?.facturas[0]?.numero && venta.sede
        ? { numero: venta.facturas[0].numero, sede: venta.sede }
        : factura?.estado === "ok" && factura.factura.compania_id
          ? { numero: factura.factura.numero, sede: factura.factura.compania_id }
          : sbUnica.length === 1
            ? { numero: sbUnica[0].numero, sede: sbUnica[0].sede }
            : null;
    // Un fallo aquí no tumba la búsqueda: es información extra.
    const [portal, casosSerial] = await Promise.all([
      objetivo
        ? reportePortal(objetivo.numero, objetivo.sede, serial).catch((e) => {
            console.error("[rma/buscar-factura] portal:", e?.message);
            return null;
          })
        : Promise.resolve(null),
      serial
        ? casosDelSerial(serial)
            .then((casos) => (sedeVendedor ? casos.filter((c) => c.sede === sedeVendedor) : casos))
            .catch((e) => {
              console.error("[rma/buscar-factura] casos:", e?.message);
              return null;
            })
        : Promise.resolve(null),
    ]);

    return NextResponse.json({
      success: true,
      factura: facturaPublica,
      facturasSmartbit: smartbit,
      serial: resultadoSerial,
      serialSmartbit: resultadoSerialSb,
      enFactura,
      compras,
      portal,
      casosSerial,
      // La pantalla del vendedor muestra su sede en vez del selector.
      sedeFija: sedeVendedor,
    });
  } catch (e: any) {
    if (e instanceof OdooNoDisponibleError) {
      return NextResponse.json({ error: "Odoo no respondió. Intenta de nuevo en unos minutos.", odooUnreachable: true }, { status: 502 });
    }
    console.error("[rma/buscar-factura]", e?.message);
    return NextResponse.json({ error: "No se pudo hacer la búsqueda." }, { status: 500 });
  }
}
