"use client";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { AlertTriangle, ArrowLeft, CheckCircle2, Loader2, Save, Search, Wrench, X } from "lucide-react";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { useAuthStore } from "@/lib/stores/auth.store";
import { conSede, useSedeRma, useSedeRmaStore } from "@/components/rma/SedeRma";
import { NOMBRES_SUCURSAL } from "@/lib/servicio-tecnico/sucursales";

interface OdooProduct {
  id: number;
  default_code: string;
  name: string;
  hardware: string;
  brand: string;
  model: string;
  list_price: number;
  type: string;
  image: string;
}

/** Un producto de la factura, de GET /api/rma/factura. */
interface ItemFacturaRma {
  id: string;
  producto_id: number | null;
  codigo: string;
  nombre: string;
  marca: string;
  categoria: string;
  serial: string;
  lleva_serial: boolean;
  cantidad: number;
  garantia: { estado: string; fecha_vencimiento: string | null } | null;
  rma_case_number: string | null;
  unidades_facturadas: number;
  unidades_disponibles: number;
  agotado: boolean;
}

interface ResumenFactura {
  numero: string;
  fecha: string | null;
  compania: string;
}

type ValidacionFactura =
  | {
      estado: "ok";
      factura: ResumenFactura;
      cliente: string;
      origen: "odoo" | "smartbit";
      items: ItemFacturaRma[];
    }
  | { estado: "no_encontrada"; sede: number }
  | { estado: "ambiguo"; coincidencias: ResumenFactura[] }
  | { estado: "error"; error: string };

const GARANTIA: Record<string, { texto: string; clase: string }> = {
  en_garantia: { texto: "En garantía", clase: "bg-emerald-50 text-emerald-700" },
  vencida: { texto: "Garantía vencida", clase: "bg-amber-50 text-amber-700" },
  vida_util: { texto: "Garantía de por vida", clase: "bg-sky-50 text-sky-700" },
};

const fechaCorta = (f: string | null) => (f ? f.slice(0, 10).split("-").reverse().join("/") : "");
const mismoSerial = (a: string, b: string) =>
  a.replace(/\s/g, "").toUpperCase() === b.replace(/\s/g, "").toUpperCase();

export default function RmaNuevoPage() {
  const t = useTranslations("rma");
  const params = useParams();
  const router = useRouter();
  const locale = (params?.locale as string) || "es";

  const { user } = useAuthStore();
  const sede = useSedeRma();
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    product_code: "",
    hardware: "",
    brand: "",
    model: "",
    invoice_number: "",
    client_name: "",
    client_phone: "",
    serial_quantity: "",
    reported_fault: "",
    status: "recibido",
  });
  const [hasSerial, setHasSerial] = useState<"yes" | "no" | null>(null);

  // Product search state
  const [productSearch, setProductSearch] = useState("");
  const [productResults, setProductResults] = useState<OdooProduct[]>([]);
  const [searchingProduct, setSearchingProduct] = useState(false);
  const [showDropdown, setShowDropdown] = useState(false);
  const [odooProductId, setOdooProductId] = useState<number | null>(null);
  // Validación de la factura (Odoo y, antes del corte, Smartbit). No bloquea
  // el guardado: RMA abre casos con el equipo en la mano.
  const [validacion, setValidacion] = useState<ValidacionFactura | null>(null);
  const [validando, setValidando] = useState(false);
  const [itemElegido, setItemElegido] = useState<string | null>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const searchTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // Close dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setShowDropdown(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const searchProducts = useCallback(async (query: string) => {
    if (query.length < 2) {
      setProductResults([]);
      setShowDropdown(false);
      return;
    }

    try {
      setSearchingProduct(true);
      const res = await fetch(`/api/rma/products?q=${encodeURIComponent(query)}`);
      const data = await res.json();
      setProductResults(data);
      setShowDropdown(data.length > 0);
    } catch (error) {
      console.error("Error searching products:", error);
      setProductResults([]);
    } finally {
      setSearchingProduct(false);
    }
  }, []);

  const handleProductCodeChange = (value: string) => {
    setForm((prev) => ({ ...prev, product_code: value }));
    setOdooProductId(null);

    if (searchTimeoutRef.current) {
      clearTimeout(searchTimeoutRef.current);
    }

    searchTimeoutRef.current = setTimeout(() => {
      searchProducts(value);
    }, 300);
  };

  const handleSelectProduct = (product: OdooProduct) => {
    setForm((prev) => ({
      ...prev,
      product_code: product.default_code,
      hardware: product.hardware,
      brand: product.brand,
      model: product.model,
    }));
    setOdooProductId(product.id);
    setShowDropdown(false);
    setProductResults([]);
    setItemElegido(null);
  };

  const handleClearProduct = () => {
    setForm((prev) => ({
      ...prev,
      product_code: "",
      hardware: "",
      brand: "",
      model: "",
    }));
    setOdooProductId(null);
    setProductSearch("");
    setHasSerial(null);
    setItemElegido(null);
  };

  const handleChange = (field: string, value: string) => {
    setForm((prev) => ({ ...prev, [field]: value }));
    if (field === "invoice_number") {
      setValidacion(null);
      setItemElegido(null);
    }
  };

  // Antes se llenaba sola con la última factura de Odoo que tuviera el
  // producto (de cualquier cliente) y no se podía cambiar: una venta de
  // Smartbit nunca salía. Ahora se escribe y se busca como en el portal.
  const validarFactura = async (numero = form.invoice_number, sedeForzada: number | null = null) => {
    const limpio = numero.trim();
    if (!limpio) return;
    setValidando(true);
    try {
      const res = await fetch(conSede(`/api/rma/factura?numero=${encodeURIComponent(limpio)}`, sedeForzada ?? sede));
      const data = await res.json();
      setValidacion(res.ok ? data : { estado: "error", error: data.error || "No se pudo buscar la factura." });
    } catch {
      setValidacion({ estado: "error", error: "No se pudo buscar la factura." });
    } finally {
      setValidando(false);
    }
  };

  // Desde Buscar Factura («Crear caso»): /rma/nuevo?factura=&serial=&sede=&cliente=
  // llena el formulario, busca la factura y elige el equipo de ese serial.
  const setSedeRma = useSedeRmaStore((s) => s.setCompanyId);
  const serialPendiente = useRef("");
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const factura = (q.get("factura") || "").trim();
    const serial = (q.get("serial") || "").trim();
    const cliente = (q.get("cliente") || "").trim();
    const sedeQ = Number(q.get("sede")) || null;
    if (!factura && !serial) return;
    setForm((prev) => ({
      ...prev,
      invoice_number: factura || prev.invoice_number,
      serial_quantity: serial || prev.serial_quantity,
      client_name: cliente || prev.client_name,
    }));
    if (serial) setHasSerial("yes");
    // Al SuperAdmin el caso le queda en la sede de la venta.
    if (sedeQ && String(user?.role || "").toLowerCase().trim() === "superadmin") setSedeRma(sedeQ);
    if (factura) {
      serialPendiente.current = serial;
      validarFactura(factura, sedeQ);
    }
    // Solo al abrir la pantalla.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const pendiente = serialPendiente.current;
    if (!pendiente || validacion?.estado !== "ok") return;
    serialPendiente.current = "";
    const item = validacion.items.find((i) => i.serial && mismoSerial(i.serial, pendiente));
    if (item) usarItem(item, validacion.factura, validacion.cliente);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [validacion]);

  const usarItem = (item: ItemFacturaRma, factura: ResumenFactura, cliente: string) => {
    setForm((prev) => ({
      ...prev,
      product_code: item.codigo || prev.product_code,
      hardware: item.categoria || prev.hardware,
      brand: item.marca || prev.brand,
      model: item.nombre || prev.model,
      serial_quantity: item.serial || prev.serial_quantity,
      invoice_number: factura.numero,
      client_name: prev.client_name || cliente,
    }));
    setOdooProductId(item.producto_id);
    setHasSerial(item.serial || item.lleva_serial ? "yes" : "no");
    setItemElegido(item.id);
    setShowDropdown(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!form.client_name || !form.reported_fault || !hasSerial) {
      alert(t("required_fields"));
      return;
    }

    try {
      setSaving(true);
      const res = await fetch("/api/rma", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...form,
          created_by: user?.name || user?.email || "Usuario Actual",
          odoo_product_id: odooProductId,
          // El SuperAdmin no tiene sede: el caso va a la que eligió arriba.
          company_id: sede,
        }),
      });

      const data = await res.json();
      if (data.success) {
        router.push(`/${locale}/rma/casos/${data.id}`);
      } else {
        alert(data.error || "Error al crear caso");
      }
    } catch (error) {
      console.error("Error:", error);
      alert("Error al crear caso");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="p-4 sm:p-8 space-y-6 bg-slate-50/30 min-h-screen max-w-4xl mx-auto">
      {/* Header */}
      <div className="flex items-center gap-3">
        <Button variant="ghost" size="sm" onClick={() => router.push(`/${locale}/rma`)}>
          <ArrowLeft className="w-4 h-4" />
        </Button>
        <div className="flex items-center gap-3">
          <div className="p-3 bg-blue-100 rounded-xl">
            <Wrench className="w-6 h-6 text-blue-600" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-slate-900">{t("new_case")}</h1>
            <p className="text-sm text-slate-500">{t("new_case_desc")}</p>
          </div>
        </div>
      </div>

      <form onSubmit={handleSubmit}>
        {/* Producto */}
        <Card className="rounded-3xl border-none shadow-sm mb-6">
          <CardHeader>
            <CardTitle className="text-lg font-semibold text-slate-900">{t("product_info")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {/* Product Code with Autocomplete */}
            <div className="relative" ref={dropdownRef}>
              <Label className="text-sm font-medium text-slate-700">{t("product_code")}</Label>
              <div className="relative mt-1">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                <Input
                  value={form.product_code}
                  onChange={(e) => handleProductCodeChange(e.target.value)}
                  placeholder={t("product_code_placeholder")}
                  className="pl-10 pr-8"
                  onFocus={() => {
                    if (productResults.length > 0) setShowDropdown(true);
                  }}
                />
                {form.product_code && (
                  <button
                    type="button"
                    onClick={handleClearProduct}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
                {searchingProduct && (
                  <Loader2 className="absolute right-8 top-1/2 -translate-y-1/2 w-4 h-4 animate-spin text-slate-400" />
                )}
              </div>

              {/* Autocomplete Dropdown */}
              {showDropdown && productResults.length > 0 && (
                <div className="absolute z-50 w-full mt-1 bg-white border border-slate-200 rounded-xl shadow-lg max-h-64 overflow-y-auto">
                  {productResults.map((product) => (
                    <button
                      key={product.id}
                      type="button"
                      onClick={() => handleSelectProduct(product)}
                      className="w-full px-4 py-3 text-left hover:bg-slate-50 border-b border-slate-100 last:border-0"
                    >
                      <div className="flex items-center justify-between">
                        <div>
                          <p className="text-sm font-medium text-slate-900">{product.default_code}</p>
                          <p className="text-xs text-slate-500">{product.model}</p>
                        </div>
                        <div className="text-right">
                          <span className="text-xs text-slate-400">{product.brand}</span>
                          {product.hardware && (
                            <p className="text-[10px] text-blue-500">{product.hardware}</p>
                          )}
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <Label className="text-sm font-medium text-slate-700">{t("hardware")}</Label>
                <Input
                  value={form.hardware}
                  onChange={(e) => handleChange("hardware", e.target.value)}
                  placeholder={t("hardware_placeholder")}
                />
              </div>
              <div>
                <Label className="text-sm font-medium text-slate-700">{t("brand")}</Label>
                <Input
                  value={form.brand}
                  onChange={(e) => handleChange("brand", e.target.value)}
                  placeholder={t("brand_placeholder")}
                />
              </div>
              <div>
                <Label className="text-sm font-medium text-slate-700">{t("model")}</Label>
                <Input
                  value={form.model}
                  onChange={(e) => handleChange("model", e.target.value)}
                  placeholder={t("model_placeholder")}
                />
              </div>
            </div>

            {/* Serial number question */}
            <div className="pt-2">
              <Label className="text-sm font-medium text-slate-700">¿El producto tiene número de serial? *</Label>
              <div className="mt-2 flex gap-4">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="hasSerial"
                    value="yes"
                    checked={hasSerial === "yes"}
                    onChange={() => setHasSerial("yes")}
                    className="accent-blue-600"
                  />
                  <span className="text-sm text-slate-700">Sí</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="hasSerial"
                    value="no"
                    checked={hasSerial === "no"}
                    onChange={() => setHasSerial("no")}
                    className="accent-blue-600"
                  />
                  <span className="text-sm text-slate-700">No</span>
                </label>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <Label className="text-sm font-medium text-slate-700">{t("serial_quantity")}</Label>
                <Input
                  value={form.serial_quantity}
                  onChange={(e) => handleChange("serial_quantity", e.target.value)}
                  placeholder={t("serial_placeholder")}
                />
              </div>
              <div>
                <Label className="text-sm font-medium text-slate-700">{t("invoice_number")}</Label>
                <div className="flex gap-2">
                  <Input
                    value={form.invoice_number}
                    onChange={(e) => handleChange("invoice_number", e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        validarFactura();
                      }
                    }}
                    onBlur={() => {
                      if (form.invoice_number.trim() && !validacion && !validando) validarFactura();
                    }}
                    placeholder={t("invoice_placeholder")}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => validarFactura()}
                    disabled={!form.invoice_number.trim() || validando}
                  >
                    {validando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                    <span className="ml-1.5">Buscar</span>
                  </Button>
                </div>
              </div>
            </div>

            <ResultadoFactura
              validacion={validacion}
              serial={form.serial_quantity}
              itemElegido={itemElegido}
              onUsar={usarItem}
              onElegirNumero={(numero) => {
                handleChange("invoice_number", numero);
                validarFactura(numero);
              }}
            />
          </CardContent>
        </Card>

        {/* Cliente */}
        <Card className="rounded-3xl border-none shadow-sm mb-6">
          <CardHeader>
            <CardTitle className="text-lg font-semibold text-slate-900">{t("client_info")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <Label className="text-sm font-medium text-slate-700">{t("client_name")} *</Label>
                <Input
                  value={form.client_name}
                  onChange={(e) => handleChange("client_name", e.target.value)}
                  placeholder={t("client_name_placeholder")}
                  required
                />
              </div>
              <div>
                <Label className="text-sm font-medium text-slate-700">Teléfono del cliente</Label>
                <Input
                  value={form.client_phone}
                  onChange={(e) => handleChange("client_phone", e.target.value)}
                  placeholder="Ej: +58 424 1234567"
                />
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Falla */}
        <Card className="rounded-3xl border-none shadow-sm mb-6">
          <CardHeader>
            <CardTitle className="text-lg font-semibold text-slate-900">{t("fault_info")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <Label className="text-sm font-medium text-slate-700">{t("reported_fault")} *</Label>
              <Textarea
                value={form.reported_fault}
                onChange={(e) => handleChange("reported_fault", e.target.value)}
                placeholder={t("reported_fault_placeholder")}
                rows={4}
                required
              />
            </div>
            {/* El estado no se elige: RMA abre el caso con el equipo en la mano y
                entra a diagnóstico, con su plazo de 48 horas hábiles (lib/rma/plazos.ts). */}
            <p className="rounded-xl bg-sky-50 border border-sky-100 px-3 py-2 text-xs text-sky-800">
              {t("nuevo_entra_diagnostico")}
            </p>
          </CardContent>
        </Card>

        {/* Actions */}
        <div className="flex justify-end gap-3">
          <Button type="button" variant="outline" onClick={() => router.push(`/${locale}/rma`)}>
            {t("cancel")}
          </Button>
          <Button type="submit" className="bg-blue-600 hover:bg-blue-700 text-white" disabled={saving}>
            {saving ? (
              <Loader2 className="w-4 h-4 mr-2 animate-spin" />
            ) : (
              <Save className="w-4 h-4 mr-2" />
            )}
            {t("save_case")}
          </Button>
        </div>
      </form>
    </div>
  );
}

/**
 * Lo que dijo la búsqueda de la factura: sus productos para elegir el equipo
 * (llena producto, serial, cliente), las coincidencias si el número es
 * ambiguo, o el aviso de que no está. Nada de esto impide guardar el caso.
 */
function ResultadoFactura({
  validacion,
  serial,
  itemElegido,
  onUsar,
  onElegirNumero,
}: {
  validacion: ValidacionFactura | null;
  serial: string;
  itemElegido: string | null;
  onUsar: (item: ItemFacturaRma, factura: ResumenFactura, cliente: string) => void;
  onElegirNumero: (numero: string) => void;
}) {
  if (!validacion) return null;

  if (validacion.estado === "error") {
    return (
      <p className="rounded-xl border border-red-100 bg-red-50 px-3 py-2 text-xs text-red-700">{validacion.error}</p>
    );
  }

  if (validacion.estado === "no_encontrada") {
    return (
      <p className="flex items-start gap-2 rounded-xl border border-amber-100 bg-amber-50 px-3 py-2 text-xs text-amber-800">
        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        No encontramos esa factura en Odoo ni en el histórico de Smartbit de {NOMBRES_SUCURSAL[validacion.sede] ?? "la sede"}.
        Revisa el número; si es correcto, puedes guardar el caso igual.
      </p>
    );
  }

  if (validacion.estado === "ambiguo") {
    return (
      <div className="rounded-xl border border-amber-100 bg-amber-50 px-3 py-2 text-xs text-amber-800">
        <p className="mb-2">Hay varias facturas con ese número. Elige la del cliente:</p>
        <div className="flex flex-wrap gap-2">
          {validacion.coincidencias.map((c) => (
            <button
              key={`${c.numero}-${c.compania}`}
              type="button"
              onClick={() => onElegirNumero(c.numero)}
              className="rounded-lg border border-amber-200 bg-white px-2 py-1 font-medium hover:bg-amber-100"
            >
              {c.numero} · {fechaCorta(c.fecha)} · {c.compania}
            </button>
          ))}
        </div>
      </div>
    );
  }

  const { factura, cliente, origen, items } = validacion;
  const serialEscrito = serial.trim();
  const serialEnFactura = serialEscrito ? items.some((i) => i.serial && mismoSerial(i.serial, serialEscrito)) : null;
  const facturaConSeriales = items.some((i) => i.serial);

  return (
    <div className="space-y-2 rounded-xl border border-emerald-100 bg-emerald-50/50 px-3 py-3">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-emerald-800">
        <CheckCircle2 className="h-3.5 w-3.5" />
        <span className="font-semibold">Factura {factura.numero}</span>
        <span>· {fechaCorta(factura.fecha)}</span>
        <span>· {factura.compania}</span>
        {cliente && <span>· {cliente}</span>}
        <span className="rounded bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
          {origen === "smartbit" ? "Smartbit" : "Odoo"}
        </span>
      </p>
      {serialEscrito && facturaConSeriales && serialEnFactura === false && (
        <p className="flex items-start gap-2 text-xs text-amber-700">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          El serial {serialEscrito} no está en esta factura.
        </p>
      )}
      <p className="text-xs text-slate-500">Elige el equipo para llenar el producto, el serial y el cliente:</p>
      <ul className="max-h-64 space-y-1 overflow-y-auto">
        {items.map((item) => {
          const coincide = Boolean(serialEscrito && item.serial && mismoSerial(item.serial, serialEscrito));
          const elegido = itemElegido === item.id;
          const g = item.garantia ? GARANTIA[item.garantia.estado] : undefined;
          return (
            <li key={item.id}>
              <button
                type="button"
                disabled={item.agotado}
                onClick={() => onUsar(item, factura, cliente)}
                className={`flex w-full items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left text-xs transition-colors ${
                  item.agotado
                    ? "cursor-not-allowed border-red-100 bg-red-50/60"
                    : elegido
                    ? "border-blue-300 bg-blue-50"
                    : coincide
                      ? "border-emerald-300 bg-white"
                      : "border-slate-100 bg-white hover:bg-slate-50"
                }`}
              >
                <span className="min-w-0">
                  <span className="block truncate font-medium text-slate-900">
                    {item.codigo ? `${item.codigo} · ` : ""}
                    {item.nombre}
                  </span>
                  <span className="block text-slate-500">
                    {item.serial ? `Serial ${item.serial}` : item.lleva_serial ? "Sin serial registrado" : `${item.cantidad} und.`}
                    {item.rma_case_number && (
                      <span className="ml-2 font-medium text-amber-700">Ya tiene el caso {item.rma_case_number}</span>
                    )}
                  </span>
                  {item.agotado ? (
                    <span className="mt-0.5 block font-medium text-red-700">
                      {item.unidades_facturadas === 1 ? "La única unidad facturada ya está" : `Las ${item.unidades_facturadas} unidades facturadas ya están`} en
                      casos de RMA: no se puede registrar otra.
                    </span>
                  ) : !item.serial && item.unidades_disponibles < item.unidades_facturadas ? (
                    <span className="block text-slate-500">
                      Quedan {item.unidades_disponibles} de {item.unidades_facturadas} sin caso
                    </span>
                  ) : null}
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  {g && (
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${g.clase}`}>
                      {g.texto}
                      {item.garantia?.estado === "vencida" && item.garantia.fecha_vencimiento
                        ? ` el ${fechaCorta(item.garantia.fecha_vencimiento)}`
                        : ""}
                    </span>
                  )}
                  {elegido && <CheckCircle2 className="h-4 w-4 text-blue-600" />}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
