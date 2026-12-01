import { callOdooRPC } from "@/lib/odoo";
import { ROL_BI } from "@/lib/auth/inteligenciaNegocio";
import { empresaForzadaPorRol, respuestaSedeNoPermitida, ROLES_ADMINISTRACION } from "@/lib/auth/sedeRol";
import { requireRoles } from "@/lib/auth/roles";
import { companyIdsEnAlcance } from "@/lib/cxc/alcance";
import { NextRequest, NextResponse } from "next/server";
import { conSinIntercompaniaParaBI, esICExcluido } from "@/lib/intercompania";

const COMPANY_MAP: Record<string, number> = {
  valencia: 9,
  caracas: 10,
  panama: 7,
};

async function fetchPaginated(model: string, domain: any[], fields: string[], order?: string): Promise<any[]> {
  let result: any[] = [];
  let offset = 0;
  while (true) {
    const page = await callOdooRPC<any[]>(
      model, "search_read", [domain],
      { fields, order, limit: 5000, offset },
    );
    if (!page || page.length === 0) break;
    result = result.concat(page);
    if (page.length < 5000) break;
    offset += 5000;
  }
  return result;
}

async function leerGET(request: NextRequest) {
  const auth = await requireRoles(request, [...ROLES_ADMINISTRACION, ROL_BI, 
    "cuentas por cobrar",
    "gerente de operaciones",
    "gerencia de ventas",
    "asistente de ventas",
  ]);
  if (auth.error) return auth.error;

  try {
    const { searchParams } = new URL(request.url);
    const empresaPedida = searchParams.get("empresa")?.toLowerCase() || "";
    // Administracion solo lee la sede de su `cids` (lib/auth/sedeRol.ts).
    const empresaForzada = empresaForzadaPorRol(auth.payload, empresaPedida);
    if (empresaForzada === null) return respuestaSedeNoPermitida();
    const empresa = empresaForzada ?? empresaPedida;
    const userCidsParam = searchParams.get("userCids");
    const partnerId = searchParams.get("partner_id");
    const salesuserId = searchParams.get("user_id");
    const agingBand = searchParams.get("aging_band");

    const pedidas = empresa && COMPANY_MAP[empresa]
      ? [COMPANY_MAP[empresa]]
      : userCidsParam
        ? [parseInt(userCidsParam, 10)]
        : [7, 9, 10];
    // Fuera de SuperAdmin y BI, solo la sede del token: antes `?empresa=` o
    // `?userCids=` dejaban leer la cartera de otra sede.
    const alcance = companyIdsEnAlcance(auth.payload, "");
    const companyIds = pedidas.filter((id) => alcance.includes(id));
    if (companyIds.length === 0) return respuestaSedeNoPermitida();

    const domain: any[] = [
      ["company_id", "in", companyIds],
      // != 0 (no solo > 0): incluye notas de credito abiertas, que en este
      // modelo traen amount_residual NEGATIVO (verificado contra Odoo real).
      // Se excluian silenciosamente, dejando fuera saldo a favor del cliente.
      ["amount_residual", "!=", 0],
    ];

    if (partnerId) {
      domain.push(["partner_id", "=", parseInt(partnerId)]);
    }
    if (salesuserId) {
      domain.push(["user_id", "=", parseInt(salesuserId)]);
    }

    // Paginado en vez de un limit fijo: con un cliente/vendedor de mucho
    // volumen, un solo search_read con limit:2000 descartaba facturas en
    // silencio sin avisar en la respuesta. El orden final que ve el usuario
    // lo aplica el .sort() de mas abajo, asi que aqui basta un orden estable
    // (id) para que la paginacion no repita ni salte filas.
    const records = await fetchPaginated(
      "digiflex.cxc.report",
      domain,
      [
        "id", "move_id", "partner_id", "partner_name",
        "user_id", "user_name", "company_id", "company_name",
        "invoice_date", "date_maturity", "days_overdue",
        "amount_residual", "amount_current",
        "amount_1_30", "amount_31_60", "amount_61_90", "amount_91_plus",
        "transaction_type", "document_number",
      ],
      "id asc",
    );

    // Mapear aging band del reporte Odoo al formato del frontend. Se banda
    // por days_overdue sin mirar el signo de amount_residual: una nota de
    // credito abierta (residual negativo) puede estar tan vieja como
    // cualquier factura, y sus propias bandas (amount_91_plus, etc.) en Odoo
    // ya reflejan esa antiguedad.
    function getAgingBand(r: any): string {
      if (!r.amount_residual) return "corriente";
      if ((r.days_overdue || 0) <= 0) return "corriente";
      if (r.days_overdue <= 30) return "1-30";
      if (r.days_overdue <= 60) return "31-60";
      if (r.days_overdue <= 90) return "61-90";
      return "91+";
    }

    const results = records
      .filter((r: any) => !esICExcluido(r.partner_id?.[0]))
      .map((r: any) => ({
        id: r.id,
        moveId: Array.isArray(r.move_id) ? r.move_id[0] : (typeof r.move_id === "number" ? r.move_id : 0),
        name: r.document_number || "",
        partnerId: r.partner_id?.[0] || 0,
        partnerName: r.partner_name || r.partner_id?.[1] || "Sin cliente",
        companyId: r.company_id?.[0] || 0,
        companyName: r.company_name || r.company_id?.[1] || "",
        invoiceDate: r.invoice_date || null,
        invoiceDateDue: r.date_maturity || null,
        // Con signo (negativo = nota de credito abierta) para que el total
        // sumado mas abajo neta correctamente el saldo del cliente.
        amountResidual: Math.round((r.amount_residual || 0) * 100) / 100,
        invoiceUserId: r.user_id?.[0] || 0,
        invoiceUserName: r.user_name || r.user_id?.[1] || "Sin asignar",
        agingDays: r.days_overdue || 0,
        agingBand: getAgingBand(r),
        transactionType: r.transaction_type || "",
        amountTotal: 0,
      }))
      .filter((inv) => {
        if (agingBand && inv.agingBand !== agingBand) return false;
        return true;
      })
      .sort((a, b) => {
        // Primero: más vencidos primero (days_overdue desc)
        if (b.agingDays !== a.agingDays) return b.agingDays - a.agingDays;
        // Segundo: por fecha de vencimiento más antigua primero
        return (a.invoiceDateDue || "").localeCompare(b.invoiceDateDue || "");
      });

    // Fetch amount_total from account.move for each unique moveId
    const moveIds = [...new Set(results.map((r) => r.moveId).filter((id) => id > 0))];
    if (moveIds.length > 0) {
      try {
        const moves = await callOdooRPC<any[]>(
          "account.move", "search_read",
          [[["id", "in", moveIds]]],
          { fields: ["id", "amount_total"], limit: moveIds.length },
        );
        const moveTotals: Record<number, number> = {};
        (moves || []).forEach((m: any) => { moveTotals[m.id] = Math.abs(m.amount_total || 0); });
        results.forEach((r) => {
          if (r.moveId && moveTotals[r.moveId]) {
            r.amountTotal = Math.round(moveTotals[r.moveId] * 100) / 100;
          }
        });
      } catch {
        // Ignore errors - leave amountTotal as 0
      }
    }

    return NextResponse.json({
      success: true,
      data: {
        invoices: results,
        total: results.reduce((sum, inv) => sum + inv.amountResidual, 0),
        count: results.length,
      },
    });
  } catch (error: any) {
    console.error("Error CxC detail:", error.message);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

// Inteligencia de Negocio: sin intercompañía (lib/intercompania.ts).
export const GET = conSinIntercompaniaParaBI(leerGET);
