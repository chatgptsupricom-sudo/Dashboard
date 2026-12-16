// import { verifyToken } from "@/lib/jwt";
// import { callOdooRPC } from "@/lib/odoo";
// import { NextResponse } from "next/server";

// export async function GET(request: Request) {
//   try {
//     const cookieHeader = request.headers.get("cookie");
//     const token = cookieHeader
//       ?.split("; ")
//       .find((row) => row.startsWith("token="))
//       ?.split("=")[1];

//     if (!token) {
//       return NextResponse.json({ error: "No autorizado" }, { status: 401 });
//     }

//     const payload = verifyToken(token);
//     if (!payload || !payload.cids) {
//       return NextResponse.json(
//         { error: "Empresa no definida" },
//         { status: 403 },
//       );
//     }
//     const userCompanyId = parseInt(payload.cids as string);

//     const productos = await callOdooRPC<any[]>(
//       "product.product",
//       "search_read",
//       [
//         [
//           ["sale_ok", "=", true],
//           ["qty_available", ">", 0],
//           ["type", "=", "product"],
//         ],
//       ],
//       {
//         fields: [
//           "id",
//           "display_name",
//           "name",
//           "default_code",
//           "company_sale_price",
//           "qty_available",
//           "categ_id",
//           "barcode",
//           "image_128",
//           "uom_id",
//         ],
//         limit: 5000,
//         order: "name asc",
//         context: { allowed_company_ids: [userCompanyId] },
//       },
//     );

//     if (productos && productos.length > 0) {
//       const ids = productos.map((p) => p.id);
//       const names = await callOdooRPC<[number, string][]>(
//         "product.product",
//         "name_get",
//         [ids],
//       );
//       const nameMap = new Map(names);
//       productos.forEach((p) => {
//         p.display_name = nameMap.get(p.id) || p.name;
//       });
//     }

//     if (!productos) {
//       return NextResponse.json(
//         { error: "No se pudo conectar con Odoo" },
//         { status: 502 },
//       );
//     }

//     return NextResponse.json(productos);
//   } catch (error: any) {
//     console.error("Error en API de catálogo:", error);
//     return NextResponse.json({ error: error.message }, { status: 500 });
//   }
// }
import { sedeDelCatalogo } from "@/lib/catalogo/sede";
import { almacenSede } from "@/lib/compras/datosOdoo";
import { verifyToken } from "@/lib/jwt";
import { callOdooRPC } from "@/lib/odoo";
import { NextResponse } from "next/server";

export async function GET(request: Request) {
  try {
    const cookieHeader = request.headers.get("cookie");
    const token = cookieHeader
      ?.split("; ")
      .find((row) => row.startsWith("token="))
      ?.split("=")[1];

    if (!token) {
      return NextResponse.json({ error: "No autorizado" }, { status: 401 });
    }

    const payload = verifyToken(token);
    // BI (sin cids) y el Diseñador ven el catálogo de Valencia.
    const userCompanyId = sedeDelCatalogo(payload);
    if (!payload || !userCompanyId) {
      return NextResponse.json(
        { error: "Empresa no definida" },
        { status: 403 },
      );
    }

    // Existencia y reservado del almacén principal de la sede (Existencias +
    // Entrada), el mismo número que el resto del panel.
    const { stock } = await almacenSede(userCompanyId);
    const conExistencia = [...stock]
      .filter(([, s]) => s.fisico > 0)
      .map(([id]) => id);

    const productos = conExistencia.length
      ? await callOdooRPC<any[]>(
          "product.product",
          "search_read",
          [
            [
              ["id", "in", conExistencia],
              ["sale_ok", "=", true],
              ["type", "=", "product"],
            ],
          ],
          {
            fields: [
              "id",
              "display_name",
              "name",
              "product_tmpl_id",
              "default_code",
              "company_sale_price",
              "categ_id",
              "barcode",
              "uom_id",
              "x_studio_marca",
            ],
            limit: 5000,
            order: "name asc",
            context: {
              allowed_company_ids: [userCompanyId],
              lang: "es_VE",
            },
          },
        )
      : [];

    if (!productos) {
      return NextResponse.json(
        { error: "No se pudo conectar con Odoo" },
        { status: 502 },
      );
    }

    // Fetch translated names from product.template in es_VE
    const tmplIds = [
      ...new Set(
        productos
          .map((p: any) =>
            Array.isArray(p.product_tmpl_id) ? p.product_tmpl_id[0] : null,
          )
          .filter(Boolean),
      ),
    ];

    const templates = await callOdooRPC<any[]>(
      "product.template",
      "search_read",
      [[["id", "in", tmplIds]]],
      {
        fields: ["id", "name"],
        context: { lang: "es_VE", allowed_company_ids: [userCompanyId] },
      },
    );

    const tmplNameMap = new Map((templates ?? []).map((t: any) => [t.id, t.name]));

    productos.forEach((p: any) => {
      const tmplId = Array.isArray(p.product_tmpl_id)
        ? p.product_tmpl_id[0]
        : null;
      if (tmplId) p.translated_name = tmplNameMap.get(tmplId) || null;
      const m = p.x_studio_marca;
      p.marca = Array.isArray(m) ? m[1] : m || "";
      const s = stock.get(p.id);
      p.existencia = s?.fisico ?? 0;
      p.reservado = s?.reservado ?? 0;
      // La foto se pide aparte (antes venía la de 1024 px de cada producto aquí
      // adentro: 121 MB en Valencia, dic-2026, y la pantalla no cargaba).
      p.foto = `/api/vendedores/catalogo/foto/${p.id}`;
      // Compatibilidad: qty_available = existencia del almacén principal.
      p.qty_available = p.existencia;
    });

    return NextResponse.json(productos);
  } catch (error: any) {
    console.error("Error en API de catálogo:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
