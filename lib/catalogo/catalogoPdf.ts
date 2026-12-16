/**
 * El catálogo de productos en PDF para mandarle al cliente (A4 vertical, jsPDF): portada con el índice por
 * categoría, y por categoría tarjetas de 3 por fila con la foto, marca, nombre, código, precio y «Disponible».
 * Datos de `catalogoVentas.ts`; textos y orden de `catalogoTipos.ts`.
 */
import type { Asesor } from "./catalogoVentas";
import { formatoPrecio, nombreSinMarca, notaPrecios, textoDisponible, textoPdf, type GrupoCatalogo, type OpcionesCatalogo } from "./catalogoTipos";

type RGB = [number, number, number];
const AZUL: RGB = [15, 42, 95];
const AZUL_VIVO: RGB = [37, 99, 235];
const TINTA: RGB = [15, 23, 42];
const GRIS: RGB = [100, 116, 139];
const LINEA: RGB = [226, 232, 240];
const FONDO_FOTO: RGB = [248, 250, 252];
const VERDE: RGB = [4, 120, 87];
const VERDE_SUAVE: RGB = [220, 252, 231];

const A4 = { w: 595.28, h: 841.89 };
const M = 28;
const COLS = 3;
const GAP = 10;
const CARD_W = (A4.w - 2 * M - (COLS - 1) * GAP) / COLS;
const FOTO_H = 128;
const CARD_H = 222;
const TOPE = M + 34; // debajo de la cabecera
const PISO = A4.h - M - 26; // arriba del pie
const BANDA_H = 26;

export interface DatosPdf {
  sede: number;
  sedeNombre: string;
  /** dd/mm/aaaa */
  fecha: string;
  /** «diciembre de 2026» */
  mes: string;
  grupos: GrupoCatalogo[];
  fotos: Map<number, Buffer | null>;
  moneda: string;
  opciones: OpcionesCatalogo;
  asesor: Asesor;
  /** PNG del logo (780×170). */
  logo: Buffer | null;
  /** Qué se filtró, para la portada («Impresoras», «Marca EPSON», «Selección de 12 productos»). */
  filtro: string;
}

export async function pdfCatalogo(d: DatosPdf): Promise<Uint8Array> {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ unit: "pt", format: "a4", compress: true });
  const total = d.grupos.reduce((s, g) => s + g.productos.length, 0);
  const color = (c: RGB, que: "fill" | "text" | "draw") =>
    que === "fill" ? doc.setFillColor(...c) : que === "text" ? doc.setTextColor(...c) : doc.setDrawColor(...c);
  const t = (s: string) => textoPdf(s);
  const logo = d.logo ? new Uint8Array(d.logo) : null;

  /* ---------------- portada (el índice se escribe al final, cuando se saben las páginas) */
  color(AZUL, "fill");
  doc.rect(0, 0, A4.w, 410, "F");
  // Círculos de fondo, apenas más claros, recortados por la franja azul.
  doc.setFillColor(28, 58, 120);
  doc.circle(A4.w - 40, 40, 150, "F");
  doc.setFillColor(22, 50, 108);
  doc.circle(40, 420, 110, "F");
  doc.setFillColor(255, 255, 255);
  doc.rect(0, 410, A4.w, A4.h - 410, "F");

  if (logo) {
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(M, M + 6, 196, 54, 10, 10, "F");
    doc.addImage(logo, "PNG", M + 12, M + 13, 172, 37.5);
  }
  color([255, 255, 255], "text");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(36);
  doc.text(t("Catálogo de"), M, 190);
  doc.text(t("productos"), M, 232);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(14);
  doc.setTextColor(191, 219, 254);
  doc.text(t(`Sede ${d.sedeNombre} · ${d.mes}`), M, 266);
  doc.setFontSize(11);
  doc.setTextColor(226, 232, 240);
  doc.text(t(`${total.toLocaleString("es-VE")} productos disponibles${d.filtro ? ` · ${d.filtro}` : ""}`), M, 288);

  // Asesor
  const yA = 318;
  doc.setDrawColor(255, 255, 255);
  doc.setFillColor(255, 255, 255);
  doc.roundedRect(M, yA, A4.w - 2 * M, 64, 12, 12, "F");
  color(GRIS, "text");
  doc.setFontSize(8);
  doc.setFont("helvetica", "bold");
  doc.text(t("TU ASESOR DE VENTAS"), M + 18, yA + 20);
  color(TINTA, "text");
  doc.setFontSize(14);
  doc.text(t(d.asesor.nombre || "Equipo de Ventas SUPRICOM"), M + 18, yA + 39);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  color(GRIS, "text");
  doc.text(t([d.asesor.telefono, d.asesor.correo].filter(Boolean).join("   ·   ")), M + 18, yA + 54);

  const paginaIndice = 1;
  const yIndice = 450;

  /* ---------------- páginas de productos */
  const paginaDe: { categoria: string; n: number; pagina: number }[] = [];
  let y = 0;
  const nuevaPagina = () => {
    doc.addPage();
    y = TOPE;
  };

  for (const g of d.grupos) {
    // La banda de la categoría siempre con al menos una fila de tarjetas debajo.
    if (!y || y + BANDA_H + 8 + CARD_H > PISO) nuevaPagina();
    paginaDe.push({ categoria: g.categoria, n: g.productos.length, pagina: doc.getNumberOfPages() });
    color(AZUL, "fill");
    doc.roundedRect(M, y, A4.w - 2 * M, BANDA_H, 8, 8, "F");
    color(AZUL_VIVO, "fill");
    doc.roundedRect(M, y, 6, BANDA_H, 3, 3, "F");
    color([255, 255, 255], "text");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.text(t(g.categoria.toUpperCase()), M + 16, y + 17);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(191, 219, 254);
    doc.text(t(`${g.productos.length} ${g.productos.length === 1 ? "producto" : "productos"}`), A4.w - M - 12, y + 17, { align: "right" });
    y += BANDA_H + 10;

    for (let i = 0; i < g.productos.length; i += COLS) {
      if (y + CARD_H > PISO) nuevaPagina();
      g.productos.slice(i, i + COLS).forEach((p, j) => tarjeta(M + j * (CARD_W + GAP), y, p));
      y += CARD_H + GAP;
    }
    y += 6;
  }

  function tarjeta(x: number, y0: number, p: GrupoCatalogo["productos"][number]) {
    color(LINEA, "draw");
    doc.setLineWidth(0.8);
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(x, y0, CARD_W, CARD_H, 10, 10, "FD");
    // Foto
    color(FONDO_FOTO, "fill");
    doc.roundedRect(x + 6, y0 + 6, CARD_W - 12, FOTO_H, 8, 8, "F");
    const foto = d.fotos.get(p.id);
    const lado = FOTO_H - 12;
    if (foto) {
      doc.setFillColor(255, 255, 255);
      doc.roundedRect(x + (CARD_W - lado) / 2 - 2, y0 + 10, lado + 4, lado + 4, 6, 6, "F");
      doc.addImage(new Uint8Array(foto), "JPEG", x + (CARD_W - lado) / 2, y0 + 12, lado, lado, `f${p.id}`, "FAST");
    } else {
      color(GRIS, "text");
      doc.setFont("helvetica", "bold");
      doc.setFontSize(18);
      doc.text(t((p.marca || "SUPRICOM").slice(0, 12)), x + CARD_W / 2, y0 + 6 + FOTO_H / 2, { align: "center", baseline: "middle" });
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.5);
      doc.text(t("Imagen no disponible"), x + CARD_W / 2, y0 + 6 + FOTO_H / 2 + 16, { align: "center" });
    }
    let yy = y0 + 6 + FOTO_H + 14;
    const ancho = CARD_W - 18;
    // Marca
    color(AZUL_VIVO, "text");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.5);
    doc.text(t((p.marca || " ").toUpperCase()), x + 9, yy, { maxWidth: ancho });
    yy += 11;
    // Nombre (hasta 3 líneas)
    color(TINTA, "text");
    doc.setFontSize(8.5);
    let lineas = doc.splitTextToSize(t(nombreSinMarca(p.nombre, p.marca)), ancho) as string[];
    if (lineas.length > 3) {
      lineas = lineas.slice(0, 3);
      lineas[2] = lineas[2].replace(/\s*\S*$/, "") + "...";
    }
    doc.text(lineas, x + 9, yy, { lineHeightFactor: 1.2 });
    // Código
    color(GRIS, "text");
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    if (p.codigo) doc.text(t(`Cód. ${p.codigo}`), x + 9, y0 + CARD_H - 32, { maxWidth: ancho });
    // Precio y disponible
    const yb = y0 + CARD_H - 13;
    if (d.opciones.precios) {
      doc.setFont("helvetica", "bold");
      if (p.precio != null) {
        color(AZUL, "text");
        doc.setFontSize(13);
        doc.text(t(formatoPrecio(p.precio, d.moneda)), x + 9, yb);
      } else {
        color(GRIS, "text");
        doc.setFontSize(8.5);
        doc.text(t("Precio a consultar"), x + 9, yb);
      }
    }
    const disp = t(textoDisponible(p.disponible, d.opciones.cantidades));
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7);
    const w = doc.getTextWidth(disp) + 14;
    const xd = d.opciones.precios ? x + CARD_W - 9 - w : x + 9;
    color(VERDE_SUAVE, "fill");
    doc.roundedRect(xd, yb - 10, w, 14, 7, 7, "F");
    color(VERDE, "text");
    doc.text(disp, xd + 7, yb);
  }

  /* ---------------- índice en la portada */
  doc.setPage(paginaIndice);
  color(TINTA, "text");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.text(t("Contenido"), M, yIndice);
  color(AZUL_VIVO, "fill");
  doc.rect(M, yIndice + 6, 28, 2.5, "F");
  const filas = paginaDe;
  const porCol = Math.ceil(filas.length / 2);
  const altoFila = Math.min(18, (A4.h - M - 30 - 92 - 16 - (yIndice + 28)) / Math.max(1, porCol));
  const anchoCol = (A4.w - 2 * M - 24) / 2;
  doc.setFontSize(Math.min(10, altoFila * 0.62));
  filas.forEach((f, i) => {
    const col = i < porCol ? 0 : 1;
    const xi = M + col * (anchoCol + 24);
    const yi = yIndice + 28 + (i % porCol) * altoFila;
    doc.setFont("helvetica", "normal");
    color(TINTA, "text");
    const nombre = t(`${f.categoria}`);
    doc.text(nombre, xi, yi, { maxWidth: anchoCol - 70 });
    color(GRIS, "text");
    const derecha = t(`${f.n}  ·  pág. ${f.pagina}`);
    doc.text(derecha, xi + anchoCol, yi, { align: "right" });
    color(LINEA, "draw");
    doc.setLineWidth(0.5);
    doc.line(xi, yi + 5, xi + anchoCol, yi + 5);
    doc.link(xi, yi - 10, anchoCol, 14, { pageNumber: f.pagina });
  });

  /* ---------------- cómo hacer el pedido (abajo de la portada) */
  const yP = A4.h - M - 30 - 92;
  doc.setFillColor(239, 246, 255);
  doc.roundedRect(M, yP, A4.w - 2 * M, 92, 12, 12, "F");
  color(AZUL, "text");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.text(t("Cómo hacer tu pedido"), M + 18, yP + 24);
  const pasos = [
    "Elige los productos y anota su código.",
    "Envíale a tu asesor los códigos y las cantidades.",
    "Te enviamos la cotización y coordinamos la entrega.",
  ];
  const anchoPaso = (A4.w - 2 * M - 36) / 3;
  pasos.forEach((p, i) => {
    const xp = M + 18 + i * anchoPaso;
    color(AZUL_VIVO, "fill");
    doc.circle(xp + 9, yP + 50, 9, "F");
    color([255, 255, 255], "text");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.text(String(i + 1), xp + 9, yP + 53.5, { align: "center" });
    color(TINTA, "text");
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.text(doc.splitTextToSize(t(p), anchoPaso - 34) as string[], xp + 24, yP + 47);
  });

  /* ---------------- cabecera y pie de cada página */
  const paginas = doc.getNumberOfPages();
  const nota = t(notaPrecios(d.sede, d.fecha));
  for (let n = 1; n <= paginas; n++) {
    doc.setPage(n);
    if (n > 1) {
      if (logo) doc.addImage(logo, "PNG", M, M - 4, 96, 21);
      color(GRIS, "text");
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8.5);
      doc.text(t(`Catálogo de productos · Sede ${d.sedeNombre} · ${d.fecha}`), A4.w - M, M + 10, { align: "right" });
      color(LINEA, "draw");
      doc.setLineWidth(0.8);
      doc.line(M, M + 22, A4.w - M, M + 22);
    }
    color(LINEA, "draw");
    doc.setLineWidth(0.5);
    doc.line(M, A4.h - M - 14, A4.w - M, A4.h - M - 14);
    color(GRIS, "text");
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.text(nota, M, A4.h - M, { maxWidth: A4.w - 2 * M - 70 });
    doc.setFont("helvetica", "bold");
    doc.text(t(`Página ${n} de ${paginas}`), A4.w - M, A4.h - M, { align: "right" });
  }

  return new Uint8Array(doc.output("arraybuffer"));
}
