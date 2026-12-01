import { query } from "@/lib/db";
import { ROL_BI } from "@/lib/auth/inteligenciaNegocio";
import { requireRoles } from "@/lib/auth/roles";
import { ROL_MARKETING_ELECTRO } from "@/lib/auth/marketingElectro";
import { filtroBancoGerente } from "@/lib/gerente-marca/banco";
import { ROL_GERENTE_MARCA } from "@/lib/gerente-marca/tipos";
import { NextRequest, NextResponse } from "next/server";
import { asegurarTablas, marcarItemConFlyer, marcarItemsHechos, reabrirItems } from "@/lib/banco-imagenes/solicitudes";
import { esPais, esPaisBanco, errorPromo, paisDeCids } from "@/lib/banco-imagenes/tiposFlyer";
import { avisarAvance } from "@/lib/banco-imagenes/avisoSolicitud";
import { getPublicOrigin } from "@/lib/publicOrigin";
import { ROL_MARKETING_CONTENIDO } from "@/lib/auth/marketingContenido";

// Vendedores solo consultan (GET, desde /vendedores/banco-imagenes); subir y
// borrar es cosa de adminleads/gerente de operaciones (y superadmin, que
// siempre pasa via requireRoles).
//
// El diseñador tambien administra el banco completo: su pantalla
// /disenador/banco-imagenes reexporta la de adminleads, asi que necesita
// lectura y escritura. Sin el en estas listas la pantalla no cargaba nada.
// El Gerente de Marca solo consulta, y solo los flyers de sus marcas
// (lib/gerente-marca/banco.ts).
const ROLES_LECTURA = ["adminleads", ROL_MARKETING_CONTENIDO, "gerente de operaciones", "vendedor", "seller", "diseñador", ROL_BI, ROL_GERENTE_MARCA, ROL_MARKETING_ELECTRO];
const ROLES_ESCRITURA = ["adminleads", ROL_MARKETING_CONTENIDO, "gerente de operaciones", "diseñador"];

// Tamano maximo por archivo.
const MAX_BYTES = 10 * 1024 * 1024;

// El cliente puede mentir en Content-Type (el input file lo toma del
// navegador, no del contenido real); sin esto, subir un archivo declarado
// "image/svg+xml" o "text/html" con <script> adentro y servirlo despues
// desde este mismo dominio es XSS almacenado. Se valida contra los magic
// bytes reales del buffer, igual que en
// app/api/servicio-tecnico/ticket/adjuntos/route.ts.
function detectImageMime(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
  ) return "image/png";
  if (
    buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
    buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50
  ) return "image/webp";
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return "image/gif";
  return null;
}

// Ensure the new image storage columns exist (images live in MySQL so they survive deploys)
async function ensureImageColumns() {
  try {
    await query(`ALTER TABLE product_images ADD COLUMN image_data LONGBLOB NULL`);
  } catch (e: any) {
    if (!e.message?.includes("Duplicate column")) {
      console.error("ensureImageColumns(image_data):", e.message);
    }
  }
  try {
    await query(`ALTER TABLE product_images ADD COLUMN image_mime VARCHAR(100) NULL`);
  } catch (e: any) {
    if (!e.message?.includes("Duplicate column")) {
      console.error("ensureImageColumns(image_mime):", e.message);
    }
  }
}

// GET: List product images
export async function GET(request: NextRequest) {
  const auth = await requireRoles(request, ROLES_LECTURA);
  if (auth.error) return auth.error;

  try {
    await ensureImageColumns();
    await asegurarTablas(); // tipo, país y vigencia de cada flyer (lib/banco-imagenes/solicitudes.ts)

    const url = new URL(request.url);
    const search = url.searchParams.get("search") || "";
    const category = url.searchParams.get("category") || "";
    const page = parseInt(url.searchParams.get("page") || "1", 10);
    const limit = parseInt(url.searchParams.get("limit") || "24", 10);
    const offset = (page - 1) * limit;

    let where = "WHERE 1=1";
    const params: any[] = [];

    if (search) {
      where += " AND (pi.model LIKE ? OR pi.brand LIKE ? OR pi.product_code LIKE ? OR pi.category LIKE ?)";
      const s = `%${search}%`;
      params.push(s, s, s, s);
    }

    if (category) {
      where += " AND pi.category = ?";
      params.push(category);
    }

    // País: el vendedor ve los de su país (y los de los dos); los demás eligen.
    const rol = String(auth.payload?.role || "").toLowerCase().trim();
    const esVendedor = rol === "vendedor" || rol === "seller";
    const paisPedido = url.searchParams.get("pais");
    const pais = esVendedor ? paisDeCids(auth.payload?.cids) : esPais(paisPedido) ? paisPedido : null;
    if (pais) {
      where += " AND (pi.pais IS NULL OR pi.pais IN (?, 'AMBOS'))";
      params.push(pais);
    }
    const tipo = url.searchParams.get("tipo");
    if (tipo === "generico" || tipo === "promocional" || tipo === "marca") {
      where += " AND COALESCE(pi.tipo, 'generico') = ?";
      params.push(tipo);
    }
    // Una promoción vencida sale del banco (queda en el historial para quien administra).
    if (esVendedor || url.searchParams.get("vencidos") !== "1") {
      where += " AND NOT (pi.tipo = 'promocional' AND pi.vigente_hasta IS NOT NULL AND pi.vigente_hasta < CURDATE())";
    }

    const brand = url.searchParams.get("brand") || "";
    if (brand) {
      where += " AND pi.brand = ?";
      params.push(brand);
    }
    const precio = url.searchParams.get("precio");
    if (precio === "con") where += " AND pi.price > 0";
    if (precio === "sin") where += " AND (pi.price IS NULL OR pi.price <= 0)";

    const ORDENES: Record<string, string> = {
      new: "pi.created_at DESC",
      az: "pi.model ASC",
      pa: "(pi.price IS NULL OR pi.price <= 0), pi.price ASC",
      pd: "pi.price DESC",
    };
    const orden = ORDENES[url.searchParams.get("orden") || "new"] || ORDENES.new;

    const deSusMarcas = await filtroBancoGerente(auth.payload);
    if (deSusMarcas) {
      where += ` AND ${deSusMarcas.sql}`;
      params.push(...deSusMarcas.params);
    }

    const countResult = await query(
      `SELECT COUNT(*) as total FROM product_images pi ${where}`,
      params
    );
    const total = countResult.rows[0]?.total || 0;

    // Do NOT select image_data here (heavy). Point image_path to the serving endpoint.
    const result = await query(
      `SELECT pi.id, pi.odoo_product_id, pi.product_code, pi.model, pi.brand, pi.category, pi.price, pi.created_by, pi.created_at,
              COALESCE(pi.tipo, 'generico') AS tipo, COALESCE(pi.pais, 'AMBOS') AS pais, pi.titulo, pi.precio_promo,
              DATE_FORMAT(pi.vigente_desde, '%Y-%m-%d') AS vigente_desde, DATE_FORMAT(pi.vigente_hasta, '%Y-%m-%d') AS vigente_hasta,
              CONCAT('/api/adminleads/banco-imagenes/image/', pi.id) AS image_path
       FROM product_images pi ${where} ORDER BY ${orden}, pi.id DESC LIMIT ${limit} OFFSET ${offset}`,
      params
    );

    return NextResponse.json({
      success: true,
      images: result.rows,
      total,
      page,
      totalPages: Math.ceil(total / limit),
    });
  } catch (error: any) {
    console.error("Error GET banco-imagenes:", error.message);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

// POST: Save a new product image (stored in MySQL, survives deploys)
export async function POST(request: NextRequest) {
  const auth = await requireRoles(request, ROLES_ESCRITURA);
  if (auth.error) return auth.error;

  try {
    await ensureImageColumns();

    const formData = await request.formData();
    const odoo_product_id = formData.get("odoo_product_id") as string | null;
    const product_code = formData.get("product_code") as string | null;
    const model = formData.get("model") as string | null;
    const brand = formData.get("brand") as string | null;
    const category = formData.get("category") as string | null;
    const price = formData.get("price") as string | null;
    const image = formData.get("image") as File | null;
    const created_by = formData.get("created_by") as string | null;
    // Banco en los dos países: tipo, país, título (de marca) y promoción.
    const tipoForm = String(formData.get("tipo") || "generico");
    const tipo = tipoForm === "promocional" || tipoForm === "marca" ? tipoForm : "generico";
    const paisForm = String(formData.get("pais") || "");
    const pais = esPaisBanco(paisForm) ? paisForm : "AMBOS";
    const titulo = String(formData.get("titulo") || "").trim().slice(0, 255) || null;
    const promo = {
      precio: String(formData.get("precio_promo") || ""),
      desde: String(formData.get("vigente_desde") || "") || null,
      hasta: String(formData.get("vigente_hasta") || "") || null,
      condiciones: "",
    };
    if (tipo === "promocional") {
      const err = errorPromo(promo);
      if (err) return NextResponse.json({ error: err }, { status: 400 });
    }
    if (tipo === "marca" && !titulo) {
      return NextResponse.json({ error: "Ponle un título al flyer de marca" }, { status: 400 });
    }
    const itemId = Number(formData.get("solicitud_item_id")) || null;

    if (!image || image.size === 0) {
      return NextResponse.json(
        { error: "La imagen es obligatoria" },
        { status: 400 }
      );
    }

    if (image.size > MAX_BYTES) {
      return NextResponse.json(
        { error: `La imagen supera el maximo de ${MAX_BYTES / 1024 / 1024} MB` },
        { status: 400 }
      );
    }

    if (!created_by) {
      return NextResponse.json(
        { error: "created_by es obligatorio" },
        { status: 400 }
      );
    }

    const buffer = Buffer.from(await image.arrayBuffer());
    // Nunca image.type: eso lo declara el cliente y no dice nada del
    // contenido real del archivo.
    const mime = detectImageMime(buffer);
    if (!mime) {
      return NextResponse.json(
        { error: "El archivo no es una imagen valida (JPEG, PNG, WebP o GIF)" },
        { status: 400 }
      );
    }

    const insertResult = await query(
      `INSERT INTO product_images (odoo_product_id, product_code, model, brand, category, price, image_path, created_by, image_data, image_mime,
                                   tipo, pais, titulo, precio_promo, vigente_desde, vigente_hasta, solicitud_item_id)
       VALUES (?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        odoo_product_id || null,
        product_code || null,
        model || null,
        brand || null,
        category || null,
        price ? parseFloat(price) : 0,
        created_by,
        buffer,
        mime,
        tipo,
        pais,
        titulo,
        tipo === "promocional" ? promo.precio.trim().slice(0, 100) : null,
        tipo === "promocional" ? promo.desde : null,
        tipo === "promocional" ? promo.hasta : null,
        itemId,
      ]
    );

    const newId = (insertResult.rows as any)?.insertId;
    const imagePath = `/api/adminleads/banco-imagenes/image/${newId}`;

    if (newId) {
      await query(`UPDATE product_images SET image_path = ? WHERE id = ?`, [imagePath, newId]);
    }

    // Lo que los vendedores pedían de este producto queda hecho. Si falla, el
    // flyer igual quedó guardado: se ve en el log y el ítem sigue pendiente.
    let solicitudes = 0;
    if (newId) {
      try {
        // Subido desde «Por diseñar» para un ítem: ese ítem. Si no, un genérico
        // cierra lo que pedían de ese producto (un promocional o de marca no).
        const r = itemId
          ? await marcarItemConFlyer({ itemId, productImageId: Number(newId), usuario: created_by })
          : tipo === "generico"
            ? await marcarItemsHechos({
                productImageId: Number(newId),
                odooProductId: Number(odoo_product_id) || null,
                productCode: product_code,
                usuario: created_by,
              })
            : { conAvance: [], completadas: [] };
        avisarAvance(r, getPublicOrigin(request));
        solicitudes = r.conAvance.length + r.completadas.length;
      } catch (e: any) {
        console.error("banco-imagenes: no se marcaron las solicitudes:", e?.message);
      }
    }

    return NextResponse.json({ success: true, id: newId, image_path: imagePath, solicitudes }, { status: 201 });
  } catch (error: any) {
    console.error("Error POST banco-imagenes:", error.message);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

// DELETE: Remove a product image (DB row only — no disk involved)
export async function DELETE(request: NextRequest) {
  const auth = await requireRoles(request, ROLES_ESCRITURA);
  if (auth.error) return auth.error;

  try {
    const url = new URL(request.url);
    const id = url.searchParams.get("id");

    if (!id) {
      return NextResponse.json({ error: "Falta ID" }, { status: 400 });
    }

    await query(`DELETE FROM product_images WHERE id = ?`, [id]);

    // Lo que este flyer había completado vuelve a pendiente.
    try {
      await reabrirItems(Number(id), String(auth.payload?.name || ""));
    } catch (e: any) {
      console.error("banco-imagenes: no se reabrieron las solicitudes:", e?.message);
    }

    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error("Error DELETE banco-imagenes:", error.message);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
