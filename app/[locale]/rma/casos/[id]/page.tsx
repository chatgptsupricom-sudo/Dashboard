"use client";

import { fechaCorta } from "@/lib/fecha";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  ArrowLeft,
  Calendar,
  CheckCircle2,
  Clock,
  Copy,
  Loader2,
  MapPin,
  PackageCheck,
  Save,
  Store,
  Trash2,
  Truck,
  User,
  Wrench,
} from "lucide-react";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import AdjuntosGaleria from "@/components/rma/AdjuntosGaleria";
import ProductosEnvio, { type ProductoEnvio } from "@/components/rma/ProductosEnvio";
import ActasPorFirmar from "@/components/seguridad/ActasPorFirmar";
import { NOMBRES_SUCURSAL } from "@/lib/servicio-tecnico/sucursales";
import { colorEstado, ESTADOS_ELEGIBLES, ESTADOS_SOLICITAN_NC, etiquetaEstado } from "@/components/rma/estados";
import { PlazoCaso } from "@/components/rma/PlazoCaso";
import PresupuestoCaso from "@/components/rma/PresupuestoCaso";
import ActasSinSeguridad, { type ActasCaso } from "@/components/rma/ActasSinSeguridad";
import { sedeSinSeguridad } from "@/lib/rma/sedesSeguridad";

const statusColors = colorEstado;
const statusLabels = etiquetaEstado;

// Metodo de entrega que el cliente eligio en el portal publico (issue
// #121/#122/#123/#124) -- solo aplica a casos reparados via el portal, no
// es un estado del caso en si.
const entregaLabels: Record<string, string> = {
  sucursal: "Retira en sucursal",
  ruta: "Envío por ruta",
  agencia: "Envío por agencia",
};
const entregaIcons: Record<string, typeof Store> = {
  sucursal: Store,
  ruta: Truck,
  agencia: PackageCheck,
};

export default function RmaCasoDetailPage() {
  const t = useTranslations("rma");
  const params = useParams();
  const router = useRouter();
  const locale = (params?.locale as string) || "es";
  const caseId = params?.id as string;

  const [caseData, setCaseData] = useState<any>(null);
  const [history, setHistory] = useState<any[]>([]);
  // Productos del envío (issue #331). Con más de uno, cada producto se
  // atiende en su tarjeta y el estado del caso lo calcula el servidor.
  const [items, setItems] = useState<ProductoEnvio[]>([]);
  // Actas de recepción y entrega (en una sede sin Seguridad las hace RMA aquí).
  const [actas, setActas] = useState<ActasCaso>({ ingresos: [], despachos: [] });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editForm, setEditForm] = useState<any>({});
  const [statusDialogOpen, setStatusDialogOpen] = useState(false);
  const [newStatus, setNewStatus] = useState("");
  const [changeNotes, setChangeNotes] = useState("");
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [marcandoEntregado, setMarcandoEntregado] = useState(false);
  // Si el metodo de entrega es "agencia", marcar como entregado requiere
  // adjuntar antes la foto de la guia (comprobante de envio) -- se pide
  // en este dialogo en vez de mandarla directo, para no dejar subir un
  // archivo equivocado sin verlo antes.
  const [guiaDialogOpen, setGuiaDialogOpen] = useState(false);
  const [guiaFile, setGuiaFile] = useState<File | null>(null);
  const [subiendoGuia, setSubiendoGuia] = useState(false);
  const [errorGuia, setErrorGuia] = useState<string | null>(null);
  // Lo que el servidor rechaza (nota de crédito en curso, envío con varios
  // productos…): se muestra en el diálogo o junto a "Guardar cambios" en vez
  // de quedarse sin hacer nada.
  const [errorEstado, setErrorEstado] = useState<string | null>(null);
  const [errorEdicion, setErrorEdicion] = useState<string | null>(null);
  // Cambia al guardar el presupuesto previo: el plazo del taller se detiene o sigue.
  const [versionPresupuesto, setVersionPresupuesto] = useState(0);

  useEffect(() => {
    if (caseId) fetchCase();
  }, [caseId]);

  const fetchCase = async () => {
    try {
      setLoading(true);
      const res = await fetch(`/api/rma/${caseId}`);
      const data = await res.json();
      if (data.success) {
        // La API devuelve `adjuntos` al lado del caso, no dentro, pero toda
        // esta pantalla los lee como `caseData.adjuntos`. Sin unirlos aquí,
        // siempre valían undefined y el caso decía "sin adjuntos" aunque el
        // cliente sí hubiera subido fotos.
        setCaseData({ ...data.case, adjuntos: data.adjuntos ?? [] });
        setHistory(data.history);
        setItems(data.items ?? []);
        setActas(data.actas ?? { ingresos: [], despachos: [] });
        setEditForm(data.case);
      }
    } catch (error) {
      console.error("Error:", error);
    } finally {
      setLoading(false);
    }
  };

  const handleStatusChange = async () => {
    if (!newStatus) return;

    // La nota de crédito no se pone a mano: se solicita (caso, producto y
    // por qué) y le llega al Super Admin (lib/rma/notaCredito.ts).
    if (newStatus === "nota_credito") {
      setStatusDialogOpen(false);
      setNewStatus("");
      router.push(`/${locale}/rma/nota-credito/solicitar?case=${caseData.case_number}`);
      return;
    }

    try {
      setSaving(true);
      setErrorEstado(null);
      // El autor del historial lo pone el servidor con la sesión.
      const res = await fetch(`/api/rma/${caseId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: newStatus,
          change_notes: changeNotes,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        setErrorEstado(data.error || "No se pudo cambiar el estado.");
        return;
      }
      setStatusDialogOpen(false);
      setNewStatus("");
      setChangeNotes("");
      fetchCase();
    } catch (error) {
      console.error("Error:", error);
      setErrorEstado("No se pudo cambiar el estado. Revisa la conexión e inténtalo de nuevo.");
    } finally {
      setSaving(false);
    }
  };

  const handleMarcarEntregado = async () => {
    // Agencia necesita la guia primero -- este botón se usa para los
    // otros dos metodos (sucursal, ruta), que no la requieren.
    if (caseData?.entrega_metodo === "agencia") {
      setGuiaDialogOpen(true);
      return;
    }
    try {
      setMarcandoEntregado(true);
      const res = await fetch(`/api/rma/${caseId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ marcar_entregado: true }),
      });
      const data = await res.json();
      if (data.success) fetchCase();
    } catch (error) {
      console.error("Error:", error);
    } finally {
      setMarcandoEntregado(false);
    }
  };

  const handleSubirGuia = async () => {
    if (!guiaFile) return;
    try {
      setSubiendoGuia(true);
      setErrorGuia(null);
      const formData = new FormData();
      formData.append("file", guiaFile);
      const res = await fetch(`/api/rma/${caseId}/guia`, { method: "POST", body: formData });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setErrorGuia(data.error || "No se pudo subir la guia.");
        return;
      }
      setGuiaDialogOpen(false);
      setGuiaFile(null);
      fetchCase();
    } catch (error) {
      console.error("Error:", error);
      setErrorGuia("No se pudo subir la guia.");
    } finally {
      setSubiendoGuia(false);
    }
  };

  const handleDelete = async () => {
    try {
      setDeleting(true);
      const res = await fetch(`/api/rma/${caseId}`, { method: "DELETE" });
      const data = await res.json();
      if (data.success) {
        router.push(inventario);
      }
    } catch (error) {
      console.error("Error:", error);
    } finally {
      setDeleting(false);
    }
  };

  const handleSaveEdit = async () => {
    try {
      setSaving(true);
      setErrorEdicion(null);
      const res = await fetch(`/api/rma/${caseId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          product_code: editForm.product_code,
          hardware: editForm.hardware,
          brand: editForm.brand,
          model: editForm.model,
          invoice_number: editForm.invoice_number,
          client_name: editForm.client_name,
          client_phone: editForm.client_phone,
          serial_quantity: editForm.serial_quantity,
          reported_fault: editForm.reported_fault,
          diagnosis: editForm.diagnosis,
          status: editForm.status,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        setErrorEdicion(data.error || "No se pudieron guardar los cambios.");
        return;
      }
      setEditing(false);
      fetchCase();
    } catch (error) {
      console.error("Error:", error);
      setErrorEdicion("No se pudieron guardar los cambios. Revisa la conexión e inténtalo de nuevo.");
    } finally {
      setSaving(false);
    }
  };

  const varios = items.length > 1;
  // Volver al inventario del que es el caso (Supricom o externos).
  const inventario = `/${locale}/rma/inventario/${Number(caseData?.producto_externo) === 1 ? "externo" : "supricom"}`;
  const nombreProducto = (id: number | null) => {
    const i = items.find((x) => x.id === id);
    return i ? i.model || i.hardware || "" : "";
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <Loader2 className="w-8 h-8 animate-spin text-slate-400" />
      </div>
    );
  }

  if (!caseData) {
    return (
      <div className="p-8 text-center text-slate-500">
        <p>{t("case_not_found")}</p>
        <Button variant="outline" onClick={() => router.push(inventario)} className="mt-4">
          {t("back_to_list")}
        </Button>
      </div>
    );
  }

  // Equipo que no se compró en Supricom (portal, sin factura): sin garantía
  // nuestra y sin nota de crédito posible; el servicio se presupuesta.
  const esExterno = Number(caseData.producto_externo) === 1;
  // Producto comprado en Supricom que el cliente pidió reparar pagando (fuera
  // de garantía, desde el portal): se presupuesta y tampoco lleva nota de crédito.
  const conCosto = Number(caseData.servicio_con_costo) === 1;
  // Sede sin Seguridad (Caracas): RMA registra recepción y entrega con la
  // firma del cliente, en vez de "Marcar como entregado" y las firmas de las
  // actas de Seguridad.
  const sinSeguridad = sedeSinSeguridad(caseData.company_id);

  return (
    <div className="p-4 sm:p-8 space-y-6 bg-slate-50/30 min-h-screen max-w-5xl mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="sm" onClick={() => router.push(inventario)}>
            <ArrowLeft className="w-4 h-4" />
          </Button>
          <div className="flex items-center gap-3">
            <div className="p-3 bg-blue-100 rounded-xl">
              <Wrench className="w-6 h-6 text-blue-600" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-2xl font-bold text-slate-900">RMA N.º {caseData.case_number}</h1>
                {caseData.origen === "portal" && (
                  <Badge className="bg-violet-100 text-violet-700 border-violet-200 text-[11px]">
                    {t("badge_portal")}
                  </Badge>
                )}
                {esExterno && (
                  <Badge className="bg-amber-100 text-amber-800 border-amber-200 text-[11px]">
                    {t("badge_externo")}
                  </Badge>
                )}
                {conCosto && (
                  <Badge className="bg-amber-100 text-amber-800 border-amber-200 text-[11px]">
                    {t("badge_con_costo")}
                  </Badge>
                )}
                {NOMBRES_SUCURSAL[caseData.company_id] && (
                  <Badge className="bg-slate-100 text-slate-700 border-slate-200 text-[11px] inline-flex items-center gap-1">
                    <MapPin className="w-3 h-3" />
                    {NOMBRES_SUCURSAL[caseData.company_id]}
                  </Badge>
                )}
              </div>
              <p className="text-sm text-slate-500">
                {caseData.client_name} — {caseData.model || caseData.hardware || ""}
                {varios && ` (+${items.length - 1} productos)`}
              </p>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {varios && (
            <Badge className={`${statusColors[caseData.status]} border text-xs self-center`}>
              Envío: {statusLabels[caseData.status]}
            </Badge>
          )}
          {!varios && (
          <Dialog
            open={statusDialogOpen}
            onOpenChange={(open) => {
              setStatusDialogOpen(open);
              if (!open) setErrorEstado(null);
            }}
          >
            <DialogTrigger asChild>
              <Button className="bg-blue-600 hover:bg-blue-700 text-white">
                <CheckCircle2 className="w-4 h-4 mr-2" />
                {t("change_status")}
              </Button>
            </DialogTrigger>
            <DialogContent>
                <DialogHeader>
                  <DialogTitle>{t("change_status")}</DialogTitle>
                  <DialogDescription>{t("change_status_desc")}</DialogDescription>
                </DialogHeader>
                <div className="space-y-4 py-4">
                  <div>
                    <Label className="mb-2 block">{t("new_status")}</Label>
                    <div className="flex flex-wrap gap-2">
                      {ESTADOS_ELEGIBLES.map((key) => [key, statusLabels[key]] as const)
                        .filter(([key]) => key !== caseData.status)
                        // Un equipo que Supricom no vendió no tiene nada que acreditar.
                        .filter(([key]) => !((esExterno || conCosto) && key === "nota_credito"))
                        // Solo se pide de un equipo que sigue en revisión.
                        .filter(([key]) => key !== "nota_credito" || ESTADOS_SOLICITAN_NC.includes(caseData.status))
                        .map(([key, label]) => (
                        <Button
                          key={key}
                          variant={newStatus === key ? "default" : "outline"}
                          onClick={() => setNewStatus(key)}
                          className={`px-4 py-2 ${newStatus === key ? "bg-blue-600 text-white" : ""}`}
                        >
                          {key === "nota_credito" ? t("nc_solicitar") : label}
                        </Button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <Label className="mb-2 block">{t("change_notes")}</Label>
                    <Textarea
                      value={changeNotes}
                      onChange={(e) => setChangeNotes(e.target.value)}
                      placeholder={t("change_notes_placeholder")}
                      rows={3}
                    />
                  </div>
                  {errorEstado && (
                    <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                      {errorEstado}
                    </p>
                  )}
                </div>
                <DialogFooter>
                  <Button variant="outline" onClick={() => setStatusDialogOpen(false)}>{t("cancel")}</Button>
                  <Button onClick={handleStatusChange} disabled={!newStatus || saving}>
                    {saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                    {t("confirm")}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          )}
          <Button
            variant="outline"
            onClick={() => {
              setEditing(!editing);
              setErrorEdicion(null);
            }}
          >
            {editing ? t("cancel") : t("edit")}
          </Button>
          <Dialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
            <DialogTrigger asChild>
              <Button variant="outline" className="text-red-600 border-red-200 hover:bg-red-50">
                <Trash2 className="w-4 h-4 mr-2" />
                {t("delete")}
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>{t("delete_case")}</DialogTitle>
                <DialogDescription>{t("delete_confirm")}</DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button variant="outline" onClick={() => setDeleteDialogOpen(false)}>{t("cancel")}</Button>
                <Button variant="destructive" onClick={handleDelete} disabled={deleting}>
                  {deleting && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                  {t("delete")}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      </div>

      {/* Plazos del taller: 48 h de diagnóstico y salida antes del 7.º día hábil. */}
      <PlazoCaso
        caseId={caseData.id}
        version={`${caseData.status}|${caseData.despachado_at || ""}|${items.map((i) => i.status).join(",")}|${versionPresupuesto}`}
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Info principal */}
        <div className="lg:col-span-2 space-y-6">
          {varios && (
            <ProductosEnvio
              caseId={caseData.id}
              caseNumber={caseData.case_number}
              locale={locale}
              items={items}
              adjuntos={caseData.adjuntos || []}
              onCambio={fetchCase}
              sinNotaCredito={esExterno || conCosto}
              sinEntregaManual={sinSeguridad}
            />
          )}

          {/* Producto (envío de un solo producto: la pantalla de siempre) */}
          {!varios && (
          <Card className="rounded-3xl border-none shadow-sm">
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
              <CardTitle className="text-lg font-semibold text-slate-900">{t("product_info")}</CardTitle>
              <div className="flex items-center gap-2">
                {items.length === 1 && (
                  <ProductosEnvio
                    soloAgregar
                    caseId={caseData.id}
                    caseNumber={caseData.case_number}
                    locale={locale}
                    items={items}
                    adjuntos={[]}
                    onCambio={fetchCase}
                  />
                )}
                <Badge className={`${statusColors[caseData.status]} border text-[11px]`}>
                  {statusLabels[caseData.status]}
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                {[
                  { key: "product_code", label: t("product_code") },
                  { key: "hardware", label: t("hardware") },
                  { key: "brand", label: t("brand") },
                  { key: "model", label: t("model") },
                  { key: "invoice_number", label: t("invoice_number") },
                  { key: "serial_quantity", label: t("serial_quantity") },
                ].map(({ key, label }) => (
                  <div key={key}>
                    <Label className="text-xs font-medium text-slate-400 uppercase">{label}</Label>
                    {editing ? (
                      <Input value={editForm[key] || ""} onChange={(e) => setEditForm({ ...editForm, [key]: e.target.value })} />
                    ) : (
                      <p className="text-sm text-slate-700 mt-1">{caseData[key] || "—"}</p>
                    )}
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
          )}

          {/* Presupuesto previo (lib/rma/presupuesto): servicio con costo; sin
              aceptarlo, el equipo no pasa a reparación. */}
          {!caseData.despachado_at && <PresupuestoCaso caseId={caseData.id} onCambio={() => setVersionPresupuesto((v) => v + 1)} />}

          {/* Entrega -- metodo que el cliente eligio en el portal (issue #121)
              y confirmacion de que ya se llevo el equipo (issue #122). Solo
              se muestra si hay algo que mostrar: ni todos los casos pasan
              por el portal, ni todos ya eligieron. */}
          {sinSeguridad && (
            <ActasSinSeguridad
              caso={caseData}
              items={items}
              actas={actas}
              onCambio={fetchCase}
              onAdjuntarGuia={() => setGuiaDialogOpen(true)}
            />
          )}

          {(caseData.entrega_metodo || (caseData.despachado_at && !sinSeguridad)) && (
            <Card className="rounded-3xl border-none shadow-sm">
              <CardHeader>
                <CardTitle className="text-lg font-semibold text-slate-900">Entrega</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                {caseData.entrega_metodo && (
                  <div className="flex items-center gap-2">
                    {(() => {
                      const Icon = entregaIcons[caseData.entrega_metodo] || Store;
                      return <Icon className="w-4 h-4 text-slate-400" />;
                    })()}
                    <span className="text-sm font-medium text-slate-700">
                      {entregaLabels[caseData.entrega_metodo] || caseData.entrega_metodo}
                      {caseData.entrega_metodo === "ruta" && caseData.entrega_ciudad && ` — ${caseData.entrega_ciudad}`}
                      {caseData.entrega_metodo === "agencia" && caseData.entrega_agencia && ` — ${caseData.entrega_agencia}`}
                    </span>
                  </div>
                )}

                {/* Datos de contacto para armar el envio por agencia (issue
                    #124) -- entrega_datos es JSON (mysql2 ya lo devuelve
                    parseado para columnas tipo JSON, pero se tolera string
                    por si el driver cambia). */}
                {caseData.entrega_metodo === "agencia" && (() => {
                  let datos: Record<string, string> | null = null;
                  if (caseData.entrega_datos) {
                    datos = typeof caseData.entrega_datos === "string"
                      ? (() => { try { return JSON.parse(caseData.entrega_datos); } catch { return null; } })()
                      : caseData.entrega_datos;
                  }
                  if (!datos) return null;
                  return (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 space-y-2">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 text-sm">
                        <div><span className="text-slate-400">Recibe:</span> <span className="text-slate-700 font-medium">{datos.nombre || "—"}</span></div>
                        <div><span className="text-slate-400">Cédula:</span> <span className="text-slate-700 font-medium">{datos.cedula || "—"}</span></div>
                        <div><span className="text-slate-400">Teléfono:</span> <span className="text-slate-700 font-medium">{datos.telefono || "—"}</span></div>
                        <div className="sm:col-span-2"><span className="text-slate-400">Dirección:</span> <span className="text-slate-700 font-medium">{datos.direccion || "—"}</span></div>
                      </div>
                      <p className="text-xs font-semibold text-amber-700 bg-amber-100 border border-amber-200 rounded-lg px-3 py-1.5 inline-block">
                        Pago a destino — no cobrar el envío por adelantado
                      </p>
                    </div>
                  );
                })()}

                {sinSeguridad ? null : caseData.despachado_at ? (
                  <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span className="text-sm font-semibold text-emerald-800">
                      Entregado el {fechaCorta(caseData.despachado_at)}
                    </span>
                  </div>
                ) : (
                  <Button variant="outline" size="sm" onClick={handleMarcarEntregado} disabled={marcandoEntregado}>
                    {marcandoEntregado && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                    Marcar como entregado
                  </Button>
                )}
              </CardContent>
            </Card>
          )}

          <Dialog open={guiaDialogOpen} onOpenChange={(open) => { setGuiaDialogOpen(open); if (!open) { setGuiaFile(null); setErrorGuia(null); } }}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Adjuntar guía de la agencia</DialogTitle>
                <DialogDescription>
                  Antes de marcar como entregado, sube una foto o captura de la guía/comprobante de envío de {caseData.entrega_agencia || "la agencia"}. Se le enviará por correo al cliente junto con los datos del producto.
                </DialogDescription>
              </DialogHeader>
              <div>
                <Input
                  type="file"
                  accept="image/*"
                  onChange={(e) => setGuiaFile(e.target.files?.[0] || null)}
                />
                {errorGuia && <p className="text-sm text-red-600 mt-2">{errorGuia}</p>}
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setGuiaDialogOpen(false)}>{t("cancel")}</Button>
                <Button onClick={handleSubirGuia} disabled={!guiaFile || subiendoGuia}>
                  {subiendoGuia && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                  Subir y marcar como entregado
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          {/* Cliente */}
          <Card className="rounded-3xl border-none shadow-sm">
            <CardHeader>
              <CardTitle className="text-lg font-semibold text-slate-900">{t("client_info")}</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <Label className="text-xs font-medium text-slate-400 uppercase">{t("client_name")}</Label>
                  {editing ? (
                    <Input value={editForm.client_name} onChange={(e) => setEditForm({ ...editForm, client_name: e.target.value })} />
                  ) : (
                    <p className="text-sm text-slate-700 mt-1">{caseData.client_name}</p>
                  )}
                </div>
                <div>
                  <Label className="text-xs font-medium text-slate-400 uppercase">Teléfono del cliente</Label>
                  {editing ? (
                    <Input value={editForm.client_phone || ""} onChange={(e) => setEditForm({ ...editForm, client_phone: e.target.value })} />
                  ) : (
                    <p className="text-sm text-slate-700 mt-1">{caseData.client_phone || "—"}</p>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Falla y diagnóstico (con varios productos, va en cada uno; lo que
              queda acá es solo el botón de guardar la edición del cliente) */}
          {varios && editing && (
            <div className="flex flex-wrap items-center justify-end gap-3">
              {errorEdicion && (
                <p role="alert" className="text-sm text-red-600">
                  {errorEdicion}
                </p>
              )}
              <Button onClick={handleSaveEdit} disabled={saving} className="bg-blue-600 hover:bg-blue-700 text-white">
                {saving ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Save className="w-4 h-4 mr-2" />}
                {t("save_changes")}
              </Button>
            </div>
          )}
          {!varios && (
          <Card className="rounded-3xl border-none shadow-sm">
            <CardHeader>
              <CardTitle className="text-lg font-semibold text-slate-900">{t("fault_info")}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <Label className="text-xs font-medium text-slate-400 uppercase">{t("reported_fault")}</Label>
                {editing ? (
                  <Textarea value={editForm.reported_fault} onChange={(e) => setEditForm({ ...editForm, reported_fault: e.target.value })} rows={3} />
                ) : (
                  <p className="text-sm text-slate-700 mt-1">{caseData.reported_fault}</p>
                )}
              </div>
              <div>
                <Label className="text-xs font-medium text-slate-400 uppercase">{t("diagnosis")}</Label>
                {editing ? (
                  <Textarea value={editForm.diagnosis || ""} onChange={(e) => setEditForm({ ...editForm, diagnosis: e.target.value })} rows={3} />
                ) : (
                  <p className="text-sm text-slate-700 mt-1">{caseData.diagnosis || "—"}</p>
                )}
              </div>
              {/* Entrega del equipo (issue #32). Solo lectura: lo escribe
                  Seguridad al registrar el despacho, no se edita desde aca.
                  Sin esto el tecnico no tiene forma de saber, desde su propia
                  pantalla, si el equipo sigue en el taller o ya se lo llevaron. */}
              {caseData.despachado_at && (
                <div>
                  <Label className="text-xs font-medium text-slate-400 uppercase">
                    {t("despachado_at")}
                  </Label>
                  <p className="text-sm font-semibold text-emerald-700 mt-1">
                    {fechaCorta(caseData.despachado_at)}
                  </p>
                </div>
              )}
              {editing && (
                <div className="flex flex-wrap items-center justify-end gap-3">
                  {errorEdicion && (
                    <p role="alert" className="text-sm text-red-600">
                      {errorEdicion}
                    </p>
                  )}
                  <Button onClick={handleSaveEdit} disabled={saving} className="bg-blue-600 hover:bg-blue-700 text-white">
                    {saving ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Save className="w-4 h-4 mr-2" />}
                    {t("save_changes")}
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
          )}

          {/* Adjuntos */}
          <Card className="rounded-3xl border-none shadow-sm">
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle className="text-lg font-semibold text-slate-900">{t("adjuntos")}</CardTitle>
              <span className="text-xs text-slate-400">
                {t("adjuntos_count", {
                  count: (varios ? (caseData.adjuntos || []).filter((a: any) => !a.item_id) : caseData.adjuntos || []).length,
                })}
              </span>
            </CardHeader>
            <CardContent>
              <AdjuntosGaleria
                adjuntos={varios ? (caseData.adjuntos || []).filter((a: any) => !a.item_id) : caseData.adjuntos || []}
              />
            </CardContent>
          </Card>
        </div>

        {/* Timeline */}
        <div className="space-y-6">
          {caseData.origen === "portal" && (
            <Card className="rounded-3xl border-none shadow-sm">
              <CardHeader>
                <CardTitle className="text-lg font-semibold text-slate-900">{t("portal_data")}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div>
                  <Label className="text-xs font-medium text-slate-400 uppercase">{t("portal_source")}</Label>
                  <div className="mt-1">
                    <Badge className="bg-violet-100 text-violet-700 border-violet-200 text-[11px]">
                      {t("badge_portal")}
                    </Badge>
                  </div>
                </div>
                {!varios && (
                <div>
                  <Label className="text-xs font-medium text-slate-400 uppercase">{t("portal_serial")}</Label>
                  <p className="text-sm text-slate-700 mt-1 font-mono">{caseData.serial || "—"}</p>
                </div>
                )}
                {conCosto && (
                  <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                    {t("con_costo_aviso")}
                  </p>
                )}
                <div>
                  <Label className="text-xs font-medium text-slate-400 uppercase">{t("portal_contact_phone")}</Label>
                  <p className="text-sm text-slate-700 mt-1">{caseData.client_phone || "—"}</p>
                </div>
                {esExterno && (
                  <>
                    <div>
                      <Label className="text-xs font-medium text-slate-400 uppercase">{t("externo_documento")}</Label>
                      <p className="text-sm text-slate-700 mt-1 font-mono">{caseData.client_document || "—"}</p>
                    </div>
                    <div>
                      <Label className="text-xs font-medium text-slate-400 uppercase">{t("externo_email")}</Label>
                      <p className="text-sm text-slate-700 mt-1 break-all">{caseData.contacto_email || "—"}</p>
                    </div>
                    <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                      {t("externo_aviso")}
                    </p>
                  </>
                )}
                {/* Garantía CONGELADA del momento del reporte, no recalculada
                    al abrir esta pantalla. Si el técnico ve un número distinto
                    al que vio el cliente, no hay conversación posible. */}
                {!varios && (
                <div>
                  <Label className="text-xs font-medium text-slate-400 uppercase">{t("portal_warranty")}</Label>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <Badge
                      className={
                        caseData.garantia_estado === "en_garantia"
                          ? "bg-emerald-100 text-emerald-700 border-emerald-200 text-[11px]"
                          : caseData.garantia_estado === "vida_util"
                            ? "bg-violet-100 text-violet-700 border-violet-200 text-[11px]"
                            : caseData.garantia_estado === "vencida"
                              ? "bg-amber-100 text-amber-800 border-amber-200 text-[11px]"
                              : "bg-slate-100 text-slate-600 border-slate-200 text-[11px]"
                      }
                    >
                      {t(`warranty_${caseData.garantia_estado || "indeterminada"}`)}
                    </Badge>
                    {caseData.garantia_marca && (
                      <span className="text-xs text-slate-500">
                        {caseData.garantia_marca}
                        {caseData.garantia_meses ? ` · ${caseData.garantia_meses}m` : ""}
                      </span>
                    )}
                  </div>
                  {caseData.garantia_vence && (
                    <p className="mt-1 text-xs text-slate-500">
                      {t("portal_warranty_until")}{" "}
                      {String(caseData.garantia_vence).slice(0, 10)}
                    </p>
                  )}
                  {!esExterno && (!caseData.garantia_estado ||
                    caseData.garantia_estado === "indeterminada") && (
                    <p className="mt-1 text-xs text-amber-700">
                      {t("portal_warranty_todo")}
                    </p>
                  )}
                </div>
                )}
                <div className="pt-3 border-t border-slate-100">
                  <Label className="text-xs font-medium text-slate-400 uppercase">{t("odoo_refs")}</Label>
                  <div className="mt-2 space-y-2">
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-slate-500">{t("odoo_partner")}:</span>
                      <span className="text-sm font-mono text-slate-700">{caseData.odoo_partner_id || "—"}</span>
                      {caseData.odoo_partner_id && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-6 w-6 p-0"
                          onClick={() => navigator.clipboard.writeText(String(caseData.odoo_partner_id))}
                        >
                          <Copy className="w-3 h-3" />
                        </Button>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-slate-500">{t("odoo_product")}:</span>
                      <span className="text-sm font-mono text-slate-700">{caseData.odoo_product_id || "—"}</span>
                      {caseData.odoo_product_id && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-6 w-6 p-0"
                          onClick={() => navigator.clipboard.writeText(String(caseData.odoo_product_id))}
                        >
                          <Copy className="w-3 h-3" />
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          )}

          {/* Firma de RMA en las actas de Seguridad (ingreso y despacho) de
              este caso: cada rol firma la suya desde su panel. */}
          {!sinSeguridad && (
          <Card className="rounded-3xl border-none shadow-sm">
            <CardHeader>
              <CardTitle className="text-lg font-semibold text-slate-900">Firmas de las actas</CardTitle>
              <p className="text-xs text-slate-500">
                Firma de RMA en el ingreso y el despacho de Seguridad. Elige quién de RMA firma.
              </p>
            </CardHeader>
            <CardContent>
              <ActasPorFirmar rol="tecnico" rmaCaseId={caseData.id} compacto />
            </CardContent>
          </Card>
          )}

          <Card className="rounded-3xl border-none shadow-sm">
            <CardHeader>
              <CardTitle className="text-lg font-semibold text-slate-900">{t("timeline")}</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                {history.length === 0 ? (
                  <p className="text-sm text-slate-400 text-center py-4">{t("no_history")}</p>
                ) : (
                  history.map((h, idx) => (
                    <div key={h.id} className="flex gap-3">
                      <div className="flex flex-col items-center">
                        <div className={`w-3 h-3 rounded-full ${idx === history.length - 1 ? "bg-blue-500" : "bg-slate-300"}`} />
                        {idx < history.length - 1 && <div className="w-0.5 flex-1 bg-slate-200 mt-1" />}
                      </div>
                      <div className="pb-4 flex-1">
                        <div className="flex items-center gap-2">
                          {h.to_status === "reparado" ? (
                            <CheckCircle2 className="w-4 h-4 text-green-500" />
                          ) : (
                            <Clock className="w-4 h-4 text-blue-500" />
                          )}
                          <span className="text-sm font-medium text-slate-700">
                            {varios && h.item_id && (
                              <span className="block text-xs font-semibold text-slate-500">{nombreProducto(h.item_id)}</span>
                            )}
                            {h.from_status ? `${statusLabels[h.from_status] || h.from_status} → ${statusLabels[h.to_status] || h.to_status}` : statusLabels[h.to_status] || h.to_status}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 mt-1 text-xs text-slate-400">
                          <User className="w-3 h-3" />
                          <span>{h.changed_by}</span>
                          <span>•</span>
                          <Calendar className="w-3 h-3" />
                          <span>{new Date(h.created_at).toLocaleString("es-VE")}</span>
                        </div>
                        {h.notes && (
                          <p className="text-xs text-slate-500 mt-1 bg-slate-50 rounded-lg p-2">{h.notes}</p>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </CardContent>
          </Card>

          <Card className="rounded-3xl border-none shadow-sm">
            <CardContent className="p-4">
              <div className="text-xs text-slate-400 space-y-1">
                <p>{t("created")}: {new Date(caseData.created_at).toLocaleString("es-VE")}</p>
                <p>{t("updated")}: {new Date(caseData.updated_at).toLocaleString("es-VE")}</p>
                <p>{t("created_by")}: {caseData.created_by}</p>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
