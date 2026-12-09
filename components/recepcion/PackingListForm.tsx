"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Container,
  FileSpreadsheet,
  FileText,
  FileUp,
  Loader2,
  Package,
  Plus,
  Send,
  ShoppingCart,
  Trash2,
  X,
  type LucideIcon,
} from "lucide-react";
import { useAuthStore } from "@/lib/stores/auth.store";
import { cn } from "@/lib/utils";
import {
  SEDES_PACKING_LIST,
  SUCURSALES,
  separarPrecintos,
  sucursalPackingList,
  FACTURA_ESPECIAL_SIN_NUMERO,
} from "@/lib/recepcion/flujo";
import { leerExcel } from "@/lib/recepcion/leerExcel";
import { porBulto, type Conversion } from "@/lib/recepcion/unidades";
import { puedeRepartirse } from "@/lib/recepcion/repartoSedes";
import {
  diferenciasSku,
  lineasSinRenglon,
  normalizarSku,
  type DiferenciaSku,
  type EnOtraOc,
  type LineaOc,
} from "@/lib/recepcion/skuOc";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  PageHeader,
  Card,
  BotonPrimario,
  BotonSecundario,
  inputClases,
  labelClases,
} from "@/components/seguridad/mercancia-ui";

/**
 * Compras carga el packing list (antes lo mandaba por correo a Almacen), en
 * cinco pasos para que se entienda que va primero:
 *
 *  1. Orden de compra de Odoo (obligatoria): contra ella se cruzan los SKU.
 *  2. El archivo del packing list (Excel en la pantalla, PDF o foto con IA):
 *     llena solo el numero, el proveedor, los contenedores y los productos.
 *  3. Contenedores y precintos.
 *  4. Productos: tienen que traer los SKU de la OC (lib/recepcion/skuOc.ts).
 *  5. Revisar y enviar a Almacen.
 *
 * Se avanza con «Siguiente» cuando el paso esta completo; los pasos ya
 * completos se abren desde la barra de arriba. El archivo original se adjunta
 * igual, para que Almacen lo pueda abrir.
 */

/** Cuanto trae cada contenedor de un renglon, cuando el packing list lo dice. */
type Reparto = Array<{ contenedor: string; cantidad: number }>;
type Renglon = {
  codigo: string;
  producto: string;
  cantidad_esperada: string;
  cajas_esperadas: string;
  // Lo lee la IA del PDF; se pierde si se cambia la cantidad a mano (ya no suma).
  reparto?: Reparto | null;
  // Factura Especial de Caracas (compra directa; INV1062 en POSITION): esas
  // unidades no se reciben aca. null = no marcado; "" = marcado sin numero.
  factura_aparte?: string | null;
  // Cuantas unidades del renglon son de esa factura.
  cantidad_aparte?: string;
  // Papel que el packing list traia en hojas o resmas y se paso a bultos.
  // Solo se muestra: se pierde, igual, si se cambia la cantidad a mano.
  conversion?: Conversion | null;
};
/** OC de Odoo que espera mercancia (lib/recepcion/odoo.ts). */
type OcOdoo = { id: number; nombre: string; proveedor: string; parcial: boolean };

const PASOS = ["oc", "archivo", "contenedores", "productos", "revisar"] as const;
type Paso = (typeof PASOS)[number];
const ICONO_PASO: Record<Paso, LucideIcon> = {
  oc: ShoppingCart,
  archivo: FileUp,
  contenedores: Container,
  productos: Package,
  revisar: ClipboardCheck,
};

const vacio = (): Renglon => ({ codigo: "", producto: "", cantidad_esperada: "", cajas_esperadas: "" });

// Un contenedor puede tener varios precintos: se escriben separados por coma
// o por espacio (el SEAL NUMBER del packing list suele venir asi:
// "FX44502691 003561" son dos precintos).
type ContenedorForm = { numero: string; precintos: string };
const contVacio = (): ContenedorForm => ({ numero: "", precintos: "" });

function hoyMas(dias: number) {
  const d = new Date(Date.now() + dias * 86400000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export default function PackingListForm({ base, id }: { base: string; id?: string }) {
  const t = useTranslations("recepcion");
  const tRs = useTranslations("recepcion.reparto_sedes");
  const router = useRouter();
  const { user } = useAuthStore();
  const editando = !!id;

  // Packing list: Valencia (Compras de Valencia y Caracas; lo de Caracas llega
  // con factura) o Panama (su Compras). Solo el SuperAdmin elige entre las dos.
  const esSuperAdmin = String((user as any)?.role || "").toLowerCase().trim() === "superadmin";
  const [cids, setCids] = useState<number>(sucursalPackingList((user as any)?.cids));
  const [proveedor, setProveedor] = useState("");
  const [referencia, setReferencia] = useState("");
  const [contenedores, setContenedores] = useState<ContenedorForm[]>([contVacio()]);
  const [fecha, setFecha] = useState(hoyMas(7));
  // Orden del panel de antes (cuando de ahi se tomaban los renglones): al
  // editar se conserva tal cual.
  const [ordenId, setOrdenId] = useState<number | "">("");
  const [ocRef, setOcRef] = useState("");
  // OC de Odoo donde se carga lo contado al cerrar.
  const [ocOdoo, setOcOdoo] = useState<number | "">("");
  const [ocsOdoo, setOcsOdoo] = useState<OcOdoo[] | null>(null);
  // Productos de esa OC: los SKU del packing list tienen que ser los suyos
  // (lib/recepcion/skuOc.ts). null = cargando o sin OC.
  const [lineasOc, setLineasOc] = useState<LineaOc[] | null>(null);
  const [errorLineas, setErrorLineas] = useState<string | null>(null);
  // Al leer el archivo o elegir la OC se cruzan los SKU y, si hay distintos,
  // se abre la alerta (cuando ya estan los productos de la OC).
  const [revisarSkus, setRevisarSkus] = useState(false);
  const [alertaSkus, setAlertaSkus] = useState(false);
  // SKU de la OC elegido para cada renglon distinto (por su posicion).
  const [elecciones, setElecciones] = useState<Record<number, string>>({});
  // En que otras OC de la sucursal estan los SKU que no estan en la elegida
  // (por codigo). null = no se busco todavia.
  const [otrasOcs, setOtrasOcs] = useState<Record<string, EnOtraOc[]> | null>(null);
  const [buscandoOtras, setBuscandoOtras] = useState(false);
  const [observaciones, setObservaciones] = useState("");
  const [renglones, setRenglones] = useState<Renglon[]>([vacio()]);
  const [archivos, setArchivos] = useState<File[]>([]);
  const [existentes, setExistentes] = useState<Array<{ id: number; nombre: string | null; mime: string }>>([]);
  // Reparto entre sedes (Valencia/Caracas). Al crear arranca apagado: lo
  // decide Compras. Al editar se lee el estado guardado; si no se pudo leer
  // (repartoConocido = false) no se manda, para no apagarlo por error.
  const [repartirSedes, setRepartirSedes] = useState(false);
  const [repartoConocido, setRepartoConocido] = useState(!editando);
  const casillaTocada = useRef(false);
  // Se guardo, pero el reparto entre sedes no se pudo calcular: se avisa y se
  // ofrece ir al detalle (ahi se reintenta) en vez de navegar sin decir nada.
  const [guardadoConError, setGuardadoConError] = useState<{ id: number; error: string } | null>(null);
  const repartible = puedeRepartirse(cids);

  const [aviso, setAviso] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [cargando, setCargando] = useState(editando);
  const [leyendo, setLeyendo] = useState(false);
  const inputArchivo = useRef<HTMLInputElement>(null);
  // Paso del asistente (indice de PASOS) y si se esta arrastrando un archivo.
  const [paso, setPaso] = useState(editando ? PASOS.length - 1 : 0);
  const [arrastrando, setArrastrando] = useState(false);

  // Edicion: se carga lo que hay.
  useEffect(() => {
    if (!id) return;
    (async () => {
      try {
        const res = await fetch(`/api/recepcion/${id}`);
        const j = await res.json();
        if (!res.ok) throw new Error(j.error);
        const r = j.recepcion;
        setCids(Number(r.cids));
        setProveedor(r.proveedor || "");
        setReferencia(r.referencia || "");
        setContenedores(
          (j.contenedores || []).length
            ? j.contenedores.map((c: any) => ({
                numero: c.numero || "",
                precintos: (c.precintos_esperados || []).join(", "),
              }))
            : [contVacio()],
        );
        setFecha(r.fecha_estimada ? String(r.fecha_estimada).slice(0, 10) : "");
        setOrdenId(r.purchase_order_id || "");
        setOcRef(r.oc_referencia || "");
        setOcOdoo(r.odoo_purchase_order_id ? Number(r.odoo_purchase_order_id) : "");
        setObservaciones(r.observaciones || "");
        const numeroDe = new Map<number, string>((j.contenedores || []).map((c: any) => [Number(c.id), c.numero]));
        setRenglones(
          (j.items || []).map((i: any) => {
            const reparto: Reparto = (i.conteo || [])
              .filter((f: any) => f.cantidad_esperada !== null && numeroDe.has(Number(f.contenedor_id)))
              .map((f: any) => ({ contenedor: numeroDe.get(Number(f.contenedor_id))!, cantidad: Number(f.cantidad_esperada) }));
            return {
              codigo: i.codigo || "",
              producto: i.producto,
              cantidad_esperada: String(Number(i.cantidad_esperada)),
              cajas_esperadas: i.cajas_esperadas === null ? "" : String(i.cajas_esperadas),
              reparto: reparto.length ? reparto : null,
              factura_aparte: i.factura_aparte ?? null,
              // Sin cantidad guardada, era todo el renglon.
              cantidad_aparte:
                i.cantidad_aparte != null
                  ? String(Number(i.cantidad_aparte))
                  : i.factura_aparte
                    ? String(Number(i.cantidad_esperada))
                    : "",
            };
          }),
        );
        setExistentes((j.archivos || []).filter((a: any) => a.tipo === "packing_list"));
      } catch (e: any) {
        setError(e?.message || t("error"));
      } finally {
        setCargando(false);
      }
    })();
  }, [id, t]);

  // Edicion: si el packing list ya se reparte entre sedes.
  useEffect(() => {
    if (!id) return;
    (async () => {
      try {
        const res = await fetch(`/api/recepcion/${id}/reparto-sedes`);
        if (!res.ok) return;
        const j = await res.json();
        if (!j?.success) return;
        // Si ya la tocaron mientras cargaba, vale lo que eligieron.
        if (!casillaTocada.current) setRepartirSedes(!!j.reparto?.cabecera?.activo);
        setRepartoConocido(true);
      } catch {
        // Sin dato: la casilla queda sin tocar y no se manda.
      }
    })();
  }, [id]);

  // OC de Odoo de la sucursal que esperan mercancia.
  useEffect(() => {
    setOcsOdoo(null);
    (async () => {
      try {
        const res = await fetch(`/api/recepcion/odoo/ocs?cids=${cids}`);
        setOcsOdoo(res.ok ? (await res.json()).ocs || [] : []);
      } catch {
        setOcsOdoo([]);
      }
    })();
  }, [cids]);

  // Productos de la OC de Odoo elegida, para cruzar los SKU.
  useEffect(() => {
    setLineasOc(null);
    setErrorLineas(null);
    if (ocOdoo === "") return;
    let vigente = true;
    (async () => {
      try {
        const res = await fetch(`/api/recepcion/odoo/ocs/${ocOdoo}?cids=${cids}`);
        const j = await res.json().catch(() => ({}));
        if (!vigente) return;
        if (!res.ok) throw new Error(j.error);
        setLineasOc(j.lineas || []);
      } catch (e: any) {
        if (vigente) setErrorLineas(e?.message || t("sku_oc_error"));
      }
    })();
    return () => {
      vigente = false;
    };
  }, [ocOdoo, cids, t]);

  const hayRenglones = renglones.some((r) => r.producto.trim() || r.cantidad_esperada);
  const confirmarReemplazo = () => !hayRenglones || window.confirm(t("excel_reemplazo"));

  const importarExcel = async (archivo: File) => {
    setError(null);
    setAviso(null);
    if (!confirmarReemplazo()) return;
    try {
      const leidos = await leerExcel(archivo);
      if (leidos.length === 0) {
        setError(t("excel_error"));
        return;
      }
      setRenglones(
        leidos.map((l) => ({
          codigo: l.codigo,
          producto: l.producto,
          cantidad_esperada: String(l.cantidad_esperada),
          cajas_esperadas: l.cajas_esperadas === null ? "" : String(l.cajas_esperadas),
          conversion: l.conversion,
          factura_aparte: l.factura_aparte,
          // El Excel marca el renglon entero (columna POSITION).
          cantidad_aparte: l.factura_aparte ? String(l.cantidad_esperada) : "",
        })),
      );
      setAviso(t("excel_leido", { count: leidos.length }));
      setRevisarSkus(true);
      // El Excel es tambien el packing list original: se adjunta solo.
      setArchivos((p) => (p.some((f) => f.name === archivo.name) ? p : [...p, archivo]));
    } catch {
      setError(t("excel_error"));
    }
  };

  const esExcel = (f: File) => /\.(xlsx|xls)$/i.test(f.name);

  /**
   * Lee un PDF o una foto del packing list con IA y llena lo que encuentra.
   * Solo completa proveedor, referencia y contenedor si estan vacios: manda
   * lo que ya escribio Compras. Los renglones si los reemplaza (con aviso).
   */
  const leerDocumento = async (archivo: File) => {
    setError(null);
    setAviso(null);
    if (!confirmarReemplazo()) return;
    setLeyendo(true);
    try {
      const fd = new FormData();
      fd.append("archivo", archivo, archivo.name);
      const r = await fetch("/api/recepcion/leer-documento", { method: "POST", body: fd });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.success) {
        setError(j.error || t("documento_error"));
        return;
      }
      const d = j.datos || {};
      if (!proveedor.trim() && d.proveedor) setProveedor(d.proveedor);
      if (!referencia.trim() && d.referencia) setReferencia(d.referencia);
      // Todos los contenedores del documento: los que Compras ya escribio se
      // quedan (si les faltaba el precinto, se completa) y se suman los demas.
      const leidos: Array<{ numero: string; precintos: string[] }> = d.contenedores || [];
      if (leidos.length) {
        setContenedores((prev) => {
          const llenos = prev.filter((c) => c.numero.trim() || c.precintos.trim());
          const sinEspacios = (v: string) => v.toUpperCase().replace(/[\s-]+/g, "");
          const out = llenos.map((c) => {
            const igual = leidos.find((l) => sinEspacios(l.numero) === sinEspacios(c.numero));
            return igual && !c.precintos.trim() ? { ...c, precintos: igual.precintos.join(", ") } : c;
          });
          for (const l of leidos) {
            if (out.some((c) => sinEspacios(c.numero) === sinEspacios(l.numero))) continue;
            out.push({ numero: l.numero, precintos: l.precintos.join(", ") });
          }
          return out.length ? out : [contVacio()];
        });
      }
      if ((d.renglones || []).length === 0) {
        setError(t("documento_sin_renglones"));
        return;
      }
      setRenglones(
        d.renglones.map((l: any) => ({
          codigo: l.codigo || "",
          producto: l.producto,
          cantidad_esperada: String(l.cantidad_esperada),
          cajas_esperadas: l.cajas_esperadas === null ? "" : String(l.cajas_esperadas),
          reparto: Array.isArray(l.reparto) && l.reparto.length ? l.reparto : null,
          conversion: l.conversion || null,
          factura_aparte: l.factura_aparte || null,
          cantidad_aparte: l.factura_aparte ? String(l.cantidad_esperada) : "",
        })),
      );
      setAviso(t("documento_leido", { count: d.renglones.length, contenedores: leidos.length }));
      setRevisarSkus(true);
    } catch {
      setError(t("documento_error"));
    } finally {
      setLeyendo(false);
    }
  };

  const cambiar = (i: number, campo: Exclude<keyof Renglon, "reparto" | "conversion">, v: string) =>
    setRenglones((p) =>
      p.map((r, n) =>
        n === i
          ? // Otra cantidad ya no suma lo que dice cada contenedor: se descarta.
            { ...r, [campo]: v, ...(campo === "cantidad_esperada" ? { reparto: null, conversion: null } : {}) }
          : r,
      ),
    );

  // Factura Especial de Caracas: al marcarla propone todo el renglon.
  const marcarEspecial = (i: number, marcada: boolean) =>
    setRenglones((p) =>
      p.map((r, n) =>
        n !== i
          ? r
          : marcada
            ? { ...r, factura_aparte: r.factura_aparte ?? "", cantidad_aparte: r.cantidad_aparte || r.cantidad_esperada }
            : { ...r, factura_aparte: null, cantidad_aparte: "" },
      ),
    );
  const cambiarEspecial = (i: number, campo: "factura_aparte" | "cantidad_aparte", v: string) =>
    setRenglones((p) => p.map((r, n) => (n === i ? { ...r, [campo]: v } : r)));
  // Marcada sin cantidad valida (0, vacia o mas que el renglon).
  const especialMal = (r: Renglon) =>
    r.factura_aparte != null &&
    !(Number(r.cantidad_aparte) > 0 && Number(r.cantidad_aparte) <= Number(r.cantidad_esperada || 0));

  const cambiarCont = (i: number, campo: keyof ContenedorForm, v: string) =>
    setContenedores((p) => p.map((c, n) => (n === i ? { ...c, [campo]: v } : c)));

  const contLimpios = contenedores.filter((c) => c.numero.trim() || c.precintos.trim());
  const numeros = contLimpios.map((c) => c.numero.trim());
  const contenedoresOk =
    contLimpios.length > 0 &&
    numeros.every(Boolean) &&
    new Set(numeros).size === numeros.length;

  const limpios = renglones.filter((r) => r.producto.trim() || r.cantidad_esperada.trim());

  // Renglones cuyo SKU no es el de la OC (indice = posicion en `renglones`).
  // Uno que va entero en la Factura Especial no se carga en Odoo: no cuenta.
  const diferencias: DiferenciaSku[] = useMemo(() => {
    if (!lineasOc) return [];
    const conIndice = renglones
      .map((r, i) => ({ r, i }))
      .filter(({ r }) => r.producto.trim() || r.cantidad_esperada.trim());
    const especialEntero = (r: Renglon) =>
      r.factura_aparte != null &&
      Number(r.cantidad_aparte) > 0 &&
      Number(r.cantidad_aparte) >= Number(r.cantidad_esperada || 0);
    return diferenciasSku(
      conIndice.map(({ r }) => ({ codigo: r.codigo, producto: r.producto, especial: especialEntero(r) })),
      lineasOc,
    ).map((d) => ({ ...d, indice: conIndice[d.indice].i }));
  }, [renglones, lineasOc]);
  const distintos = new Set(diferencias.map((d) => d.indice));
  const opcionesOc = (lineasOc || []).filter((l) => normalizarSku(l.codigo));

  const abrirAlertaSkus = () => {
    setElecciones(Object.fromEntries(diferencias.filter((d) => d.propuesta).map((d) => [d.indice, d.propuesta!])));
    setAlertaSkus(true);
  };

  // Con la alerta abierta: los SKU sin propuesta se buscan en las otras OC de
  // la sucursal, para decir donde estan (otra orden, ya recibida, etc.).
  const codigosSinPropuesta = diferencias
    .filter((d) => !d.propuesta && d.codigo)
    .map((d) => d.codigo)
    .sort()
    .join("\n");
  useEffect(() => {
    if (!alertaSkus || ocOdoo === "" || !codigosSinPropuesta) return;
    let vivo = true;
    setBuscandoOtras(true);
    const codigos = encodeURIComponent(JSON.stringify(codigosSinPropuesta.split("\n")));
    fetch(`/api/recepcion/odoo/ocs/${ocOdoo}/otras?cids=${cids}&codigos=${codigos}`)
      .then((r) => r.json().then((j) => (r.ok ? j.otras || {} : {})))
      .catch(() => ({}))
      .then((otras) => {
        if (!vivo) return;
        setOtrasOcs(otras);
        setBuscandoOtras(false);
      });
    return () => {
      vivo = false;
    };
  }, [alertaSkus, ocOdoo, cids, codigosSinPropuesta]);

  // Despues de leer el archivo o de elegir la OC, cuando ya estan los
  // productos de la OC: si hay SKU distintos, la alerta.
  useEffect(() => {
    if (!revisarSkus) return;
    if (ocOdoo === "" || errorLineas) {
      setRevisarSkus(false);
      return;
    }
    if (!lineasOc) return;
    setRevisarSkus(false);
    if (diferencias.length) abrirAlertaSkus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revisarSkus, lineasOc, errorLineas, ocOdoo, diferencias]);

  const usarSkusOc = () => {
    setRenglones((p) => p.map((r, i) => (elecciones[i] ? { ...r, codigo: elecciones[i] } : r)));
    setAlertaSkus(false);
  };
  // Lo que falta en cada paso (el ultimo, revisar, no pide nada propio).
  const renglonesOk = limpios.every(
    (r) => r.producto.trim() && r.cantidad_esperada.trim() !== "" && Number(r.cantidad_esperada) >= 0,
  );
  const faltaOc: string[] = [];
  if (ocOdoo === "") faltaOc.push(t("falta_pl_oc"));
  else if (errorLineas) faltaOc.push(t("falta_pl_oc_error"));
  else if (lineasOc === null) faltaOc.push(t("falta_pl_oc_cargando"));
  const faltaArchivo: string[] = [];
  if (!referencia.trim()) faltaArchivo.push(t("falta_pl_referencia"));
  if (!proveedor.trim()) faltaArchivo.push(t("falta_pl_proveedor"));
  const faltaContenedores: string[] = contenedoresOk ? [] : [t("falta_pl_contenedor")];
  const faltaProductos: string[] = [];
  if (limpios.length === 0) faltaProductos.push(t("falta_pl_renglones"));
  else if (!renglonesOk) faltaProductos.push(t("falta_pl_renglon_incompleto"));
  if (limpios.some(especialMal)) faltaProductos.push(t("falta_pl_especial"));
  if (diferencias.length) faltaProductos.push(t("falta_pl_sku", { count: diferencias.length }));
  const faltas: string[][] = [faltaOc, faltaArchivo, faltaContenedores, faltaProductos, []];
  const faltaParaGuardar = faltas.flat();
  const listo = faltaParaGuardar.length === 0;
  // Un paso se abre si los anteriores estan completos.
  const primeroIncompleto = faltas.findIndex((f) => f.length > 0);
  const alcanzable = (i: number) => primeroIncompleto === -1 || i <= primeroIncompleto;
  const ir = (i: number) => {
    setPaso(Math.max(0, Math.min(PASOS.length - 1, i)));
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  /** Archivos del packing list (elegidos o soltados): se adjuntan y el primero se lee. */
  const recibirArchivos = (fs: File[]) => {
    const validos = fs.filter((f) => /\.(pdf|xlsx|xls)$/i.test(f.name) || f.type.startsWith("image/"));
    if (!validos.length) return;
    setArchivos((p) => [...p, ...validos.filter((f) => !p.some((x) => x.name === f.name))]);
    const paraLeer = validos[0];
    if (esExcel(paraLeer)) void importarExcel(paraLeer);
    else void leerDocumento(paraLeer);
  };

  const guardar = async () => {
    setError(null);
    setGuardando(true);
    try {
      const res = await fetch(editando ? `/api/recepcion/${id}` : "/api/recepcion", {
        method: editando ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          cids,
          proveedor,
          referencia,
          contenedores: contLimpios.map((c) => ({
            numero: c.numero.trim(),
            precintos_esperados: separarPrecintos(c.precintos),
          })),
          fecha_estimada: fecha || null,
          purchase_order_id: ordenId || null,
          oc_referencia: ocRef || null,
          odoo_purchase_order_id: ocOdoo || null,
          observaciones,
          // Solo Valencia/Caracas y solo si se sabe lo que hay (undefined = no tocar).
          repartir_sedes: repartible && repartoConocido ? repartirSedes : undefined,
          items: limpios.map((r) => ({
            codigo: r.codigo,
            producto: r.producto,
            cantidad_esperada: Number(r.cantidad_esperada),
            cajas_esperadas: r.cajas_esperadas === "" ? null : Number(r.cajas_esperadas),
            reparto: r.reparto || null,
            factura_aparte: r.factura_aparte != null ? r.factura_aparte.trim() || FACTURA_ESPECIAL_SIN_NUMERO : null,
            cantidad_aparte: r.factura_aparte != null && r.cantidad_aparte ? Number(r.cantidad_aparte) : null,
          })),
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || t("error"));
      const recepcionId = editando ? Number(id) : j.id;

      // Archivos del packing list: despues de crear, que ya hay a donde colgarlos.
      for (const f of archivos) {
        const fd = new FormData();
        fd.append("tipo", "packing_list");
        fd.append("archivo", f, f.name);
        const r = await fetch(`/api/recepcion/${recepcionId}/archivos`, { method: "POST", body: fd });
        if (!r.ok) {
          const e = await r.json().catch(() => ({}));
          throw new Error(`${f.name}: ${e.error || t("error")}`);
        }
      }
      if (j.reparto_sedes_error) {
        // El packing list quedo guardado: no se vuelve a guardar (crearia otro).
        setGuardadoConError({ id: Number(recepcionId), error: String(j.reparto_sedes_error) });
        setGuardando(false);
        return;
      }
      router.push(`${base}/${recepcionId}`);
    } catch (e: any) {
      setError(e?.message || t("error"));
      setGuardando(false);
    }
  };

  const quitarExistente = async (archivoId: number) => {
    const r = await fetch(`/api/recepcion/${id}/archivos/${archivoId}`, { method: "DELETE" });
    if (r.ok) setExistentes((p) => p.filter((a) => a.id !== archivoId));
  };

  if (cargando) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-slate-300">
        <Loader2 className="w-5 h-5 animate-spin" />
      </div>
    );
  }

  const ocElegida = ocsOdoo?.find((o) => o.id === ocOdoo) || null;
  const nombreOc = ocElegida?.nombre || (ocOdoo !== "" ? `#${ocOdoo}` : "");
  const sinRenglon = lineasOc ? lineasSinRenglon(limpios.map((r) => ({ codigo: r.codigo, producto: r.producto })), lineasOc) : [];
  const ultimo = PASOS.length - 1;
  const faltaAqui = paso === ultimo ? faltaParaGuardar : faltas[paso];

  return (
    <div className="min-h-screen bg-slate-50 font-sans">
      <PageHeader titulo={editando ? t("editar") : t("nuevo")} volverA={editando ? `${base}/${id}` : base} />

      <main className="max-w-4xl mx-auto px-4 sm:px-6 pt-6 space-y-4">
        {/* Avance: cada paso se puede abrir si los anteriores estan completos. */}
        <nav aria-label={t("paso_de", { n: paso + 1, total: PASOS.length })} className="bg-white border border-slate-200/80 rounded-2xl px-3 py-4 sm:px-5">
          <ol className="flex items-start">
            {PASOS.map((p, i) => {
              const actual = i === paso;
              const completo = i !== ultimo && faltas[i].length === 0;
              const puede = alcanzable(i);
              const Icono = ICONO_PASO[p];
              return (
                <li key={p} className="flex-1 flex flex-col items-center relative min-w-0">
                  {i > 0 && (
                    <span
                      aria-hidden
                      className={cn(
                        "absolute top-[18px] right-1/2 w-full h-0.5 -z-0",
                        alcanzable(i) && faltas[i - 1].length === 0 ? "bg-emerald-300" : "bg-slate-200",
                      )}
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => puede && ir(i)}
                    disabled={!puede}
                    aria-current={actual ? "step" : undefined}
                    className={cn(
                      "relative z-10 w-9 h-9 rounded-full flex items-center justify-center text-[13px] font-semibold border-2 transition-colors",
                      actual
                        ? "border-[color:var(--portal-primary,#741DFE)] bg-[color:var(--portal-primary,#741DFE)] text-white shadow-[0_0_0_4px_rgba(116,29,254,0.12)]"
                        : completo
                          ? "border-emerald-500 bg-emerald-500 text-white"
                          : puede
                            ? "border-slate-300 bg-white text-slate-600 hover:border-slate-400"
                            : "border-slate-200 bg-white text-slate-300 cursor-not-allowed",
                    )}
                  >
                    {completo && !actual ? <Check className="w-4 h-4" /> : <Icono className="w-4 h-4" />}
                  </button>
                  <span
                    className={cn(
                      "hidden sm:block mt-2 px-1 text-center text-[12px] leading-tight",
                      actual ? "font-semibold text-slate-900" : puede ? "text-slate-600" : "text-slate-400",
                    )}
                  >
                    {t(`paso_${p}`)}
                  </span>
                </li>
              );
            })}
          </ol>
          <p className="sm:hidden mt-3 text-center text-[12px] text-slate-500">
            {t("paso_de", { n: paso + 1, total: PASOS.length })} · <span className="font-semibold text-slate-800">{t(`paso_${PASOS[paso]}`)}</span>
          </p>
        </nav>

        {/* 1. Orden de compra */}
        {PASOS[paso] === "oc" && (
          <Card className="space-y-5">
            <EncabezadoPaso n={1} titulo={t("paso_oc")} ayuda={t("paso_oc_ayuda")} />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className={labelClases}>{t("sucursal")} *</label>
                {esSuperAdmin ? (
                  <select
                    value={cids}
                    onChange={(e) => {
                      setCids(Number(e.target.value));
                      // La OC es de la sucursal: con otra, hay que volver a elegirla.
                      setOcOdoo("");
                    }}
                    className={inputClases}
                  >
                    {/* Uno viejo de otra sucursal (Caracas) se deja a la vista. */}
                    {SUCURSALES.filter((s) => SEDES_PACKING_LIST.includes(s.cids) || s.cids === cids).map((s) => (
                      <option key={s.cids} value={s.cids}>
                        {s.nombre}
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className={cn(inputClases, "flex items-center bg-slate-50 text-slate-700")}>
                    {SUCURSALES.find((s) => s.cids === cids)?.nombre}
                  </div>
                )}
                <p className="mt-1.5 text-xs text-slate-500">{t("sucursal_pl_ayuda")}</p>
              </div>
              <div>
                <label className={labelClases}>{t("fecha_estimada")}</label>
                <input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} className={inputClases} />
              </div>
            </div>
            <div>
              <label className={labelClases}>{t("oc_odoo")} *</label>
              <select
                value={ocOdoo}
                onChange={(e) => {
                  const nueva = e.target.value ? Number(e.target.value) : "";
                  setOcOdoo(nueva);
                  setRevisarSkus(true);
                  // El proveedor de la OC, si todavia no se escribio uno.
                  const oc = ocsOdoo?.find((o) => o.id === nueva);
                  if (oc && !proveedor.trim()) setProveedor(oc.proveedor);
                }}
                className={cn(inputClases, "h-12 text-[15px]", ocOdoo === "" && ocsOdoo !== null && "border-amber-300 bg-amber-50/40")}
                disabled={ocsOdoo === null}
              >
                <option value="">{ocsOdoo === null ? t("oc_odoo_cargando") : t("oc_odoo_elegir")}</option>
                {/* La elegida antes puede ya no estar pendiente: se deja a la vista. */}
                {ocOdoo !== "" && ocsOdoo && !ocsOdoo.some((o) => o.id === ocOdoo) && <option value={ocOdoo}>#{ocOdoo}</option>}
                {(ocsOdoo || []).map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.nombre} — {o.proveedor}
                    {o.parcial ? ` (${t("oc_odoo_parcial")})` : ""}
                  </option>
                ))}
              </select>
              <p className="mt-1.5 text-xs text-slate-500">{t("oc_odoo_ayuda")}</p>
              {ocsOdoo !== null && ocsOdoo.length === 0 && <p className="mt-1.5 text-xs text-amber-700">{t("oc_odoo_vacia")}</p>}
            </div>

            {ocOdoo !== "" && (
              <div
                className={cn(
                  "flex items-start gap-3 rounded-xl border px-4 py-3",
                  errorLineas ? "border-red-200 bg-red-50" : "border-violet-100 bg-violet-50/50",
                )}
              >
                <span className="w-9 h-9 shrink-0 rounded-lg bg-white flex items-center justify-center text-[color:var(--portal-primary,#741DFE)]">
                  <ShoppingCart className="w-[18px] h-[18px]" />
                </span>
                <div className="min-w-0 text-sm">
                  <p className="font-semibold text-slate-900 truncate">
                    {nombreOc}
                    {ocElegida && <span className="font-normal text-slate-500"> · {ocElegida.proveedor}</span>}
                  </p>
                  {errorLineas ? (
                    <p className="text-xs text-red-700">{errorLineas}</p>
                  ) : lineasOc === null ? (
                    <p className="inline-flex items-center gap-1.5 text-xs text-slate-500">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" /> {t("oc_cargando_productos")}
                    </p>
                  ) : (
                    <p className="text-xs text-slate-600">
                      {t("oc_resumen", {
                        count: lineasOc.length,
                        pendiente: lineasOc.reduce((s, l) => s + l.pendiente, 0).toLocaleString("es-VE"),
                      })}
                    </p>
                  )}
                </div>
              </div>
            )}

            {repartible ? (
              <label className="flex items-start gap-3 rounded-xl border border-slate-200 px-4 py-3 cursor-pointer hover:bg-slate-50">
                <input
                  type="checkbox"
                  checked={repartirSedes}
                  onChange={(e) => {
                    casillaTocada.current = true;
                    setRepartirSedes(e.target.checked);
                    setRepartoConocido(true);
                  }}
                  className="mt-0.5 w-4 h-4 shrink-0 rounded border-slate-300"
                />
                <span className="min-w-0">
                  <span className="block text-[13px] font-semibold text-slate-700">{tRs("form_check")}</span>
                  <span className="block text-xs text-slate-500">{tRs("form_ayuda")}</span>
                </span>
              </label>
            ) : (
              repartirSedes && <p className="text-xs text-amber-700">{tRs("form_no_aplica")}</p>
            )}
          </Card>
        )}

        {/* 2. Archivo del packing list, proveedor y numero */}
        {PASOS[paso] === "archivo" && (
          <Card className="space-y-5">
            <EncabezadoPaso n={2} titulo={t("paso_archivo")} ayuda={t("paso_archivo_ayuda")} />
            <div
              role="button"
              tabIndex={0}
              onClick={() => !leyendo && inputArchivo.current?.click()}
              onKeyDown={(e) => {
                if ((e.key === "Enter" || e.key === " ") && !leyendo) {
                  e.preventDefault();
                  inputArchivo.current?.click();
                }
              }}
              onDragOver={(e) => {
                e.preventDefault();
                setArrastrando(true);
              }}
              onDragLeave={() => setArrastrando(false)}
              onDrop={(e) => {
                e.preventDefault();
                setArrastrando(false);
                if (!leyendo) recibirArchivos(Array.from(e.dataTransfer.files || []));
              }}
              className={cn(
                "flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed px-4 py-10 text-center transition-colors",
                leyendo ? "cursor-wait border-violet-200 bg-violet-50/40" : "cursor-pointer",
                !leyendo && (arrastrando ? "border-[color:var(--portal-primary,#741DFE)] bg-violet-50" : "border-slate-200 hover:border-violet-300 hover:bg-slate-50"),
              )}
            >
              {leyendo ? (
                <>
                  <Loader2 className="w-7 h-7 animate-spin text-[color:var(--portal-primary,#741DFE)]" />
                  <p className="text-sm font-semibold text-slate-700">{t("documento_leyendo")}</p>
                </>
              ) : (
                <>
                  <span className="w-12 h-12 rounded-full bg-violet-50 flex items-center justify-center text-[color:var(--portal-primary,#741DFE)]">
                    <FileUp className="w-6 h-6" />
                  </span>
                  <p className="text-sm font-semibold text-slate-800">{t("soltar_archivo")}</p>
                  <p className="text-xs text-slate-500">{t("soltar_formatos")}</p>
                </>
              )}
            </div>
            <input
              ref={inputArchivo}
              type="file"
              accept=".pdf,.xlsx,.xls,image/*"
              multiple
              className="hidden"
              onChange={(e) => {
                const fs = Array.from(e.target.files || []);
                e.target.value = "";
                recibirArchivos(fs);
              }}
            />
            {(existentes.length > 0 || archivos.length > 0) && (
              <div className="flex flex-wrap gap-2">
                {existentes.map((a) => (
                  <Chip key={a.id} nombre={a.nombre || `#${a.id}`} href={`/api/recepcion/${id}/archivos/${a.id}`} onQuitar={() => void quitarExistente(a.id)} />
                ))}
                {archivos.map((f) => (
                  <Chip key={f.name} nombre={f.name} onQuitar={() => setArchivos((p) => p.filter((x) => x !== f))} />
                ))}
              </div>
            )}
            {aviso && (
              <p className="flex items-start gap-1.5 rounded-xl bg-emerald-50 px-3 py-2.5 text-sm text-emerald-800">
                <Check className="w-4 h-4 shrink-0 mt-px" />
                {aviso}
              </p>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className={labelClases}>{t("referencia")} *</label>
                <input
                  value={referencia}
                  onChange={(e) => setReferencia(e.target.value.slice(0, 100))}
                  className={cn(inputClases, "font-mono")}
                />
              </div>
              <div>
                <label className={labelClases}>{t("proveedor")} *</label>
                <input value={proveedor} onChange={(e) => setProveedor(e.target.value.slice(0, 200))} className={inputClases} />
              </div>
            </div>
          </Card>
        )}

        {/* 3. Contenedores: cada uno se recibe por separado (pueden llegar en dias distintos). */}
        {PASOS[paso] === "contenedores" && (
          <Card>
            <EncabezadoPaso n={3} titulo={t("paso_contenedores")} ayuda={t("contenedores_ayuda")} />
            <div className="mt-5 hidden sm:grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_2rem] gap-2 text-[10px] font-semibold uppercase tracking-wide text-slate-400 pb-2 border-b border-slate-100">
              <span>{t("contenedor")} *</span>
              <span>{t("precintos_esperados")}</span>
              <span />
            </div>
            <div className="divide-y divide-slate-50">
              {contenedores.map((c, i) => (
                <div key={i} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_2rem] gap-2 py-2 items-center">
                  <input
                    value={c.numero}
                    onChange={(e) => cambiarCont(i, "numero", e.target.value.toUpperCase().slice(0, 50))}
                    placeholder="MSKU1234567"
                    aria-label={t("contenedor")}
                    className={`${inputClases} h-10 font-mono text-xs`}
                  />
                  <input
                    value={c.precintos}
                    onChange={(e) => cambiarCont(i, "precintos", e.target.value.slice(0, 500))}
                    placeholder={t("precintos_ph")}
                    aria-label={t("precintos_esperados")}
                    className={`${inputClases} h-10`}
                  />
                  <button
                    type="button"
                    onClick={() => setContenedores((p) => (p.length > 1 ? p.filter((_, n) => n !== i) : [contVacio()]))}
                    aria-label={t("quitar")}
                    className="w-8 h-8 flex items-center justify-center text-slate-300 hover:text-red-600"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setContenedores((p) => [...p, contVacio()])}
              className="mt-3 inline-flex items-center gap-1.5 text-[13px] font-semibold text-[color:var(--portal-primary,#741DFE)] hover:opacity-80"
            >
              <Plus className="w-4 h-4" />
              {t("agregar_contenedor")}
            </button>
          </Card>
        )}

        {/* 4. Productos, con los SKU de la OC */}
        {PASOS[paso] === "productos" && (
          <Card>
            <EncabezadoPaso n={4} titulo={t("paso_productos")} ayuda={t("paso_productos_ayuda")} />
            <div className="mt-5 space-y-2">
              {diferencias.length > 0 ? (
                <div className="flex flex-col sm:flex-row sm:items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700">
                  <p className="flex min-w-0 flex-1 items-start gap-1.5">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-px" />
                    <span>{t("sku_oc_aviso", { count: diferencias.length })}</span>
                  </p>
                  <BotonSecundario onClick={abrirAlertaSkus} className="w-full sm:w-auto sm:shrink-0">
                    {t("sku_oc_revisar")}
                  </BotonSecundario>
                </div>
              ) : lineasOc && limpios.length > 0 ? (
                <p className="flex items-start gap-1.5 rounded-xl bg-emerald-50 px-3 py-2.5 text-sm text-emerald-800">
                  <Check className="w-4 h-4 shrink-0 mt-px" />
                  {t("sku_oc_todos_ok", { oc: nombreOc })}
                </p>
              ) : null}
              {sinRenglon.length > 0 && limpios.length > 0 && (
                <p className="text-xs text-slate-500">{t("oc_sin_renglon", { count: sinRenglon.length })}</p>
              )}
            </div>

            <div className="mt-4 hidden sm:grid grid-cols-[7rem_minmax(0,1fr)_6rem_5rem_2rem] gap-2 text-[10px] font-semibold uppercase tracking-wide text-slate-400 pb-2 border-b border-slate-100">
              <span>{t("codigo")}</span>
              <span>{t("producto")}</span>
              <span className="text-right">{t("cantidad")}</span>
              <span className="text-right">{t("cajas")}</span>
              <span />
            </div>
            <div className="divide-y divide-slate-50">
              {renglones.map((r, i) => (
                <div
                  key={i}
                  className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_2rem] sm:grid-cols-[7rem_minmax(0,1fr)_6rem_5rem_2rem] gap-2 py-2 items-center border-b border-slate-100 last:border-0 sm:border-0"
                >
                  <input
                    value={r.codigo}
                    onChange={(e) => cambiar(i, "codigo", e.target.value.slice(0, 100))}
                    placeholder={t("codigo")}
                    title={distintos.has(i) ? t("sku_oc_no_esta") : undefined}
                    className={cn(
                      inputClases,
                      "h-10 font-mono text-xs col-span-3 sm:col-span-1",
                      // cn (tailwind-merge): si no, el borde y el fondo base le ganan al rojo.
                      distintos.has(i) && "border-red-400 bg-red-50 text-red-700",
                    )}
                  />
                  <input
                    value={r.producto}
                    onChange={(e) => cambiar(i, "producto", e.target.value.slice(0, 300))}
                    placeholder={t("producto")}
                    className={`${inputClases} h-10 col-span-3 sm:col-span-1`}
                  />
                  <input
                    type="number"
                    inputMode="decimal"
                    min={0}
                    value={r.cantidad_esperada}
                    onChange={(e) => cambiar(i, "cantidad_esperada", e.target.value)}
                    placeholder={t("cantidad")}
                    className={`${inputClases} h-10 text-right tabular-nums`}
                  />
                  <input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    value={r.cajas_esperadas}
                    onChange={(e) => cambiar(i, "cajas_esperadas", e.target.value)}
                    placeholder={t("cajas")}
                    className={`${inputClases} h-10 text-right tabular-nums`}
                  />
                  <button
                    type="button"
                    onClick={() => setRenglones((p) => (p.length > 1 ? p.filter((_, n) => n !== i) : [vacio()]))}
                    aria-label={t("quitar")}
                    className="w-8 h-8 flex items-center justify-center text-slate-300 hover:text-red-600"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                  {/* Factura Especial de Caracas (compra directa): esas unidades no se reciben aca. */}
                  <div
                    className={`col-span-full -mt-1 flex flex-wrap items-center gap-2 text-[11px] ${
                      r.factura_aparte != null ? "rounded-lg bg-amber-50 px-2 py-1.5 text-amber-900" : "text-slate-500"
                    }`}
                  >
                    <label className="inline-flex items-center gap-1.5 font-medium cursor-pointer">
                      <input
                        type="checkbox"
                        checked={r.factura_aparte != null}
                        onChange={(e) => marcarEspecial(i, e.target.checked)}
                        className="w-4 h-4 rounded border-slate-300"
                      />
                      {t("especial_check")}
                    </label>
                    {r.factura_aparte != null && (
                      <>
                        <input
                          type="number"
                          inputMode="decimal"
                          min={0}
                          value={r.cantidad_aparte ?? ""}
                          onChange={(e) => cambiarEspecial(i, "cantidad_aparte", e.target.value)}
                          aria-label={t("especial_cantidad")}
                          className={`h-8 w-20 px-2 rounded-lg border bg-white text-right tabular-nums ${
                            especialMal(r) ? "border-red-300 bg-red-50" : "border-amber-300"
                          }`}
                        />
                        <span>
                          {t("especial_de", {
                            total: Number(r.cantidad_esperada || 0).toLocaleString("es-VE"),
                            sede: Math.max(0, Number(r.cantidad_esperada || 0) - (Number(r.cantidad_aparte) || 0)).toLocaleString("es-VE"),
                          })}
                        </span>
                        <input
                          value={r.factura_aparte === FACTURA_ESPECIAL_SIN_NUMERO ? "" : r.factura_aparte}
                          onChange={(e) => cambiarEspecial(i, "factura_aparte", e.target.value.slice(0, 50).toUpperCase())}
                          placeholder={t("especial_factura")}
                          aria-label={t("especial_factura")}
                          className="h-8 w-36 px-2 rounded-lg border border-amber-300 bg-white font-mono uppercase"
                        />
                      </>
                    )}
                  </div>
                  {r.conversion && (
                    <p className="col-span-full -mt-1 text-[11px] text-slate-500">
                      {t(r.conversion.unidad === "hojas" ? "conversion_hojas" : "conversion_resmas", {
                        original: r.conversion.cantidad.toLocaleString("es-VE"),
                        bultos: Number(r.cantidad_esperada).toLocaleString("es-VE"),
                        por_bulto: porBulto(r.conversion.unidad).toLocaleString("es-VE"),
                      })}
                      {!Number.isInteger(Number(r.cantidad_esperada)) && (
                        <span className="text-amber-700"> — {t("conversion_no_entera")}</span>
                      )}
                    </p>
                  )}
                  {r.reparto && r.reparto.length > 0 && (() => {
                    // Si cambio el numero de un contenedor, el reparto no se guarda.
                    const llave = (v: string) => v.toUpperCase().replace(/[\s-]+/g, "");
                    const hay = new Set(contLimpios.map((c) => llave(c.numero)));
                    const coincide = r.reparto.every((x) => hay.has(llave(x.contenedor)));
                    return (
                      <p className={`col-span-full -mt-1 text-[11px] ${coincide ? "text-slate-500" : "text-amber-700"}`}>
                        {t("reparto_linea", {
                          lista: r.reparto.map((x) => `${x.contenedor}: ${x.cantidad.toLocaleString("es-VE")}`).join(" · "),
                        })}
                        {!coincide && ` — ${t("reparto_no_coincide")}`}
                      </p>
                    );
                  })()}
                </div>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setRenglones((p) => [...p, vacio()])}
              className="mt-3 inline-flex items-center gap-1.5 text-[13px] font-semibold text-[color:var(--portal-primary,#741DFE)] hover:opacity-80"
            >
              <Plus className="w-4 h-4" />
              {t("agregar_renglon")}
            </button>
          </Card>
        )}

        {/* 5. Revisar y enviar */}
        {PASOS[paso] === "revisar" && (
          <Card className="space-y-5">
            <EncabezadoPaso n={5} titulo={t("paso_revisar")} ayuda={t("paso_revisar_ayuda")} />
            <dl className="divide-y divide-slate-100 rounded-xl border border-slate-200">
              <FilaResumen etiqueta={t("sucursal")} onCambiar={() => ir(0)} cambiar={t("resumen_cambiar")}>
                {SUCURSALES.find((s) => s.cids === cids)?.nombre}
                {repartible && (
                  <span className="block text-xs text-slate-500">
                    {tRs("form_check")}: {repartirSedes ? t("resumen_si") : t("resumen_no")}
                  </span>
                )}
              </FilaResumen>
              <FilaResumen etiqueta={t("oc_odoo")} onCambiar={() => ir(0)} cambiar={t("resumen_cambiar")} falta={ocOdoo === ""}>
                {nombreOc || t("resumen_falta")}
              </FilaResumen>
              <FilaResumen etiqueta={t("fecha_estimada")} onCambiar={() => ir(0)} cambiar={t("resumen_cambiar")}>
                {fecha ? new Date(`${fecha}T12:00:00`).toLocaleDateString("es-VE") : t("resumen_sin_fecha")}
              </FilaResumen>
              <FilaResumen etiqueta={t("referencia")} onCambiar={() => ir(1)} cambiar={t("resumen_cambiar")} falta={!referencia.trim()}>
                <span className="font-mono">{referencia.trim() || t("resumen_falta")}</span>
                <span className="block text-xs text-slate-500">{proveedor.trim() || t("resumen_falta")}</span>
              </FilaResumen>
              <FilaResumen etiqueta={t("archivo_pl")} onCambiar={() => ir(1)} cambiar={t("resumen_cambiar")}>
                {existentes.length + archivos.length > 0
                  ? [...existentes.map((a) => a.nombre || `#${a.id}`), ...archivos.map((f) => f.name)].join(", ")
                  : t("resumen_sin_archivo")}
              </FilaResumen>
              <FilaResumen etiqueta={t("contenedores")} onCambiar={() => ir(2)} cambiar={t("resumen_cambiar")} falta={!contenedoresOk}>
                {contLimpios.length ? (
                  <span className="font-mono">{contLimpios.map((c) => c.numero).join(", ")}</span>
                ) : (
                  t("resumen_falta")
                )}
              </FilaResumen>
            </dl>
            <TablaRenglones
              renglones={renglones}
              lineasOc={lineasOc}
              distintos={distintos}
              estado={
                diferencias.length > 0 ? (
                  <span className="text-red-700">{t("sku_oc_aviso_corto", { count: diferencias.length })}</span>
                ) : lineasOc && limpios.length > 0 ? (
                  <span className="text-emerald-700">{t("sku_oc_todos_ok", { oc: nombreOc })}</span>
                ) : null
              }
              onCambiar={() => ir(3)}
            />
            <div>
              <label className={labelClases}>{t("observaciones")}</label>
              <textarea
                value={observaciones}
                onChange={(e) => setObservaciones(e.target.value.slice(0, 5000))}
                placeholder={t("observaciones_ph")}
                className={`${inputClases} h-auto min-h-[88px] py-2.5`}
              />
            </div>
          </Card>
        )}

        {error && <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

        {guardadoConError && (
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            <p className="flex min-w-0 flex-1 items-start gap-1.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-px" />
              <span>{tRs("form_error_calculo", { error: guardadoConError.error })}</span>
            </p>
            <BotonPrimario href={`${base}/${guardadoConError.id}`} className="w-full sm:w-auto sm:shrink-0">
              {t("ver")}
            </BotonPrimario>
          </div>
        )}

        <div className="sticky bottom-0 z-10 pb-4 pt-2 bg-gradient-to-t from-slate-50 via-slate-50/95 to-transparent">
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 rounded-2xl border border-slate-200/80 bg-white px-4 py-3 shadow-[0_4px_16px_rgba(15,23,42,0.08)]">
            <div className="min-w-0 flex-1 text-xs">
              {faltaAqui.length > 0 ? (
                <p className="flex items-start gap-1.5 text-amber-700">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-px" />
                  <span>{t(paso === ultimo ? "falta_pl" : "falta_paso", { lista: faltaAqui.join(", ") })}</span>
                </p>
              ) : paso === ultimo ? (
                <p className="text-slate-500">{t("resumen_pl", { renglones: limpios.length, contenedores: contLimpios.length })}</p>
              ) : (
                <p className="flex items-start gap-1.5 text-emerald-700">
                  <Check className="w-4 h-4 shrink-0 mt-px" />
                  <span>{t("paso_listo", { siguiente: t(`paso_${PASOS[paso + 1]}`) })}</span>
                </p>
              )}
            </div>
            <div className="flex flex-col-reverse sm:flex-row sm:items-center gap-2 sm:shrink-0">
              {paso === 0 ? (
                <BotonSecundario href={editando ? `${base}/${id}` : base} className="w-full sm:w-auto">
                  {t("cancelar_pl")}
                </BotonSecundario>
              ) : (
                <BotonSecundario icon={ChevronLeft} onClick={() => ir(paso - 1)} className="w-full sm:w-auto">
                  {t("paso_atras")}
                </BotonSecundario>
              )}
              {paso < ultimo ? (
                <button
                  type="button"
                  onClick={() => ir(paso + 1)}
                  disabled={faltas[paso].length > 0}
                  style={faltas[paso].length > 0 ? undefined : { backgroundColor: "var(--portal-primary,#741DFE)" }}
                  className="w-full sm:w-auto whitespace-nowrap inline-flex items-center justify-center gap-2 h-11 px-5 rounded-xl text-[13px] font-semibold text-white transition-opacity hover:opacity-90 disabled:bg-slate-100 disabled:text-slate-400 disabled:border disabled:border-slate-200 disabled:cursor-not-allowed disabled:hover:opacity-100"
                >
                  {t("paso_siguiente")}
                  <ChevronRight className="w-4 h-4" />
                </button>
              ) : (
                // Deshabilitado en gris (no el violeta lavado): se lee como "todavia
                // no", y el porque esta escrito a la izquierda.
                <button
                  type="button"
                  onClick={guardar}
                  disabled={guardando || !listo || !!guardadoConError}
                  style={guardando || !listo || guardadoConError ? undefined : { backgroundColor: "var(--portal-primary,#741DFE)" }}
                  className="w-full sm:w-auto whitespace-nowrap inline-flex items-center justify-center gap-2 h-11 px-5 rounded-xl text-[13px] font-semibold text-white transition-opacity hover:opacity-90 disabled:bg-slate-100 disabled:text-slate-400 disabled:border disabled:border-slate-200 disabled:cursor-not-allowed disabled:hover:opacity-100"
                >
                  {guardando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                  {editando ? t("guardar_cambios") : t("guardar")}
                </button>
              )}
            </div>
          </div>
        </div>
      </main>

      <Dialog open={alertaSkus} onOpenChange={setAlertaSkus}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-red-700">
              <AlertCircle className="w-5 h-5 shrink-0" />
              {t("sku_oc_titulo", {
                oc: ocsOdoo?.find((o) => o.id === ocOdoo)?.nombre || (ocOdoo !== "" ? `#${ocOdoo}` : ""),
              })}
            </DialogTitle>
            <DialogDescription className="text-slate-700">{t("sku_oc_explicacion")}</DialogDescription>
          </DialogHeader>
          <div className="max-h-[50vh] overflow-y-auto divide-y divide-slate-100 rounded-xl border border-slate-200">
            {diferencias.map((d) => (
              <div key={d.indice} className="grid grid-cols-1 sm:grid-cols-2 gap-2 px-3 py-2.5 text-sm">
                <div className="min-w-0">
                  <p className="font-mono text-xs text-red-700">{d.codigo || t("sku_oc_sin_codigo")}</p>
                  <p className="truncate text-slate-600" title={d.producto}>
                    {d.producto}
                  </p>
                  {!d.propuesta && d.codigo && (
                    <div className="mt-1 text-[11px] leading-snug">
                      {buscandoOtras && !otrasOcs?.[d.codigo] ? (
                        <span className="inline-flex items-center gap-1 text-slate-400">
                          <Loader2 className="w-3 h-3 animate-spin" /> {t("sku_otra_oc_buscando")}
                        </span>
                      ) : otrasOcs?.[d.codigo]?.length ? (
                        // Una sola linea: la orden mas relevante (la que espera
                        // mercancia, si no la mas nueva) y cuantas mas hay.
                        (() => {
                          const [o, ...resto] = otrasOcs[d.codigo];
                          return (
                            <p
                              className="text-amber-800"
                              title={resto.length ? resto.map((x) => x.oc).join(", ") : undefined}
                            >
                              {t("sku_otra_oc", { oc: o.oc, codigo: o.codigo })}{" "}
                              <span className="font-semibold">
                                {!o.confirmada
                                  ? t("sku_otra_oc_borrador")
                                  : o.pendiente > 0
                                    ? t("sku_otra_oc_pendiente", { n: o.pendiente.toLocaleString("es-VE") })
                                    : t("sku_otra_oc_recibida")}
                              </span>
                              {resto.length > 0 && (
                                <span className="text-slate-500"> {t("sku_otra_oc_mas", { count: resto.length })}</span>
                              )}
                            </p>
                          );
                        })()
                      ) : (
                        otrasOcs && <p className="text-slate-500">{t("sku_otra_oc_ninguna")}</p>
                      )}
                    </div>
                  )}
                </div>
                <select
                  value={elecciones[d.indice] || ""}
                  onChange={(e) => setElecciones((p) => ({ ...p, [d.indice]: e.target.value }))}
                  aria-label={t("sku_oc_elegir")}
                  className={`${inputClases} h-10 text-xs`}
                >
                  <option value="">{t("sku_oc_elegir")}</option>
                  {opcionesOc.map((l) => (
                    <option key={l.product_id} value={normalizarSku(l.codigo)}>
                      {l.codigo} — {l.producto.slice(0, 60)} ({t("sku_oc_pendiente", { n: l.pendiente.toLocaleString("es-VE") })})
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </div>
          <p className="text-xs text-slate-500">{t("sku_oc_no_guarda")}</p>
          <DialogFooter className="gap-2 sm:gap-2">
            <BotonSecundario onClick={() => setAlertaSkus(false)} className="w-full sm:w-auto">
              {t("sku_oc_no")}
            </BotonSecundario>
            <BotonPrimario
              onClick={usarSkusOc}
              disabled={!Object.values(elecciones).some(Boolean)}
              className="w-full sm:w-auto"
            >
              {t("sku_oc_si")}
            </BotonPrimario>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Chip({ nombre, href, onQuitar }: { nombre: string; href?: string; onQuitar: () => void }) {
  const esExcel = /\.xlsx?$/i.test(nombre);
  const Icono = esExcel ? FileSpreadsheet : FileText;
  const contenido = (
    <>
      <Icono className="w-3.5 h-3.5 shrink-0" />
      <span className="truncate max-w-[14rem]">{nombre}</span>
    </>
  );
  return (
    <span className="inline-flex items-center gap-1.5 h-11 pl-3 pr-1.5 rounded-xl bg-violet-50 text-xs font-medium text-violet-700">
      {href ? (
        <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 hover:underline">
          {contenido}
        </a>
      ) : (
        contenido
      )}
      <button type="button" onClick={onQuitar} className="p-1 rounded-full hover:bg-violet-100" aria-label="x">
        <X className="w-3.5 h-3.5" />
      </button>
    </span>
  );
}

function EncabezadoPaso({ n, titulo, ayuda }: { n: number; titulo: string; ayuda: string }) {
  return (
    <div>
      <p className="text-[11px] font-semibold uppercase tracking-wide text-[color:var(--portal-primary,#741DFE)]">
        {n}/{PASOS.length}
      </p>
      <h2 className="mt-0.5 text-base font-semibold text-slate-900">{titulo}</h2>
      <p className="mt-1 text-sm text-slate-500">{ayuda}</p>
    </div>
  );
}

function FilaResumen({
  etiqueta,
  children,
  onCambiar,
  cambiar,
  falta,
}: {
  etiqueta: string;
  children: React.ReactNode;
  onCambiar: () => void;
  cambiar: string;
  falta?: boolean;
}) {
  return (
    <div className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)_auto] gap-3 px-4 py-3 items-start text-sm">
      <dt className="text-slate-500">{etiqueta}</dt>
      <dd className={cn("min-w-0 break-words", falta ? "text-amber-700 font-medium" : "text-slate-900")}>{children}</dd>
      <button
        type="button"
        onClick={onCambiar}
        className="text-[12px] font-semibold text-[color:var(--portal-primary,#741DFE)] hover:opacity-80"
      >
        {cambiar}
      </button>
    </div>
  );
}

/** Los productos del packing list tal como se van a enviar (paso Revisar y enviar). */
function TablaRenglones({
  renglones,
  lineasOc,
  distintos,
  estado,
  onCambiar,
}: {
  renglones: Renglon[];
  lineasOc: LineaOc[] | null;
  distintos: Set<number>;
  estado: React.ReactNode;
  onCambiar: () => void;
}) {
  const t = useTranslations("recepcion");
  const filas = renglones
    .map((r, i) => ({ r, i }))
    .filter(({ r }) => r.producto.trim() || r.cantidad_esperada.trim() || r.codigo.trim());
  const pendiente = new Map((lineasOc || []).map((l) => [normalizarSku(l.codigo), l.pendiente]));
  const num = (v: string | number) => (v === "" || v == null ? "—" : Number(v).toLocaleString("es-VE"));
  const totalUnidades = filas.reduce((s, { r }) => s + (Number(r.cantidad_esperada) || 0), 0);
  const totalCajas = filas.reduce((s, { r }) => s + (Number(r.cajas_esperadas) || 0), 0);

  return (
    <section className="rounded-xl border border-slate-200 overflow-hidden">
      <div className="flex items-start justify-between gap-3 px-4 py-3 bg-slate-50/70 border-b border-slate-200">
        <div className="min-w-0 text-sm">
          <p className="font-semibold text-slate-900">
            {t("renglones")} ({filas.length})
          </p>
          {estado && <p className="text-xs">{estado}</p>}
        </div>
        <button
          type="button"
          onClick={onCambiar}
          className="shrink-0 text-[12px] font-semibold text-[color:var(--portal-primary,#741DFE)] hover:opacity-80"
        >
          {t("resumen_cambiar")}
        </button>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="text-[10px] font-semibold uppercase tracking-wide text-slate-400 border-b border-slate-100">
              <th className="px-4 py-2 text-left w-10">#</th>
              <th className="px-2 py-2 text-left">{t("codigo")}</th>
              <th className="px-2 py-2 text-left">{t("producto")}</th>
              <th className="px-2 py-2 text-right">{t("cantidad")}</th>
              <th className="px-2 py-2 text-right">{t("cajas")}</th>
              <th className="px-4 py-2 text-right">{t("resumen_pendiente_oc")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filas.map(({ r, i }, n) => {
              const enOc = pendiente.get(normalizarSku(r.codigo));
              const especial = r.factura_aparte != null && Number(r.cantidad_aparte) > 0;
              const cantidad = Number(r.cantidad_esperada) || 0;
              return (
                <tr key={i} className={cn("align-top", distintos.has(i) && "bg-red-50/60")}>
                  <td className="px-4 py-2.5 text-xs text-slate-400 tabular-nums">{n + 1}</td>
                  <td className={cn("px-2 py-2.5 font-mono text-xs whitespace-nowrap", distintos.has(i) ? "text-red-700" : "text-slate-800")}>
                    {r.codigo.trim() || "—"}
                  </td>
                  <td className="px-2 py-2.5 text-slate-800">
                    {r.producto || "—"}
                    {especial && (
                      <span className="block text-[11px] text-amber-800">
                        {t("resumen_especial", {
                          n: Number(r.cantidad_aparte).toLocaleString("es-VE"),
                          factura:
                            r.factura_aparte && r.factura_aparte !== FACTURA_ESPECIAL_SIN_NUMERO
                              ? r.factura_aparte
                              : t("resumen_sin_numero"),
                        })}
                      </span>
                    )}
                    {r.conversion && (
                      <span className="block text-[11px] text-slate-500">
                        {t(r.conversion.unidad === "hojas" ? "conversion_hojas" : "conversion_resmas", {
                          original: r.conversion.cantidad.toLocaleString("es-VE"),
                          bultos: cantidad.toLocaleString("es-VE"),
                          por_bulto: porBulto(r.conversion.unidad).toLocaleString("es-VE"),
                        })}
                      </span>
                    )}
                    {r.reparto && r.reparto.length > 0 && (
                      <span className="block text-[11px] text-slate-500">
                        {t("reparto_linea", {
                          lista: r.reparto.map((x) => `${x.contenedor}: ${x.cantidad.toLocaleString("es-VE")}`).join(" · "),
                        })}
                      </span>
                    )}
                  </td>
                  <td className="px-2 py-2.5 text-right tabular-nums font-semibold text-slate-900">{num(r.cantidad_esperada)}</td>
                  <td className="px-2 py-2.5 text-right tabular-nums text-slate-700">{num(r.cajas_esperadas)}</td>
                  <td
                    className={cn(
                      "px-4 py-2.5 text-right tabular-nums",
                      enOc == null ? "text-slate-400" : cantidad > enOc ? "text-amber-700 font-semibold" : "text-slate-700",
                    )}
                    title={enOc != null && cantidad > enOc ? t("resumen_mas_que_oc") : undefined}
                  >
                    {enOc == null ? "—" : enOc.toLocaleString("es-VE")}
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="border-t border-slate-200 bg-slate-50/70 font-semibold text-slate-900">
              <td className="px-4 py-2.5" colSpan={3}>
                {t("resumen_total")}
              </td>
              <td className="px-2 py-2.5 text-right tabular-nums">{totalUnidades.toLocaleString("es-VE")}</td>
              <td className="px-2 py-2.5 text-right tabular-nums">{totalCajas ? totalCajas.toLocaleString("es-VE") : "—"}</td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}
