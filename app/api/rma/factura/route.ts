import { NextRequest, NextResponse } from "next/server";
import { requireRoles } from "@/lib/auth/roles";
import { buscarFacturaConSeriales, OdooNoDisponibleError } from "@/lib/servicio-tecnico/factura";
import { NOMBRES_SUCURSAL } from "@/lib/servicio-tecnico/sucursales";

export const dynamic = "force-dynamic";

/**
 * GET /api/rma/factura?numero=5029470[&company_id=9]
 *
 * Valida la factura del caso que RMA abre en el panel (/rma/nuevo) y devuelve
 * sus productos con serial y garantía, para elegir el equipo. Es la misma
 * búsqueda del portal de servicio técnico, con el histórico de Smartbit
 * (facturas de antes del corte a Odoo), pero sin pedir RIF: quien pregunta es
 * RMA con sesión.
 *
 * La sede es la del usuario (su cids); el SuperAdmin, que no tiene, manda la
 * que eligió arriba en `company_id`. Sin sede no se puede buscar en Smartbit.
 */
export async function GET(request: NextRequest) {
  const auth = await requireRoles(request, ["rma"]);
  if (auth.error) return auth.error;

  const sp = request.nextUrl.searchParams;
  const numero = (sp.get("numero") || "").trim();
  if (!numero) {
    return NextResponse.json({ error: "Escribe el número de factura." }, { status: 400 });
  }

  const rol = String(auth.payload?.role || "").toLowerCase().trim();
  const cidsUsuario = Number(auth.payload?.cids);
  const pedida = Number(sp.get("company_id"));
  const sede =
    rol !== "superadmin" && NOMBRES_SUCURSAL[cidsUsuario]
      ? cidsUsuario
      : NOMBRES_SUCURSAL[pedida]
        ? pedida
        : null;
  if (!sede) {
    return NextResponse.json(
      {
        error:
          rol === "superadmin"
            ? "Elige la sede arriba (Valencia, Caracas o Panamá) para buscar la factura."
            : "Tu usuario no tiene sede asignada.",
      },
      { status: 400 },
    );
  }

  try {
    const r = await buscarFacturaConSeriales(numero, undefined, sede, { smartbit: true });
    if (r.estado !== "ok") return NextResponse.json({ ...r, sede });
    return NextResponse.json({
      estado: "ok",
      sede,
      factura: r.factura,
      cliente: r.cliente.nombre.trim(),
      // Los items de Smartbit llevan id "sb<n>:…" (lib/servicio-tecnico/factura.ts).
      origen: r.items.some((i) => i.id.startsWith("sb")) ? "smartbit" : "odoo",
      items: r.items.map((i) => ({
        id: i.id,
        producto_id: i.producto_id || null,
        codigo: i.codigo,
        nombre: i.nombre,
        marca: i.marca,
        categoria: i.categoria,
        serial: i.serial,
        lleva_serial: i.lleva_serial,
        cantidad: i.cantidad,
        garantia: i.garantia,
        rma_case_number: i.ya_reportado ? i.rma_case_number : null,
        unidades_facturadas: i.unidades_facturadas,
        unidades_disponibles: i.unidades_disponibles,
        agotado: i.agotado,
      })),
    });
  } catch (e) {
    if (e instanceof OdooNoDisponibleError) {
      return NextResponse.json({ error: "Odoo no respondió. Intenta de nuevo en unos minutos." }, { status: 502 });
    }
    console.error("GET /api/rma/factura:", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "No se pudo buscar la factura." }, { status: 500 });
  }
}
