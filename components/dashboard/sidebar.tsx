"use client";

import { useAuthStore } from "@/lib/stores/auth.store";
import { cidsEnPantalla } from "@/lib/adminleads/sucursal";
import { puedeVerRotacion } from "@/lib/rotacion-inventario/acceso";
import { puedeEntrarInventario, seccionEnDesarrollo } from "@/lib/inventario-fisico/tipos";
import { rolePermissions, UserRole } from "@/lib/types";
import { esRolBI } from "@/lib/auth/inteligenciaNegocio";
import { esRolMarketingElectro } from "@/lib/auth/marketingElectro";
import { RUTA_MERCADO, SECCIONES_MENU } from "@/lib/inteligencia-negocio/comercial/secciones";
import { AnimatePresence, motion } from "framer-motion";
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical } from "lucide-react";
import { permisosDe as permisosTickets } from "@/lib/tickets/tipos";
import {
  Activity,
  Wallet,
  AlertTriangle,
  Award,
  Shapes,
  BarChart3,
  Bell,
  BookOpen,
  GraduationCap,
  Boxes,
  BrainCircuit,
  Network,
  Workflow,
  UserSearch,
  UserPlus,
  Fingerprint,
  MapPinned,
  ScrollText,
  Calendar,
  Camera,
  Car,
  Container,
  ChevronDown,
  ClipboardList,
  ClipboardCheck,
  CreditCard,
  DollarSign,
  FileSearch,
  Calculator,
  FileText,
  Receipt,
  Monitor,
  Landmark,
  Banknote,
  ArrowLeftRight,
  Bitcoin,
  BookOpenCheck,
  FileCheck2,
  Globe,
  IdCard,
  LayoutDashboard,
  MessageSquarePlus,
  Pin,
  LogOut,
  Map,
  MapPin,
  Megaphone,
  MessageSquareHeart,
  Package,
  Radar,
  BarChart3 as IconoKpiContenido,
  UsersRound as IconoClientesMarketing,
  Palette,
  PieChart,
  Store,
  Search,
  Settings2,
  Tag,
  PackagePlus,
  Shield,
  Send,
  Inbox,
  PackageCheck,
  Sparkles,
  Star,
  ShieldCheck,
  Target,
  Timer,
  TrafficCone,
  TrendingDown,
  TrendingUp,
  Trophy,
  Truck,
  UserCheck,
  Hourglass,
  Gauge,
  Ban,
  Users,
  Wrench,
  X,
  Repeat,
  Warehouse,
} from "lucide-react";
import { esRolMarketingContenido } from "@/lib/auth/marketingContenido";
import Link from "next/link";
import { useParams, usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { connectSocket, getSocket } from "@/lib/socket-client";

function SortableItem({ id, isActive, accentColor, bgColor, children }: {
  id: string;
  isActive: boolean;
  accentColor: string;
  bgColor: string;
  children: React.ReactNode;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
    zIndex: isDragging ? 50 : "auto" as const,
  };
  return (
    <div ref={setNodeRef} style={style} className={`flex items-center gap-1 rounded-xl ${isDragging ? "ring-2 ring-blue-500/50" : ""}`}>
      <button
        {...attributes}
        {...listeners}
        className="p-1.5 text-slate-500 hover:text-slate-300 cursor-grab active:cursor-grabbing flex-shrink-0"
        tabIndex={-1}
      >
        <GripVertical size={14} />
      </button>
      <div className="flex-1 min-w-0">{children}</div>
    </div>
  );
}

export function Sidebar({
  open,
  onToggle,
  soloSecciones,
}: {
  open: boolean;
  onToggle: () => void;
  /**
   * Reemplaza las secciones del rol por estas (ej. el Gerente de Marca sin
   * marcas asignadas ve solo `gm_sin_marcas`). Sin esto, las del rol.
   */
  soloSecciones?: string[];
}) {
  const { user, logout } = useAuthStore();
  const pathname = usePathname();
  const t = useTranslations("sidebar");

  // Estados para los menús desplegables
  const [isReportsOpen, setIsReportsOpen] = useState(false);
  const [isClasificacionOpen, setIsClasificacionOpen] = useState(false);
  const [isLeadsOpen, setIsLeadsOpen] = useState(false);
  const [isAuditOpen, setIsAuditOpen] = useState(false);
  const [isComprasOpen, setIsComprasOpen] = useState(false);
  const [isVentasOpen, setIsVentasOpen] = useState(false);
  const [isCxCOpen, setIsCxCOpen] = useState(false);
  const [isMarketingOpen, setIsMarketingOpen] = useState(false);
  const [isAdministracionOpen, setIsAdministracionOpen] = useState(false);
  const [isITOpen, setIsITOpen] = useState(false);
  const [isRRHHOpen, setIsRRHHOpen] = useState(false);
  const [isBIOpen, setIsBIOpen] = useState(false);
  // Abierto al entrar directo a una de sus secciones.
  const enMercado = !!pathname?.includes(RUTA_MERCADO);
  const [isMercadoOpen, setIsMercadoOpen] = useState(enMercado);
  // Al entrar directo a una sección, el menú se corre hasta ella si quedó fuera de la vista.
  const mostrarActiva = useCallback((el: HTMLAnchorElement | null) => el?.scrollIntoView({ block: "nearest" }), []);
  const [isGMOpen, setIsGMOpen] = useState(false);
  const [isRmaAlmacenOpen, setIsRmaAlmacenOpen] = useState(false);
  const [isSeguridadOpen, setIsSeguridadOpen] = useState(false);
  const [isMercanciaOpen, setIsMercanciaOpen] = useState(false);
  const [isAlmacenOpen, setIsAlmacenOpen] = useState(false);

  useEffect(() => {
    const isMobile = window.matchMedia("(max-width: 767px)").matches;
    if (open && isMobile) {
      document.body.style.overflow = "hidden";
      document.documentElement.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
      document.documentElement.style.overflow = "";
    }
    return () => {
      document.body.style.overflow = "";
      document.documentElement.style.overflow = "";
    };
  }, [open]);

  const [isEditingSidebar, setIsEditingSidebar] = useState(false);
  const [sidebarOrder, setSidebarOrder] = useState<string[]>([]);
  // Acceso a "Reportes Comerciales": se pregunta al servidor (lista de correos
  // en una env NO pública) para no depender del bundle del cliente.
  const [puedeReportesComerciales, setPuedeReportesComerciales] = useState(false);
  // Acceso al Agente IA: lo decide el SuperAdmin por rol (/api/agenteia/acceso).
  const [puedeAgenteIA, setPuedeAgenteIA] = useState(false);
  // Notas de crédito (lib/notas-credito): quien es responsable de un paso, por
  // correo, y el SuperAdmin. `pendientes` = las que esperan a la sesión.
  const [notasCredito, setNotasCredito] = useState({ puede: false, pendientes: 0 });
  // Manual y Tutorial del rol (lib/manuales): salen en el menú cuando Procesos
  // publicó al menos uno para el rol de la sesión.
  const [manualesRol, setManualesRol] = useState({ manual: 0, tutorial: 0 });

  // Solicitudes de nota de crédito de RMA enviadas al Super Admin (contador
  // del menú RMA).
  const [ncPendientes, setNcPendientes] = useState(0);
  useEffect(() => {
    if (user?.role !== "superAdmin") return;
    const cargar = () =>
      fetch("/api/rma/nota-credito?conteo=1")
        .then((r) => r.json())
        .then((j) => setNcPendientes(Number(j?.pendientes) || 0))
        .catch(() => {});
    cargar();
  }, [user]);

  // Diseño: cuántos flyers tiene por diseñar (contador de "Banco de Flyers").
  // Se vuelve a pedir al cambiar de pantalla (subió uno) y cada minuto.
  const esDisenador = String(user?.role || "").toLowerCase().trim() === "diseñador";
  const [flyersPorDisenar, setFlyersPorDisenar] = useState(0);
  useEffect(() => {
    if (!esDisenador) return;
    const cargar = () =>
      fetch("/api/adminleads/banco-imagenes/solicitudes?vista=conteo")
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => j && setFlyersPorDisenar(Number(j.porDisenar) || 0))
        .catch(() => {});
    cargar();
    const t = setInterval(cargar, 60_000);
    return () => clearInterval(t);
  }, [esDisenador, pathname]);

  // «Mis marcas» del vendedor (ticket #16): sale solo si el SuperAdmin le
  // asignó alguna marca en Gerencia de Marca › Configuración.
  const rolSesion = String(user?.role || "").toLowerCase().trim();
  const esVendedorSesion = rolSesion === "seller" || rolSesion === "vendedor";
  const [vendedorConMarcas, setVendedorConMarcas] = useState(false);
  useEffect(() => {
    if (!esVendedorSesion) return;
    fetch("/api/gerente-marca/asignaciones")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setVendedorConMarcas(Array.isArray(j?.asignaciones) && j.asignaciones.length > 0))
      .catch(() => {});
  }, [esVendedorSesion]);

  // Tickets de soporte (lib/tickets): los que tienen algo sin ver para la
  // sesión. Se vuelve a pedir al cambiar de pantalla y cuando alguien toca uno.
  // Los desarrolladores y Gabriel los ven en el header (CampanaTickets), no aquí.
  const [ticketsSinVer, setTicketsSinVer] = useState(0);
  const uidSesion = user?.uid || user?.id;
  const ticketsEnHeader = permisosTickets(user?.email).veTodo;
  useEffect(() => {
    if (!uidSesion || ticketsEnHeader) return;
    const cargar = () =>
      fetch("/api/tickets?resumen=1")
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => j && setTicketsSinVer(Number(j.sinVer) || 0))
        .catch(() => {});
    cargar();
    const socket = connectSocket(uidSesion);
    socket.on("tickets_actualizados", cargar);
    return () => { socket.off("tickets_actualizados", cargar); };
  }, [uidSesion, pathname, ticketsEnHeader]);

  useEffect(() => {
    if (!user) return;
    fetch("/api/reportes-comerciales/acceso")
      .then((r) => r.json())
      .then((j) => setPuedeReportesComerciales(Boolean(j?.puede)))
      .catch(() => {});
    fetch("/api/agenteia/acceso")
      .then((r) => r.json())
      .then((j) => setPuedeAgenteIA(Boolean(j?.puede)))
      .catch(() => {});
    fetch("/api/notas-credito?acceso=1")
      .then((r) => r.json())
      .then(async (j) => {
        if (!j?.puede) return;
        const c = await fetch("/api/notas-credito?conteo=1").then((r) => r.json()).catch(() => ({}));
        setNotasCredito({ puede: true, pendientes: Number(c?.pendientes) || 0 });
      })
      .catch(() => {});
    fetch("/api/manuales?resumen=1")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j && setManualesRol({ manual: Number(j.manual) || 0, tutorial: Number(j.tutorial) || 0 }))
      .catch(() => {});
  }, [user]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  useEffect(() => {
    const uid = user?.uid || user?.id;
    if (!uid) return;
    fetch(`/api/user/sidebar-order?userId=${uid}`)
      .then((r) => r.json())
      .then((json) => {
        if (json.success && json.data.order?.length > 0) {
          setSidebarOrder(json.data.order);
        }
      })
      .catch(() => {});
  }, [user]);

  useEffect(() => {
    const uid = user?.uid || user?.id;
    if (!uid) return;
    const socket = connectSocket(uid);
    const handler = (data: { order: string[] }) => setSidebarOrder(data.order);
    socket.on("sidebar_order_updated", handler);
    return () => { socket.off("sidebar_order_updated", handler); };
  }, [user]);

  const params = useParams();
  const locale = params?.locale || "es";
  const userName = user?.name || "Usuario";
  const router = useRouter();
  const navRef = useRef<HTMLElement>(null);

  const handleSidebarWheel = useCallback((e: React.WheelEvent) => {
    const nav = navRef.current;
    if (!nav) return;
    const { scrollTop, scrollHeight, clientHeight } = nav;
    const atTop = scrollTop === 0 && e.deltaY < 0;
    const atBottom = scrollTop + clientHeight >= scrollHeight - 1 && e.deltaY > 0;
    if (!atTop && !atBottom) {
      e.preventDefault();
      nav.scrollTop += e.deltaY;
    }
  }, []);

  // Prevención de renderizado si no hay usuario
  if (!user) return null;

  const userRole = user.role;
  const userCids = cidsEnPantalla(user as any);
  // En la tabla `roles` el nombre puede venir con otras mayúsculas que el enum
  // ("Recursos Humanos" vs "recursos humanos"): sin esto el menú salía vacío.
  const permissions =
    rolePermissions[userRole as UserRole] ??
    Object.entries(rolePermissions).find(([k]) => k.toLowerCase().trim() === String(userRole).toLowerCase().trim())?.[1];
  if (!permissions) return null;

  // Extraemos las secciones permitidas de forma segura
  const allowedSections = soloSecciones ? [...soloSecciones] : [...(permissions.sections || [])];

  // "Reportes Comerciales" no se resuelve solo por rol: la encargada es una
  // vendedora concreta (lista blanca por correo). El servidor decide; aquí solo
  // se agrega la sección si respondió que sí (ver /api/reportes-comerciales/acceso).
  if (!soloSecciones && puedeReportesComerciales && !allowedSections.includes("reportes_comerciales")) {
    allowedSections.push("reportes_comerciales");
  }
  if (!soloSecciones && puedeAgenteIA && !allowedSections.includes("agenteia")) {
    allowedSections.push("agenteia");
  }
  if (!soloSecciones && notasCredito.puede && !allowedSections.includes("notas_credito")) {
    allowedSections.push("notas_credito");
  }
  if (!soloSecciones && manualesRol.manual > 0) allowedSections.push("manual_rol");
  if (!soloSecciones && manualesRol.tutorial > 0) allowedSections.push("tutorial_rol");

  // Definición del menú base
  const menuItems = [
    { id: "alert", label: t("alertas"), icon: Bell, slug: "/alert" },
    { id: "cxc_alerts", label: "Alertas CxC", icon: AlertTriangle, slug: "/alertas" },
    { id: "dashboard", label: t("dashboard"), icon: LayoutDashboard, slug: "" },
    // Centro de mando del SuperAdmin: gráficas de ventas, cobranza, inventario, RMA y RRHH (lib/graficas).
    { id: "graficas", label: "Centro de mando", icon: PieChart, slug: "/graficas" },
    { id: "actividad", label: t("actividades"), icon: Calendar, slug: "/actividad" },
    { id: "stoplight_reports", label: t("stoplight_report"), icon: BarChart3, slug: "/StoplightReport" },
    { id: "users", label: t("usuarios"), icon: Users, slug: "/usuarios" },
    { id: "seller_map", label: t("mapa_clientes"), icon: Map, slug: "/vendedores" },
    { id: "cuota", label: t("cuota"), icon: FileText, slug: "/cuota" },
    { id: "inventory", label: t("inventario"), icon: Package, slug: "/inventory" },
    // Inteligencia de Negocio: días promedio de cobro, inventario y pago.
    { id: "bi_dias_promedio", label: "Días promedio", icon: Timer, slug: "/dias-promedio" },
    // Productos en camino y si ya se vendieron en la sede (lib/inteligencia-negocio/porLlegar.ts).
    { id: "bi_por_llegar", label: "Por llegar", icon: Truck, slug: "/por-llegar" },
    // El Dashboard de Productos de AdminLeads (rotación de SKUs), para BI fuera del desplegable Leads.
    { id: "bi_rotacion_productos", label: "Rotación productos", icon: Boxes, slug: "/adminleads/dashboard", absoluteHref: true },
    { id: "agenteia", label: t("agente_ia"), icon: BrainCircuit, slug: "/agenteia" },
    { id: "manuales", label: "Manuales", icon: BookOpen, slug: "/manuales", absoluteHref: true },
    // Manual y Tutorial de cada rol: lo que Procesos publicó para él (lib/manuales).
    { id: "manual_rol", label: "Manual", icon: BookOpen, slug: "/manuales", absoluteHref: true },
    { id: "tutorial_rol", label: "Tutorial", icon: GraduationCap, slug: "/manuales/tutorial", absoluteHref: true },
    // Organigrama con las actividades de cada cargo (SuperAdmin, Procesos y RRHH).
    { id: "organigrama", label: "Organigrama", icon: Network, slug: "/organigrama", absoluteHref: true },
    // Flujogramas de procesos (SuperAdmin, Procesos y RRHH).
    { id: "flujogramas", label: "Flujogramas", icon: Workflow, slug: "/flujogramas", absoluteHref: true },
    // Matriz de rastreo de selección de personal de RRHH (lib/seleccion/).
    { id: "seleccion_personal", label: "Selección de personal", icon: UserSearch, slug: "/recursos_humanos/seleccion", absoluteHref: true },
    // Solicitudes de personal: gerente pide, SuperAdmin aprueba, RRHH busca (lib/solicitudes-personal/).
    { id: "solicitudes_personal", label: "Solicitudes de personal", icon: UserPlus, slug: "/solicitudes-personal", absoluteHref: true },
    // Asistencia por biométrico de RRHH: Excel del equipo, retardos y ausencias (lib/asistencia/).
    { id: "asistencia", label: "Asistencia", icon: Fingerprint, slug: "/recursos_humanos/asistencia", absoluteHref: true },
    // Rutagrama de los nuevos ingresos: enlace para el trabajador, mapa y planilla LOPCYMAT (lib/rutagrama/).
    { id: "rutagrama", label: "Rutagrama", icon: MapPinned, slug: "/recursos_humanos/rutagrama", absoluteHref: true },
    // Políticas, acuerdos y circulares de la empresa (lib/politicas/permisos.ts).
    { id: "politicas", label: "Políticas y Acuerdos", icon: ScrollText, slug: "/politicas", absoluteHref: true },
    {
      id: "notas_credito",
      label: `Notas de crédito${notasCredito.pendientes ? ` (${notasCredito.pendientes})` : ""}`,
      icon: FileCheck2,
      slug: "/notas-credito",
      absoluteHref: true,
    },
    { id: "integraciondepago", label: t("integracion_pago"), icon: CreditCard, slug: "/integraciondepago" },
    { id: "clientes", label: t("clientes"), icon: UserCheck, slug: "/clientes" },
    { id: "catalogo", label: t("catalogo"), icon: Boxes, slug: "/catalogo" },
    { id: "leads", label: t("leads"), icon: UserCheck, slug: "/leads" },
    { id: "MapaClientes", label: t("mapa_de_clientes"), icon: Map, slug: "/mapa_clientes" },
    { id: "cierres", label: t("cierres"), icon: FileText, slug: "/Cierres" },
    { id: "top_clientes", label: t("top_clientes"), icon: Trophy, slug: "/top-clientes" },
    { id: "cuentas_por_cobrar", label: t("cuentas_por_cobrar"), icon: DollarSign, slug: "/cuentas-por-cobrar" },
    { id: "cxc_contado_credito", label: t("cxc_contado_credito"), icon: PieChart, slug: "/cuentas-por-cobrar/contado-credito", absoluteHref: true },
    { id: "cxc_pago_clientes", label: "Pago de Clientes", icon: Wallet, slug: "/pago-clientes" },
    // El menú del rol Cuentas por Cobrar sale de esta lista (el submenú de más
    // abajo es el de SuperAdmin): sin estas dos entradas, esas páginas solo
    // se alcanzaban escribiendo la URL.
    { id: "cxc_clasificacion_clientes", label: "Clasificación de Clientes", icon: UserCheck, slug: "/cuentas-por-cobrar/clasificacion-clientes", absoluteHref: true },
    { id: "cxc_tiempo_cobro", label: "Tiempo de Cobro", icon: Hourglass, slug: "/cuentas-por-cobrar/tiempo-cobro", absoluteHref: true },
    { id: "cxc_incobrables", label: "Incobrables", icon: Ban, slug: "/cuentas-por-cobrar/incobrables", absoluteHref: true },
    { id: "cxc_sobregiro", label: "Sobregiro", icon: Gauge, slug: "/cuentas-por-cobrar/sobregiro", absoluteHref: true },
    // El "Facturación de Productos" de Odoo de cualquier mes (lib/cxc/facturadoDetallado.ts).
    { id: "cxc_facturado_detallado", label: "Facturado detallado", icon: FileText, slug: "/cuentas-por-cobrar/facturado-detallado", absoluteHref: true },
    // Pagos que reportan los clientes desde Mi cuenta de la tienda web (lib/cxc/pagosReportados.ts).
    { id: "cxc_pagos_reportados", label: "Pagos reportados", icon: Wallet, slug: "/cuentas-por-cobrar/pagos-reportados", absoluteHref: true },
    // Conciliación Binance de solo lectura para el rol CxC (la de Administración es admin_binance).
    { id: "cxc_binance", label: "Conciliación Binance", icon: Bitcoin, slug: "/cuentas-por-cobrar/binance", absoluteHref: true },
    // Comprobantes de la conciliacion bancaria: CxC los sube y ve en que quedaron (Administracion concilia).
    { id: "cxc_bancos", label: "Comprobantes bancarios", icon: Banknote, slug: "/cuentas-por-cobrar/bancos", absoluteHref: true },
    { id: "estado_cuenta", label: t("estado_cuenta"), icon: FileText, slug: "/estado-cuenta" },
    { id: "referencia_comercial", label: "Referencia Comercial", icon: FileText, slug: "/referencia-comercial" },
    { id: "cxc_search", label: "Buscar Facturas", icon: Search, slug: "/buscar" },
    { id: "cxc_top_clients", label: "Top Clientes / Vendedor", icon: Users, slug: "/top-clientes-vendedor" },
    { id: "spiff", label: t("spiff"), icon: Award, slug: "/spiff" },
    { id: "planificacion_visitas", label: "Planificación de visitas", icon: MapPin, slug: "/planificacion" },
    { id: "reporte_diario", label: t("reporte_diario"), icon: ClipboardList, slug: "/reporte-diario" },
    { id: "reporte_ventas", label: t("reporte_ventas"), icon: BarChart3, slug: "/reporte-ventas" },
    // Lo que Caracas le compró a Valencia y cuánto sigue allá sin despachar (lib/ventas/mercanciaValencia.ts).
    { id: "mercancia_valencia", label: "Mercancía comprada a Valencia", icon: Warehouse, slug: "/mercancia-valencia", cidsOnly: 10 },
    // Semáforo de clientes: cartera en verde/amarillo/rojo contra su historial (lib/semaforo-clientes).
    { id: "semaforo_clientes", label: "Semáforo de clientes", icon: TrafficCone, slug: "/semaforo-clientes", absoluteHref: true },
    // Perfiles que los clientes escriben en «Mi cuenta» de la tienda web (lib/tienda-web/clientes/perfilesPanel.ts).
    { id: "perfiles_clientes", label: "Perfiles de clientes", icon: IdCard, slug: "/perfiles-clientes", absoluteHref: true },
    // Cupo de crédito: consumo del límite por cliente, vendedor (equipo) y zona, con histórico (lib/cupo-credito).
    { id: "cupo_credito", label: "Cupo de crédito", icon: CreditCard, slug: "/cupo-credito", absoluteHref: true },
    // Rotación de inventario: productos en verde/amarillo/rojo por días sin venta y apoyo de las marcas (lib/rotacion-inventario).
    { id: "rotacion_inventario", label: "Rotación de inventario", icon: Hourglass, slug: "/rotacion-inventario", absoluteHref: true },
    // Precios faltantes de la tienda web: lo publicado sin precio en la lista de la sede (lib/tienda-web/preciosFaltantes.ts).
    { id: "precios_tienda", label: "Precios faltantes de la tienda", icon: Tag, slug: "/precios-tienda", absoluteHref: true },
    { id: "metas_marca", label: t("metas_marca"), icon: Target, slug: "/metas-marca" },
    { id: "stock_marca", label: t("stock_marca"), icon: Boxes, slug: "/stock-marca" },
    { id: "sorteo_caracas", label: t("sorteo_caracas"), icon: Trophy, slug: "/sorteo" },
    // Respuestas de la encuesta pública a clientes (landing "Queremos conocer su opinión").
    { id: "opiniones", label: t("opiniones"), icon: MessageSquareHeart, slug: "/opiniones" },
    { id: "reportes_comerciales", label: t("reportes_comerciales"), icon: BarChart3, slug: "/reportes-comerciales", absoluteHref: true },
    { id: "ordenes_compra", label: "Órdenes de compra", icon: PackageCheck, slug: "/ordenes" },
    // Packing lists: Compras los carga y Almacen los recibe (antes iban por correo).
    { id: "recepcion_packing", label: t("recepcion_packing"), icon: Container, slug: "/compras/packing-list", absoluteHref: true },
    { id: "sugeridos", label: t("sugerencia_compras"), icon: Package, slug: "/sugeridos" },
    { id: "menor_rotacion", label: t("menor_rotacion"), icon: TrendingDown, slug: "/menor_rotacion" },
    { id: "mayor_rotacion", label: t("mayor_rotacion"), icon: TrendingUp, slug: "/mayor_rotacion" },
    { id: "pareto_80_20", label: t("pareto_80_20"), icon: PieChart, slug: "/pareto-80-20" },
    // La misma clasificación de clientes de Inteligencia de Negocio, con el prompt de Compras.
    { id: "clasificacion_clientes_compras", label: "Clasificación de clientes", icon: Store, slug: "/clasificacion-clientes" },
    { id: "moq", label: t("moq"), icon: Settings2, slug: "/moq" },
    // Excel de asignación por sede → precio definitivo en las listas de Valencia y Caracas (lib/compras/actualizacionPrecios).
    { id: "actualizacion_precios", label: "Actualización de precios", icon: Tag, slug: "/actualizacion-precios" },
    // Factura de compra → qué SKU no están en Odoo y crearlos (lib/compras/validarFactura).
    { id: "validar_factura", label: "Validar factura", icon: PackagePlus, slug: "/validar-factura" },
    { id: "cobertura", label: t("cobertura_stock"), icon: Shield, slug: "/cobertura" },
    { id: "rotacion_categoria", label: t("rotacion_categoria"), icon: PieChart, slug: "/rotacion-categoria" },
    { id: "tendencia", label: t("tendencia_ventas"), icon: BarChart3, slug: "/tendencia" },
    // Cómo recibe el cliente cada pedido: lo carga el vendedor (o el asistente
    // de ventas por él) y Almacén lo usa en el egreso (lib/ventas/metodoRetiro).
    { id: "metodo_retiro", label: t("metodo_retiro"), icon: Truck, slug: "/metodo-retiro" },
    // Alta de clientes en Odoo con RIF/teléfono/correo validados (lib/clientes-odoo).
    { id: "crear_cliente", label: t("crear_cliente"), icon: UserPlus, slug: "/crear-cliente" },
    // Casos de RMA de los clientes del vendedor, solo lectura (lib/rma/vendedor).
    { id: "rma_seller", label: t("rma_clientes"), icon: Wrench, slug: "/casos-rma" },
    // Tickets de sus clientes cuyo equipo no llega; avisa a los 3 días hábiles (lib/rma/porLlegarVendedor).
    { id: "rma_por_llegar_seller", label: t("rma_por_llegar_clientes"), icon: Inbox, slug: "/equipos-por-llegar" },
    // Buscar factura de RMA, solo la sede de su cids (app/api/rma/buscar-factura).
    { id: "buscar_factura_seller", label: t("rma_buscar_factura_vendedor"), icon: FileSearch, slug: "/buscar-factura" },
    { id: "rma", label: t("rma"), icon: Wrench, slug: "/rma", absoluteHref: true },
    // Inventario de RMA separado por procedencia del equipo.
    // Tickets abiertos cuyo equipo todavía no llegó (lib/rma/plazos.ts).
    { id: "rma_por_llegar", label: t("rma_por_llegar"), icon: Inbox, slug: "/rma/por-llegar", absoluteHref: true },
    // Buscar factura o serial: valida si el equipo se compró en la empresa.
    { id: "rma_buscar_factura", label: t("rma_buscar_factura"), icon: FileSearch, slug: "/rma/buscar-factura", absoluteHref: true },
    // Precios del servicio con costo, con que se arma el presupuesto previo (lib/rma/presupuesto).
    { id: "rma_tabulador", label: t("rma_tabulador"), icon: Calculator, slug: "/rma/tabulador", absoluteHref: true },
    { id: "rma_inventario_supricom", label: t("rma_inventario_supricom"), icon: PackageCheck, slug: "/rma/inventario/supricom", absoluteHref: true },
    { id: "rma_inventario_externo", label: t("rma_inventario_externo"), icon: Globe, slug: "/rma/inventario/externo", absoluteHref: true },
    // Personal de RMA: lo registra RMA ("Recibio por RMA" del ingreso), no Seguridad.
    { id: "rma_personal", label: t("seg_personal"), icon: Users, slug: "/rma/personal", absoluteHref: true },
    // Rol Almacen (issue #42): entradas planas, no un desplegable. Seguridad
    // ve la misma ruta de egresos dentro de su grupo "Mercancia"; esta es la
    // version que ve Almacen, que no tiene el resto de ese grupo ni el de RMA.
    { id: "almacen_recepcion", label: t("almacen_recepcion"), icon: Container, slug: "/seguridad/mercancia/recepcion", absoluteHref: true },
    { id: "almacen_egresos", label: t("almacen_egresos"), icon: Truck, slug: "/seguridad/mercancia/egreso", absoluteHref: true },
    { id: "almacen_ordenes", label: t("almacen_ordenes"), icon: ClipboardList, slug: "/seguridad/mercancia/ordenes", absoluteHref: true },
    // Catalogos que alimentan los selects del formulario de egreso — antes
    // solo se llegaba con el enlace "Gestionar..." dentro del formulario, se
    // agregan tambien al menu para que se puedan administrar sin tener que
    // empezar un registro primero.
    // Personal de Almacen (almacenistas + choferes): cada rol registra solo a
    // su propia gente, en su propia seccion "Personal".
    { id: "almacen_personal", label: t("seg_personal"), icon: IdCard, slug: "/seguridad/mercancia/personal", absoluteHref: true },
    { id: "almacen_unidades", label: t("almacen_unidades"), icon: Car, slug: "/seguridad/mercancia/unidades", absoluteHref: true },
    // Mantenimiento de camiones y montacargas (lib/mantenimiento/tipos).
    { id: "almacen_mantenimiento", label: t("almacen_mantenimiento"), icon: Wrench, slug: "/seguridad/mercancia/mantenimiento", absoluteHref: true },
    // Almacén firma su parte (opcional) de las actas de RMA desde su panel.
    { id: "almacen_actas_rma", label: t("almacen_actas_rma"), icon: FileText, slug: "/seguridad/mercancia/actas-rma", absoluteHref: true },
    // Inventario físico del Central de Valencia (lib/inventario-fisico): lo
    // dirige el Gerente de Operaciones; los que cuentan entran con el QR de la
    // jornada, sin usuario del panel. Quién lo ve lo decide
    // puedeEntrarInventario (abajo), no cidsOnly.
    { id: "inventario_fisico", label: t("inventario_fisico"), icon: ClipboardCheck, slug: "/inventario-fisico", absoluteHref: true },
    // Seguridad vive en /seguridad, fuera del dashboard, igual que RMA. Se
    // llega desde el panel en vez de por un subdominio propio.
    { id: "rma_nota_credito", label: t("nota_credito"), icon: FileText, slug: "/rma/nota-credito", absoluteHref: true },
    { id: "rma_salida", label: t("salida_rma"), icon: Truck, slug: "/rma/salida", absoluteHref: true },
    { id: "sales_dashboard", label: "Dashboard", icon: LayoutDashboard, slug: "/dashboard" },
    { id: "adminleads", label: t("dashboard_leads"), icon: Target, slug: "", adminLeadsOnly: true },
    { id: "catalogo_adminleads", label: t("catalogo"), icon: Boxes, slug: "/catalogo", adminLeadsOnly: true },
    { id: "monitoreo_leads", label: t("monitoreo_leads"), icon: Target, slug: "/monitoreo_leads", adminLeadsOnly: true },
    { id: "cierres_adminleads", label: t("cierres"), icon: FileText, slug: "/cierres", adminLeadsOnly: true },
    { id: "recompra_adminleads", label: "Recompra de clientes", icon: Repeat, slug: "/recompra", adminLeadsOnly: true },
    { id: "compras_mes_adminleads", label: "Clientes del mes", icon: UserCheck, slug: "/clientes-mes", adminLeadsOnly: true },
    { id: "configuracion_leads", label: t("configuracion"), icon: Settings2, slug: "/configuracion", adminLeadsOnly: true },
    // Material POP: inventario de material publicitario. Solo lo ve AdminLeads
    // de Valencia (cids=9) y superAdmin — el middleware impone el corte.
    { id: "material_pop", label: t("material_pop"), icon: Package, slug: "/material-pop", adminLeadsOnly: true, cidsOnly: 9 },
    // El vendedor de Valencia no administra el inventario: solo solicita
    // material. Misma ruta relativa, distinto basePath.
    { id: "material_pop_seller", label: t("material_pop"), icon: Package, slug: "/material-pop", cidsOnly: 9 },
    { id: "banco_imagenes_seller", label: "Banco de Flyers", icon: Camera, slug: "/banco-imagenes" },
    { id: "banco_imagenes", label: "Banco de Flyers", icon: Camera, slug: "/banco-imagenes" },
    { id: "vista_custom", label: "Plan de Contenido", icon: Calendar, slug: "/vista-custom" },
    { id: "frecuencia_cpm", label: "Frecuencia CPM", icon: Calendar, slug: "/frecuencia-cpm" },
    // Competencia en redes (lib/marketing/competencia.ts): vive en /adminleads.
    { id: "competencia_redes", label: "Competencia en redes", icon: Radar, slug: "/adminleads/competencia", absoluteHref: true },
    { id: "kpi_contenido", label: "KPI de contenido", icon: IconoKpiContenido, slug: "/adminleads/kpi-contenido", absoluteHref: true },
    { id: "clientes_marketing", label: "Clientes", icon: IconoClientesMarketing, slug: "/adminleads/clientes", absoluteHref: true },
    { id: "catalogo_disenador", label: "Productos", icon: Boxes, slug: "/productos" },
    // "Packing List": calendario de lo que llego y va a llegar al almacen, solo
    // fecha y productos.
    // Diseñador y AdminLeads de Valencia; misma pagina para los dos roles.
    { id: "llegadas_disenador", label: t("llegadas"), icon: PackageCheck, slug: "/disenador/llegadas", absoluteHref: true, cidsOnly: [9, 10] },
    { id: "catalogo_disenos", label: "KPI de Diseños", icon: Palette, slug: "/disenos" },
    { id: "editor_ia_disenador", label: "Editor con IA", icon: Sparkles, slug: "/editor-ia" },
    // Cantidad de clientes por estado, en 3D; el país sale del cids (API).
    { id: "mapa_clientes_disenador", label: "Mapa de clientes", icon: MapPinned, slug: "/mapa-clientes" },
    // El mismo mapa (solo cantidades) en la ruta común, para AdminLeads (lib/mapaClientes/acceso.ts).
    { id: "mapa_clientes_adminleads", label: "Mapa de clientes", icon: MapPinned, slug: "/mapa-clientes", absoluteHref: true },
    // absoluteHref: estas dos apuntan siempre a /administracion, sin depender del
    // basePath del rol. Asi tambien funcionan para superadmin, cuyo basePath es
    // /superadmin y generaria enlaces rotos con slugs relativos.
    // El id se mantiene ("salud_financiera") porque es la clave de permiso en
    // lib/types.ts; solo cambia la etiqueta, que ahora cubre el indice completo.
    { id: "salud_financiera", label: "Salud Administrativa", icon: Activity, slug: "/administracion", absoluteHref: true },
    { id: "gastos_presupuesto", label: "Gastos y Presupuesto", icon: Wallet, slug: "/administracion/gastos", absoluteHref: true },
    // Modulos de solo lectura del rol Administracion (lib/administracion/).
    { id: "admin_cxp", label: "Cuentas por Pagar", icon: Receipt, slug: "/administracion/cuentas-por-pagar", absoluteHref: true },
    { id: "admin_tesoreria", label: "Tesorería y Bancos", icon: Landmark, slug: "/administracion/tesoreria", absoluteHref: true },
    { id: "admin_binance", label: "Conciliación Binance", icon: Bitcoin, slug: "/administracion/binance", absoluteHref: true },
    { id: "admin_bancos", label: "Conciliación bancaria", icon: Banknote, slug: "/administracion/bancos", absoluteHref: true },
    { id: "admin_intercompania", label: "Pagos entre sedes", icon: ArrowLeftRight, slug: "/administracion/intercompania", absoluteHref: true },
    { id: "admin_fiscal", label: "Fiscal", icon: FileText, slug: "/administracion/fiscal", absoluteHref: true },
    { id: "admin_contabilidad", label: "Contabilidad y cierre", icon: BookOpenCheck, slug: "/administracion/contabilidad", absoluteHref: true },
    // Gerente de Marca (lib/gerente-marca/): sus marcas, en Valencia y Caracas.
    { id: "gm_dashboard", label: t("dashboard"), icon: LayoutDashboard, slug: "" },
    { id: "gm_inventario", label: "Inventario por marca", icon: Package, slug: "/inventario" },
    { id: "gm_antiguedad", label: "Antigüedad de inventario", icon: Timer, slug: "/antiguedad" },
    { id: "gm_metas", label: "Meta del mes", icon: Target, slug: "/metas" },
    { id: "gm_ventas", label: "Ventas por marca", icon: TrendingUp, slug: "/ventas" },
    { id: "gm_clientes", label: "Clientes y vendedores", icon: Users, slug: "/clientes" },
    { id: "gm_banco_imagenes", label: "Banco de Flyers", icon: Camera, slug: "/banco-imagenes" },
    // Única sección del Gerente de Marca mientras no tiene marcas asignadas.
    { id: "gm_sin_marcas", label: "Mis marcas", icon: Award, slug: "" },
    // SuperAdmin: lo que ve cada Gerente de Marca y a quién se le asigna cada marca.
    { id: "gerencia_marca", label: "Gerencia de Marca", icon: Award, slug: "/gerente_marca", absoluteHref: true },
  ];

  const getBasePath = () => {
    const normalizedRole = userRole?.toLowerCase().trim();
    switch (normalizedRole) {
      case "superadmin":
        return `/${locale}/superadmin`;
      case "seller":
      case "vendedor":
        return `/${locale}/vendedores`;
      case "adminleads":
      case "marketing y contenido":
        return `/${locale}/adminleads`;
      case "gerente_venta":
      case "gerenciaventas":
      case "gerencia de ventas":
        return `/${locale}/gerente_venta`;
      case "asistente de ventas":
        return `/${locale}/gerente_venta`;
      case "gerente_operaciones":
      case "gerencia de operaciones":
      case "gerente de operaciones":
        return `/${locale}/gerente_operaciones`;
      case "compras":
        return `/${locale}/compras`;
      case "rma":
        return `/${locale}/rma`;
      // Su Dashboard es el de Seguridad (/seguridad), no el general.
      case "seguridad":
        return `/${locale}/seguridad`;
      case "cuentas por cobrar":
        return `/${locale}/cuentas-por-cobrar`;
      // Inteligencia de Negocio: las mismas pantallas del SuperAdmin, en solo lectura.
      case "inteligencia de negocio":
        return `/${locale}/inteligencia_negocio`;
      case "gerente de marca":
        return `/${locale}/gerente_marca`;
      case "marketing y electrodomesticos":
        return `/${locale}/marketing_electrodomesticos`;
      case "it":
        return `/${locale}/notas-credito`;
      case "diseñador":
        return `/${locale}/disenador`;
      case "administración":
        // Su pantalla de inicio es Salud Administrativa (/administracion). El
        // rol no tiene el item "Dashboard" (lib/types.ts): ese es el tablero
        // de ventas del SuperAdmin, y ademas resolvia a la misma URL que
        // Salud Administrativa y el sidebar marcaba los dos activos.
        return `/${locale}/administracion`;
      default:
        return `/${locale}/dashboard`;
    }
  };

  const basePath = getBasePath();

  // Verificamos permisos para desplegables específicos
  const hasReportsPermission = allowedSections.includes("reports");
  const hasAdminLeadsPermission = allowedSections.includes("adminleads"); // Controla si se ve el menú "Leads"
  const hasAuditPermission =
    allowedSections.includes("audit") ||
    allowedSections.includes("auditoria_panel") ||
    allowedSections.includes("auditoria_nc") ||
    allowedSections.includes("calidad_odoo");
  const hasComprasPermission =
    allowedSections.includes("compras") ||
    allowedSections.includes("sugeridos") ||
    allowedSections.includes("menor_rotacion") ||
    allowedSections.includes("mayor_rotacion") ||
    allowedSections.includes("cobertura") ||
    allowedSections.includes("rotacion_categoria") ||
    allowedSections.includes("tendencia") ||
    allowedSections.includes("pareto_80_20") ||
    allowedSections.includes("actualizacion_precios") ||
    allowedSections.includes("validar_factura");
  const isComprasRole = userRole === "compras";
  const comprasDropdownIds = ["ordenes_compra", "recepcion_packing", "sugeridos", "menor_rotacion", "mayor_rotacion", "cobertura", "rotacion_categoria", "tendencia", "pareto_80_20", "actualizacion_precios", "validar_factura"];
  const isSuperAdminRole = userRole === "superAdmin";
  // Inteligencia de Negocio tiene los desplegables del SuperAdmin (Ventas,
  // Marketing, parte de CxC) sobre sus propias páginas.
  const isBIRole = esRolBI(userRole);
  const normalizedUserRole = userRole?.toLowerCase().trim();
  const isGerenteOperaciones = normalizedUserRole === "gerente_operaciones" || normalizedUserRole === "gerente de operaciones";
  const ventasDropdownIds = ["cuota", "MapaClientes", "seller_map", "spiff", "reporte_diario", "reporte_ventas", "metas_marca", "stock_marca"];
  const hasVentasPermission = ventasDropdownIds.some((id) => allowedSections.includes(id));
  const hasCxCPermission = allowedSections.includes("cuentas_por_cobrar");
  const cxcDropdownIds = ["cuentas_por_cobrar", "cxc_alerts", "cxc_search", "cxc_top_clients", "referencia_comercial", "integraciondepago", "cxc_contado_credito", "cxc_pago_clientes", "cxc_clasificacion_clientes", "cxc_tiempo_cobro", "cxc_incobrables", "cxc_sobregiro", "cxc_facturado_detallado", "cxc_pagos_reportados"];
  const showVentasDropdown = isSuperAdminRole || isBIRole || (isGerenteOperaciones && hasVentasPermission);
  const isAdministracionRole = ["administración", "administracion"].includes(normalizedUserRole || "");
  // Administracion tambien: sus items de CxC tienen slugs relativos al basePath
  // del rol CxC, asi que en la lista plana saldrian rotos (/administracion/...).
  const showCxCDropdown =
    ((isSuperAdminRole || isGerenteOperaciones || isAdministracionRole) && hasCxCPermission) ||
    (isBIRole && cxcDropdownIds.some((id) => allowedSections.includes(id)));
  // SuperAdmin: Salud Administrativa y Gastos y Presupuesto viven en un
  // desplegable "Administración", y KPI de Diseños dentro del de Marketing, en vez
  // de quedar sueltos en la lista plana.
  // SuperAdmin: lo que hace el rol IT (hoy, preaprobar notas de credito)
  // va en su propio desplegable "IT".
  const itSuperAdminIds = ["notas_credito"];
  // En el SuperAdmin van dentro del desplegable "Recursos Humanos".
  const rrhhSuperAdminIds = ["seleccion_personal", "solicitudes_personal", "asistencia", "organigrama", "flujogramas"];
  // En el SuperAdmin, las pantallas del Gerente de Marca van en su desplegable.
  const gerenteMarcaSuperAdminIds = ["gerencia_marca"];
  const administracionDropdownIds = [
    "salud_financiera",
    "gastos_presupuesto",
    "admin_cxp",
    "admin_tesoreria",
    "admin_binance",
    "admin_bancos",
    "admin_intercompania",
    "admin_fiscal",
    "admin_contabilidad",
  ];
  // Sorteo de clientes y Opiniones (encuesta a clientes) van en Marketing, y
  // Reportes Comerciales en Ventas: sueltos alargaban la lista del superAdmin.
  const marketingSuperAdminIds = ["catalogo_disenos", "material_pop", "competencia_redes", "kpi_contenido", "clientes_marketing", "sorteo_caracas", "opiniones"];
  const ventasSuperAdminIds = ["reportes_comerciales", "semaforo_clientes", "cupo_credito", "perfiles_clientes", "precios_tienda", "crear_cliente", "mercancia_valencia", "planificacion_visitas"];

  const isSellerPausado =
    (userRole?.toLowerCase().trim() === "seller" ||
      userRole?.toLowerCase().trim() === "vendedor") &&
    (user as any).activo === 0;

  // Inventario físico: por rol y sede (Gerente de Operaciones de Valencia) y,
  // mientras se desarrolla, solo los correos de CORREOS_EN_DESARROLLO, con
  // cualquier rol (lib/inventario-fisico/tipos.ts).
  const idsInventarioFisico = ["inventario_fisico"];
  const veInventarioFisico = (_id: string) => puedeEntrarInventario(userRole, userCids, user?.email);
  const seccionPermitida = (id: string) =>
    idsInventarioFisico.includes(id)
      ? veInventarioFisico(id) &&
        (allowedSections.includes(id) || (seccionEnDesarrollo() && !soloSecciones && userRole !== "superAdmin"))
      : allowedSections.includes(id);

  // Filtramos los items base
  const availableItems = menuItems
    .filter(
      (item) =>
        seccionPermitida(item.id) &&
        ((item as any).adminLeadsOnly ? (userRole === "adminLeads" || userRole === "superAdmin" || esRolMarketingContenido(userRole)) : true) &&
        // cidsOnly: el item se oculta si el rol tiene un cids asignado que no
        // coincide. superAdmin (sin cids) siempre lo ve.
        // Acepta un número o una lista de sedes (ej. [9, 10]).
        ((item as any).cidsOnly == null ||
          userRole === "superAdmin" ||
          ([] as unknown[]).concat((item as any).cidsOnly).some((c) => Number(c) === Number(userCids))) &&
        !(userRole === "superAdmin" && ["adminleads", "monitoreo_leads", "cierres_adminleads", "recompra_adminleads", "compras_mes_adminleads"].includes(item.id)) &&
        !((userRole === "superAdmin" || isBIRole) && ["banco_imagenes", "banco_imagenes_seller", "vista_custom", "frecuencia_cpm"].includes(item.id)) &&
        // El item del vendedor duplicaria a "material_pop" para superAdmin, y
        // con un basePath que no existe (/superadmin/material-pop).
        !(userRole === "superAdmin" && item.id === "material_pop_seller") &&
        // "Servicio Tecnico" (id: "rma") pasa a vivir dentro del desplegable
        // "RMA" (seg_grupo_rma) para superAdmin, en vez de como item plano
        // aparte -- quedaban dos entradas separadas para el mismo dominio.
        !(userRole === "superAdmin" && item.id === "rma") &&
        (isComprasRole ||
          !hasComprasPermission ||
          !comprasDropdownIds.includes(item.id)) &&
        (!showVentasDropdown || !ventasDropdownIds.includes(item.id)) &&
        (!showCxCDropdown || !cxcDropdownIds.includes(item.id)) &&
        // En Administracion estos dos tambien van dentro del desplegable de CxC.
        !(isAdministracionRole && ["estado_cuenta", "stoplight_reports"].includes(item.id)) &&
        (item.id !== "catalogo_adminleads" || Number(userCids) === 9) &&
        (item.id !== "catalogo_disenador" || Number(userCids) === 9) &&
        !(isSuperAdminRole &&
          [...administracionDropdownIds, ...itSuperAdminIds, ...rrhhSuperAdminIds, ...gerenteMarcaSuperAdminIds, ...marketingSuperAdminIds, ...ventasSuperAdminIds].includes(item.id)) &&
        !(isBIRole && [...marketingSuperAdminIds, ...ventasSuperAdminIds].includes(item.id)) &&
        // Rotación de inventario: de Compras solo Oscar (por correo, lib/rotacion-inventario/acceso.ts).
        !(item.id === "rotacion_inventario" && !puedeVerRotacion(userRole, user?.email)) &&
        // Gerente de Operaciones: el Semáforo va dentro de su desplegable Ventas.
        !(showVentasDropdown && isGerenteOperaciones && ["semaforo_clientes", "cupo_credito", "perfiles_clientes", "mercancia_valencia"].includes(item.id)) &&
        !(isSellerPausado && (item.id === "leads" || item.id === "cierres")) &&
        !(item.id === "cuentas_por_cobrar" && userRole === "cuentas por cobrar") &&
        // El SuperAdmin ya la tiene completa en el desplegable "Administración".
        !(isSuperAdminRole && (item.id === "cxc_binance" || item.id === "cxc_bancos"))
    )
    .map((item) => {
      if (item.id === "actividad") {
        return {
          ...item,
          href: `/${locale}/gestion/actividades`,
        };
      }
      if ((item as any).absoluteHref) {
        return {
          ...item,
          href: `/${locale}${item.slug}`,
        };
      }
      // Gerencia de Ventas: "Cuentas por Cobrar" es su cobranza por vendedor.
      // Con el slug normal caía en /gerente_venta/cuentas-por-cobrar, que no
      // existe y que el middleware redirige al dashboard.
      if (item.id === "cuentas_por_cobrar" && basePath.endsWith("/gerente_venta")) {
        return { ...item, href: `${basePath}/cobranza` };
      }
      // Agente IA: el SuperAdmin lo tiene en /superadmin/agenteia; los roles
      // que él habilite entran por la ruta común /agente-ia.
      if (item.id === "agenteia" && !basePath.endsWith("/superadmin")) {
        return { ...item, href: `/${locale}/agente-ia` };
      }
      // Marketing y Contenido: "Dashboard" es la Rotación de productos.
      if (item.id === "sales_dashboard" && esRolMarketingContenido(userRole)) {
        return { ...item, label: "Rotación de productos", href: `${basePath}${item.slug}` };
      }
      if (item.id === "catalogo_disenador" && userRole?.toLowerCase().trim() === "adminleads") {
        return {
          ...item,
          href: `/${locale}/disenador/productos`,
        };
      }
      return {
        ...item,
        href: item.slug ? `${basePath}${item.slug}` : basePath,
      };
    });

  const sortedAvailableItems = sidebarOrder.length > 0
    ? [...availableItems].sort((a, b) => {
        const aIdx = sidebarOrder.indexOf(a.id);
        const bIdx = sidebarOrder.indexOf(b.id);
        const aPos = aIdx >= 0 ? aIdx : availableItems.length;
        const bPos = bIdx >= 0 ? bIdx : availableItems.length;
        return aPos - bPos;
      })
    : userRole?.toLowerCase().trim() === "diseñador"
      ? [
          ...availableItems.filter((i) => i.id === "sales_dashboard"),
          ...availableItems.filter((i) => i.id !== "sales_dashboard"),
        ]
      : availableItems;

  const saveSidebarOrder = async (newOrder: string[]) => {
    setSidebarOrder(newOrder);
    const uid = user?.uid || user?.id;
    if (!uid) return;
    try {
      await fetch("/api/user/sidebar-order", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: uid, order: newOrder }),
      });
    } catch (e) {
      console.error("Error saving sidebar order:", e);
    }
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = sortedAvailableItems.findIndex((i) => i.id === active.id);
    const newIndex = sortedAvailableItems.findIndex((i) => i.id === over.id);
    const reordered = arrayMove(sortedAvailableItems, oldIndex, newIndex);
    saveSidebarOrder(reordered.map((i) => i.id));
  };

  const roleAccentColors = {
    superAdmin: "text-blue-400 border-blue-500 bg-blue-500",
    seller: "text-red-400 border-red-500 bg-red-500",
    marketing: "text-amber-400 border-amber-500 bg-amber-500",
    default: "text-blue-400 border-blue-500 bg-blue-500",
  };

  const colorConfig =
    roleAccentColors[userRole as keyof typeof roleAccentColors] ||
    roleAccentColors.default;
  const [accentColor, , bgColor] = colorConfig.split(" ");

  const handleLogout = () => {
    logout();
    router.push("/login");
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ x: -280 }}
          animate={{ x: 0 }}
          exit={{ x: -280 }}
          transition={{ type: "spring", damping: 20, stiffness: 100 }}
          className="w-72 bg-[#0F172A] border-r border-slate-800 text-slate-300 fixed h-dvh z-[100] flex flex-col shadow-2xl overflow-hidden"
          onWheel={handleSidebarWheel}
        >
          {/* Header */}
          <div className="p-6 flex items-center justify-between flex-shrink-0">
            <div className="flex items-center gap-3">
              <div className="h-12 w-12 bg-white rounded-xl flex items-center justify-center p-1">
                <img
                  src="/supricom.png"
                  alt="Logo"
                  className="w-full h-full object-contain"
                />
              </div>
              <h2 className="text-white font-bold text-lg leading-tight">
                SUPRICOM
              </h2>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setIsEditingSidebar(!isEditingSidebar)}
                className={`p-2 rounded-xl transition-colors ${isEditingSidebar ? "bg-blue-600 text-white" : "text-slate-400 hover:text-white hover:bg-slate-700"}`}
                title={isEditingSidebar ? "Guardar orden" : "Editar orden del menú"}
              >
                <GripVertical size={18} />
              </button>
              <button
                onClick={onToggle}
                className="md:hidden p-2.5 text-slate-300 hover:text-white bg-slate-700 hover:bg-slate-600 rounded-xl transition-colors"
                aria-label="Cerrar menú"
              >
                <X size={22} />
              </button>
            </div>
          </div>

          {/* Menú de Navegación */}
          <nav ref={navRef} className="flex-1 px-4 space-y-1 mt-4 overflow-y-auto overscroll-contain">
            {/* Renderizado de Opciones Simples */}
            {isEditingSidebar ? (
              <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
                <SortableContext items={sortedAvailableItems.map((i) => i.id)} strategy={verticalListSortingStrategy}>
                  {sortedAvailableItems.map((item) => {
                    const Icon = item.icon;
                    const isActive = pathname.replace(/\/+$/, "") === item.href.replace(/\/+$/, "");
                    return (
                      <SortableItem key={item.id} id={item.id} isActive={isActive} accentColor={accentColor} bgColor={bgColor}>
                        <Link href={item.href} onClick={() => { if (window.matchMedia("(max-width: 767px)").matches) onToggle(); }}>
                          <div className={`group flex items-center gap-3 px-4 py-3 rounded-xl transition-all duration-200 relative ${isActive ? `bg-white/5 ${accentColor} font-semibold` : "hover:bg-slate-800/50 hover:text-white"}`}>
                            {isActive && <motion.div layoutId="active-pill" className={`absolute left-0 w-1 h-6 ${bgColor} rounded-r-full`} />}
                            <Icon size={20} className={isActive ? accentColor : "text-slate-400"} />
                            <span className="text-sm">{item.label}</span>
                          </div>
                        </Link>
                      </SortableItem>
                    );
                  })}
                </SortableContext>
              </DndContext>
            ) : (
              sortedAvailableItems.map((item) => {
                const Icon = item.icon;
                const isActive = pathname.replace(/\/+$/, "") === item.href.replace(/\/+$/, "");
                const aviso = item.id === "banco_imagenes" && esDisenador ? flyersPorDisenar : 0;
                return (
                  <Link
                    key={item.id}
                    href={item.href}
                    onClick={() => { if (window.matchMedia("(max-width: 767px)").matches) onToggle(); }}
                  >
                    <div className={`group flex items-center gap-3 px-4 py-3 rounded-xl transition-all duration-200 relative ${isActive ? `bg-white/5 ${accentColor} font-semibold` : "hover:bg-slate-800/50 hover:text-white"}`}>
                      {isActive && <motion.div layoutId="active-pill" className={`absolute left-0 w-1 h-6 ${bgColor} rounded-r-full`} />}
                      <span className="relative">
                        <Icon size={20} className={isActive ? accentColor : "text-slate-400"} />
                        {aviso > 0 && (
                          <span
                            className="absolute -right-2 -top-2 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold leading-none text-white ring-2 ring-slate-900"
                            aria-label={`${aviso} por diseñar`}
                          >
                            {aviso > 99 ? "99+" : aviso}
                          </span>
                        )}
                      </span>
                      <span className="text-sm">{item.label}</span>
                    </div>
                  </Link>
                );
              })
            )}

            {/* Submenú Desplegable de INTELIGENCIA DE MERCADO (BI y superadmin): las secciones del tablero de
                Inteligencia Comercial (lib/inteligencia-negocio/comercial/secciones.ts) */}
            {(isSuperAdminRole || allowedSections.includes("bi_precios")) && (
              <div className="space-y-1">
                <button
                  onClick={() => setIsMercadoOpen(!isMercadoOpen)}
                  aria-expanded={isMercadoOpen}
                  className="w-full group flex items-center justify-between px-4 py-3 rounded-xl transition-all duration-200 hover:bg-slate-800/50 hover:text-white"
                >
                  <div className="flex items-center gap-3">
                    <TrendingUp size={20} className={enMercado ? accentColor : "text-slate-400"} />
                    <span className="text-sm">Inteligencia de Mercado</span>
                  </div>
                  <ChevronDown
                    size={16}
                    className={`text-slate-400 transition-transform duration-200 ${isMercadoOpen ? "rotate-180" : ""}`}
                  />
                </button>

                {/* Sin animación al cargar la página: `mostrarActiva` necesita el alto real. */}
                <AnimatePresence initial={false}>
                  {isMercadoOpen && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                      className="pl-9 space-y-1 overflow-hidden"
                    >
                      {SECCIONES_MENU.map(({ slug, nombre }) => {
                        const href = `/${locale}${RUTA_MERCADO}/${slug}`;
                        const isSubActive = pathname === href;
                        return (
                          <Link
                            key={href}
                            ref={isSubActive ? mostrarActiva : undefined}
                            href={href}
                            onClick={() => {
                              if (window.matchMedia("(max-width: 767px)").matches) onToggle();
                            }}
                          >
                            <div
                              className={`px-4 py-2 text-sm rounded-lg transition-colors ${isSubActive ? `${accentColor} font-medium bg-white/5` : "text-slate-400 hover:text-white hover:bg-slate-800/30"}`}
                            >
                              {nombre}
                            </div>
                          </Link>
                        );
                      })}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            )}

            {/* NUEVO: Submenú Desplegable de LEADS */}
            {hasAdminLeadsPermission && userRole !== "adminLeads" && (
              <div className="space-y-1">
                <button
                  onClick={() => setIsLeadsOpen(!isLeadsOpen)}
                  className="w-full group flex items-center justify-between px-4 py-3 rounded-xl transition-all duration-200 hover:bg-slate-800/50 hover:text-white"
                >
                  <div className="flex items-center gap-3">
                    <Target size={20} className="text-slate-400" />
                    <span className="text-sm">{t("leads")}</span>
                  </div>
                  <ChevronDown
                    size={16}
                    className={`text-slate-400 transition-transform duration-200 ${isLeadsOpen ? "rotate-180" : ""}`}
                  />
                </button>

                <AnimatePresence>
                  {isLeadsOpen && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                      className="pl-9 space-y-1 overflow-hidden"
                    >
                      {[
                        // Las rutas apuntan al directorio /adminleads ignorando el basePath
                        {
                          label: t("dashboard_leads"),
                          href: `/${locale}/adminleads`,
                          permission: "adminleads",
                        },
                        {
                          label: "Dashboard de Productos",
                          href: `/${locale}/adminleads/dashboard`,
                          permission: "productos_adminleads",
                        },
                        {
                          label: t("monitoreo_leads"),
                          href: `/${locale}/adminleads/monitoreo_leads`,
                          permission: "monitoreo_leads",
                        },
                        {
                          label: t("cierres"),
                          href: `/${locale}/adminleads/cierres`,
                          permission: "cierres_adminleads",
                        },
                        {
                          label: "Recompra de clientes",
                          href: `/${locale}/adminleads/recompra`,
                          permission: "recompra_adminleads",
                        },
                        {
                          label: "Clientes del mes",
                          href: `/${locale}/adminleads/clientes-mes`,
                          permission: "compras_mes_adminleads",
                        },
                        {
                          label: t("configuracion"),
                          href: `/${locale}/adminleads/configuracion`,
                          permission: "configuracion_leads",
                        },
                      ].map((subItem, index) => {
                        // Verificamos si el usuario tiene permiso específico para esta sub-sección
                        if (!allowedSections.includes(subItem.permission))
                          return null;

                        const isSubActive = pathname === subItem.href;

                        return (
                          <Link
                            key={index}
                            href={subItem.href}
                            onClick={() => {
                              if (
                                window.matchMedia("(max-width: 767px)").matches
                              )
                                onToggle();
                            }}
                          >
                            <div
                              className={`px-4 py-2 text-sm rounded-lg transition-colors ${isSubActive ? `${accentColor} font-medium bg-white/5` : "text-slate-400 hover:text-white hover:bg-slate-800/30"}`}
                            >
                              {subItem.label}
                            </div>
                          </Link>
                        );
                      })}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            )}

            {/* Submenú Desplegable de AUDITORIA */}
            {hasAuditPermission && (
              <div className="space-y-1">
                <button
                  onClick={() => setIsAuditOpen(!isAuditOpen)}
                  className="w-full group flex items-center justify-between px-4 py-3 rounded-xl transition-all duration-200 hover:bg-slate-800/50 hover:text-white"
                >
                  <div className="flex items-center gap-3">
                    <FileText size={20} className="text-slate-400" />
                    <span className="text-sm">{t("auditoria")}</span>
                  </div>
                  <ChevronDown
                    size={16}
                    className={`text-slate-400 transition-transform duration-200 ${isAuditOpen ? "rotate-180" : ""}`}
                  />
                </button>

                <AnimatePresence>
                  {isAuditOpen && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                      className="pl-9 space-y-1 overflow-hidden"
                    >
                      {[
                        {
                          label: t("auditoria_odoo"),
                          href: `${basePath}/auditoria`,
                          permission: "audit",
                        },
                        {
                          label: t("auditoria_panel"),
                          href: `${basePath}/auditoria_panel`,
                          permission: "auditoria_panel",
                        },
                        {
                          label: t("auditoria_nc"),
                          href: `${basePath}/auditoria-nc`,
                          permission: "auditoria_nc",
                        },
                        {
                          label: t("calidad_odoo"),
                          href: `${basePath}/calidad-odoo`,
                          permission: "calidad_odoo",
                        },
                      ].map((subItem, index) => {
                        if (!allowedSections.includes(subItem.permission))
                          return null;

                        const isSubActive = pathname === subItem.href;

                        return (
                          <Link
                            key={index}
                            href={subItem.href}
                            onClick={() => {
                              if (
                                window.matchMedia("(max-width: 767px)").matches
                              )
                                onToggle();
                            }}
                          >
                            <div
                              className={`px-4 py-2 text-sm rounded-lg transition-colors ${isSubActive ? `${accentColor} font-medium bg-white/5` : "text-slate-400 hover:text-white hover:bg-slate-800/30"}`}
                            >
                              {subItem.label}
                            </div>
                          </Link>
                        );
                      })}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            )}

            {/* Recepcion y despacho de equipos RMA del almacen. */}
            {allowedSections.includes("seguridad") && (
              <div className="space-y-1">
                <button
                  onClick={() => setIsRmaAlmacenOpen(!isRmaAlmacenOpen)}
                  className="w-full group flex items-center justify-between px-4 py-3 rounded-xl transition-all duration-200 hover:bg-slate-800/50 hover:text-white"
                >
                  <div className="flex items-center gap-3">
                    <ClipboardList size={20} className="text-slate-400" />
                    <span className="text-sm">{t("seg_grupo_rma")}</span>
                  </div>
                  <ChevronDown
                    size={16}
                    className={`text-slate-400 transition-transform duration-200 ${isRmaAlmacenOpen ? "rotate-180" : ""}`}
                  />
                </button>

                <AnimatePresence>
                  {isRmaAlmacenOpen && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                      className="pl-9 space-y-1 overflow-hidden"
                    >
                      {(userRole === "superAdmin"
                        ? [
                            // Para superAdmin este desplegable es solo el dominio de
                            // tickets de RMA: "Servicio Tecnico" vivia como item plano
                            // aparte (id: "rma", ver el filtro de availableItems mas
                            // arriba que ahora lo excluye para este rol). Ingreso/Egreso/
                            // Estadisticas/Por-llegar (operacion de almacen) se mudaron
                            // al desplegable "Seguridad" aparte, mas abajo.
                            { label: t("rma"), href: `/${locale}/rma` },
                            { label: t("rma_por_llegar"), href: `/${locale}/rma/por-llegar` },
                            { label: t("rma_buscar_factura"), href: `/${locale}/rma/buscar-factura` },
                            { label: t("rma_tabulador"), href: `/${locale}/rma/tabulador` },
                            { label: t("rma_inventario_supricom"), href: `/${locale}/rma/inventario/supricom` },
                            { label: t("rma_inventario_externo"), href: `/${locale}/rma/inventario/externo` },
                            { label: t("nota_credito"), href: `/${locale}/rma/nota-credito` },
                            // Las solicitudes de nota de crédito de RMA le llegan a superAdmin.
                            {
                              label: `${t("rma_aprobar_nc")}${ncPendientes ? ` (${ncPendientes})` : ""}`,
                              href: `/${locale}/superadmin/rma-notas-credito`,
                            },
                            // Personal de RMA: lo administra RMA en su propia
                            // seccion; superAdmin llega desde aca.
                            { label: t("seg_personal_rma"), href: `/${locale}/rma/personal` },
                          ]
                        : [
                            { label: t("seg_ingreso"), href: `/${locale}/seguridad/ingreso` },
                            { label: t("seg_egreso"), href: `/${locale}/seguridad/despacho` },
                            // Sin "Estadísticas de RMA": /seguridad es el Dashboard
                            // de Seguridad y ya está en el item "Dashboard".
                            { label: t("seguridad_por_llegar"), href: `/${locale}/seguridad/por-llegar` },
                          ]
                      ).map((sub, index) => {
                        // Coincidencia por prefijo para que el detalle de un
                        // registro siga marcando su seccion. El panel (y el
                        // Dashboard de RMA, que es prefijo de sus inventarios)
                        // se compara exacto o marcaria siempre.
                        const esPanel = sub.href.endsWith("/seguridad") || sub.href.endsWith("/rma");
                        const isSubActive = esPanel
                          ? pathname === sub.href
                          : pathname.startsWith(sub.href);

                        return (
                          <Link
                            key={index}
                            href={sub.href}
                            onClick={() => {
                              if (window.matchMedia("(max-width: 767px)").matches)
                                onToggle();
                            }}
                          >
                            <div
                              className={`px-4 py-2 text-sm rounded-lg transition-colors ${isSubActive ? `${accentColor} font-medium bg-white/5` : "text-slate-400 hover:text-white hover:bg-slate-800/30"}`}
                            >
                              {sub.label}
                            </div>
                          </Link>
                        );
                      })}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            )}

            {/* Vista de solo lectura para superAdmin: mismos Ingreso/Egreso que
                opera el rol Seguridad arriba, en un desplegable propio y
                separado de "RMA" (que para superAdmin ya quedo reducido a
                Servicio Tecnico). El "solo lectura" lo aplican las paginas de
                destino segun el rol de la sesion (userRole === "superAdmin"),
                no un chequeo de permisos nuevo — superAdmin ya podia entrar a
                esas rutas; ahora ya no ve los botones de crear/calificar. */}
            {userRole === "superAdmin" && (
              <div className="space-y-1">
                <button
                  onClick={() => setIsSeguridadOpen(!isSeguridadOpen)}
                  className="w-full group flex items-center justify-between px-4 py-3 rounded-xl transition-all duration-200 hover:bg-slate-800/50 hover:text-white"
                >
                  <div className="flex items-center gap-3">
                    <Shield size={20} className="text-slate-400" />
                    <span className="text-sm">{t("seguridad")}</span>
                  </div>
                  <ChevronDown
                    size={16}
                    className={`text-slate-400 transition-transform duration-200 ${isSeguridadOpen ? "rotate-180" : ""}`}
                  />
                </button>

                <AnimatePresence>
                  {isSeguridadOpen && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                      className="pl-9 space-y-1 overflow-hidden"
                    >
                      {[
                        { label: t("seg_dashboard"), href: `/${locale}/seguridad` },
                        // Ingreso y despacho de RMA, y el despacho de mercancia.
                        // Ingreso de mercancia no: Seguridad no lo maneja (es
                        // la recepcion por packing list de Almacen).
                        { label: t("seg_ingreso_rma"), href: `/${locale}/seguridad/ingreso` },
                        { label: t("seg_despacho_rma"), href: `/${locale}/seguridad/despacho` },
                        { label: t("seg_despacho_mercancia"), href: `/${locale}/seguridad/mercancia/egreso` },
                        // Para superAdmin el Personal de Seguridad va aca y no
                        // suelto (el rol Seguridad lo sigue viendo suelto, abajo).
                        ...(allowedSections.includes("seguridad")
                          ? [{ label: t("seg_personal_seguridad"), href: `/${locale}/seguridad/config/personal` }]
                          : []),
                      ].map((sub, index) => {
                        const isSubActive = pathname === sub.href;

                        return (
                          <Link
                            key={index}
                            href={sub.href}
                            onClick={() => {
                              if (window.matchMedia("(max-width: 767px)").matches)
                                onToggle();
                            }}
                          >
                            <div
                              className={`px-4 py-2 text-sm rounded-lg transition-colors ${isSubActive ? `${accentColor} font-medium bg-white/5` : "text-slate-400 hover:text-white hover:bg-slate-800/30"}`}
                            >
                              {sub.label}
                            </div>
                          </Link>
                        );
                      })}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            )}

            {/* Personal de Seguridad / RMA: seccion propia, no cuelga de RMA —
                alimenta los selects "Recibio por" del ingreso. El superAdmin
                lo ve dentro del desplegable "Seguridad". */}
            {allowedSections.includes("seguridad") && !isSuperAdminRole && (
              <Link
                href={`/${locale}/seguridad/config/personal`}
                onClick={() => {
                  if (window.matchMedia("(max-width: 767px)").matches) onToggle();
                }}
              >
                <div
                  className={`group flex items-center gap-3 px-4 py-3 rounded-xl transition-all duration-200 ${
                    pathname.startsWith(`/${locale}/seguridad/config/personal`)
                      ? `${accentColor} font-medium bg-white/5`
                      : "text-slate-400 hover:bg-slate-800/50 hover:text-white"
                  }`}
                >
                  <Users size={20} className="text-slate-400" />
                  <span className="text-sm">{t("seg_personal")}</span>
                </div>
              </Link>
            )}

            {/* Carga y descarga de camiones, con la calificacion del
                almacenista. Es la vista de Seguridad; el superAdmin ve el
                grupo "Almacen" de mas abajo, que ademas trae la recepcion,
                las ordenes por llegar, el personal y las unidades. */}
            {allowedSections.includes("seguridad") && !isSuperAdminRole && (
              <div className="space-y-1">
                <button
                  onClick={() => setIsMercanciaOpen(!isMercanciaOpen)}
                  className="w-full group flex items-center justify-between px-4 py-3 rounded-xl transition-all duration-200 hover:bg-slate-800/50 hover:text-white"
                >
                  <div className="flex items-center gap-3">
                    <Truck size={20} className="text-slate-400" />
                    <span className="text-sm">{t("seg_grupo_mercancia")}</span>
                  </div>
                  <ChevronDown
                    size={16}
                    className={`text-slate-400 transition-transform duration-200 ${isMercanciaOpen ? "rotate-180" : ""}`}
                  />
                </button>

                <AnimatePresence>
                  {isMercanciaOpen && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                      className="pl-9 space-y-1 overflow-hidden"
                    >
                      {[
                        // Sin "Ingresos": el ingreso de mercancia ahora es por
                        // packing list (Compras lo carga, Almacen lo recibe).
                        { label: t("seg_merc_egresos"), href: `/${locale}/seguridad/mercancia/egreso` },
                        { label: t("seguridad_almacenistas"), href: `/${locale}/seguridad/almacenista` },
                        // Personal de Almacen: lo administra Almacen. El superAdmin
                        // lo tiene en su grupo "Almacen" (este grupo no se le muestra).
                      ].map((sub, index) => {
                        // Coincidencia por prefijo para que el detalle de un
                        // registro siga marcando su seccion. El panel (y el
                        // Dashboard de RMA, que es prefijo de sus inventarios)
                        // se compara exacto o marcaria siempre.
                        const esPanel = sub.href.endsWith("/seguridad") || sub.href.endsWith("/rma");
                        const isSubActive = esPanel
                          ? pathname === sub.href
                          : pathname.startsWith(sub.href);

                        return (
                          <Link
                            key={index}
                            href={sub.href}
                            onClick={() => {
                              if (window.matchMedia("(max-width: 767px)").matches)
                                onToggle();
                            }}
                          >
                            <div
                              className={`px-4 py-2 text-sm rounded-lg transition-colors ${isSubActive ? `${accentColor} font-medium bg-white/5` : "text-slate-400 hover:text-white hover:bg-slate-800/30"}`}
                            >
                              {sub.label}
                            </div>
                          </Link>
                        );
                      })}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            )}

            {/* Lo que opera el rol Almacen, en un solo desplegable: para el
                rol Almacen son items planos, y el superAdmin no los tenia en
                ningun lado. */}
            {isSuperAdminRole && (
              <div className="space-y-1">
                <button
                  onClick={() => setIsAlmacenOpen(!isAlmacenOpen)}
                  className="w-full group flex items-center justify-between px-4 py-3 rounded-xl transition-all duration-200 hover:bg-slate-800/50 hover:text-white"
                >
                  <div className="flex items-center gap-3">
                    <Container size={20} className="text-slate-400" />
                    <span className="text-sm">{t("seg_grupo_almacen")}</span>
                  </div>
                  <ChevronDown
                    size={16}
                    className={`text-slate-400 transition-transform duration-200 ${isAlmacenOpen ? "rotate-180" : ""}`}
                  />
                </button>

                <AnimatePresence>
                  {isAlmacenOpen && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                      className="pl-9 space-y-1 overflow-hidden"
                    >
                      {[
                        { label: t("almacen_recepcion"), href: `/${locale}/seguridad/mercancia/recepcion` },
                        { label: t("almacen_egresos"), href: `/${locale}/seguridad/mercancia/egreso` },
                        { label: t("almacen_ordenes"), href: `/${locale}/seguridad/mercancia/ordenes` },
                        { label: t("seguridad_almacenistas"), href: `/${locale}/seguridad/almacenista` },
                        { label: t("seg_personal_almacen"), href: `/${locale}/seguridad/mercancia/personal` },
                        { label: t("almacen_unidades"), href: `/${locale}/seguridad/mercancia/unidades` },
                        { label: t("almacen_mantenimiento"), href: `/${locale}/seguridad/mercancia/mantenimiento` },
                        { label: t("almacen_actas_rma"), href: `/${locale}/seguridad/mercancia/actas-rma` },
                        ...(veInventarioFisico("inventario_fisico")
                          ? [{ label: t("inventario_fisico"), href: `/${locale}/inventario-fisico` }]
                          : []),
                      ].map((sub, index) => {
                        const isSubActive = pathname.startsWith(sub.href);
                        return (
                          <Link
                            key={index}
                            href={sub.href}
                            onClick={() => {
                              if (window.matchMedia("(max-width: 767px)").matches) onToggle();
                            }}
                          >
                            <div
                              className={`px-4 py-2 text-sm rounded-lg transition-colors ${isSubActive ? `${accentColor} font-medium bg-white/5` : "text-slate-400 hover:text-white hover:bg-slate-800/30"}`}
                            >
                              {sub.label}
                            </div>
                          </Link>
                        );
                      })}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            )}

            {/* Submenú Desplegable de COMPRAS (solo para roles que no son Compras) */}
            {hasComprasPermission && !isComprasRole && (
              <div className="space-y-1">
                <button
                  onClick={() => setIsComprasOpen(!isComprasOpen)}
                  className="w-full group flex items-center justify-between px-4 py-3 rounded-xl transition-all duration-200 hover:bg-slate-800/50 hover:text-white"
                >
                  <div className="flex items-center gap-3">
                    <Package size={20} className="text-slate-400" />
                    <span className="text-sm">{t("compras")}</span>
                  </div>
                  <ChevronDown
                    size={16}
                    className={`text-slate-400 transition-transform duration-200 ${isComprasOpen ? "rotate-180" : ""}`}
                  />
                </button>

                <AnimatePresence>
                  {isComprasOpen && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                      className="pl-9 space-y-1 overflow-hidden"
                    >
                      {[
                        {
                          label: "Órdenes de compra",
                          href: isSuperAdminRole
                            ? `/${locale}/superadmin/ordenes-compra`
                            : `/${locale}/compras/ordenes`,
                          permission: "ordenes_compra",
                        },
                        {
                          // Los packing list son de Compras (los carga) aunque
                          // quien los reciba sea Almacen.
                          label: t("recepcion_packing"),
                          href: `/${locale}/compras/packing-list`,
                          permission: "recepcion_packing",
                        },
                        {
                          label: t("sugerencia_compras"),
                          href: `/${locale}/compras/sugeridos`,
                          permission: "sugeridos",
                        },
                        {
                          label: t("menor_rotacion"),
                          href: `/${locale}/compras/menor_rotacion`,
                          permission: "menor_rotacion",
                        },
                        {
                          label: t("mayor_rotacion"),
                          href: `/${locale}/compras/mayor_rotacion`,
                          permission: "mayor_rotacion",
                        },
                        {
                          label: t("pareto_80_20"),
                          href: `/${locale}/compras/pareto-80-20`,
                          permission: "pareto_80_20",
                        },
                        {
                          label: t("cobertura_stock"),
                          href: `/${locale}/compras/cobertura`,
                          permission: "cobertura",
                        },
                        {
                          label: t("rotacion_categoria"),
                          href: `/${locale}/compras/rotacion-categoria`,
                          permission: "rotacion_categoria",
                        },
                        {
                          label: t("tendencia_ventas"),
                          href: `/${locale}/compras/tendencia`,
                          permission: "tendencia",
                        },
                        {
                          label: "Actualización de precios",
                          href: `/${locale}/compras/actualizacion-precios`,
                          permission: "actualizacion_precios",
                        },
                        {
                          label: "Validar factura",
                          href: `/${locale}/compras/validar-factura`,
                          permission: "validar_factura",
                        },
                      ].map((subItem, index) => {
                        if (
                          !allowedSections.includes(subItem.permission) &&
                          !allowedSections.includes("compras")
                        )
                          return null;

                        const isSubActive = pathname === subItem.href;

                        return (
                          <Link
                            key={index}
                            href={subItem.href}
                            onClick={() => {
                              if (
                                window.matchMedia("(max-width: 767px)").matches
                              )
                                onToggle();
                            }}
                          >
                            <div
                              className={`px-4 py-2 text-sm rounded-lg transition-colors ${isSubActive ? `${accentColor} font-medium bg-white/5` : "text-slate-400 hover:text-white hover:bg-slate-800/30"}`}
                            >
                              {subItem.label}
                            </div>
                          </Link>
                        );
                      })}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            )}

            {/* Submenú Desplegable de VENTAS */}
            {showVentasDropdown && (
              <div className="space-y-1">
                <button
                  onClick={() => setIsVentasOpen(!isVentasOpen)}
                  className="w-full group flex items-center justify-between px-4 py-3 rounded-xl transition-all duration-200 hover:bg-slate-800/50 hover:text-white"
                >
                  <div className="flex items-center gap-3">
                    <TrendingUp size={20} className="text-slate-400" />
                    <span className="text-sm">{t("ventas")}</span>
                  </div>
                  <ChevronDown
                    size={16}
                    className={`text-slate-400 transition-transform duration-200 ${isVentasOpen ? "rotate-180" : ""}`}
                  />
                </button>

                <AnimatePresence>
                  {isVentasOpen && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                      className="pl-9 space-y-1 overflow-hidden"
                    >
                      {[
                        {
                          label: t("reporte_diario"),
                          href: `${basePath}/reporte-diario`,
                          permission: "reporte_diario",
                        },
                        {
                          label: t("reporte_ventas"),
                          href: `${basePath}/reporte-ventas`,
                          permission: "reporte_ventas",
                        },
                        {
                          label: t("cuota"),
                          href: `${basePath}/cuota`,
                          permission: "cuota",
                        },
                        // Solo existe en /superadmin (el gerente de operaciones comparte este menú).
                        ...(isSuperAdminRole || isBIRole
                          ? [{
                              label: t("metas_marca"),
                              href: `${basePath}/metas-marca`,
                              permission: "metas_marca",
                            }, {
                              label: t("stock_marca"),
                              href: `${basePath}/stock-marca`,
                              permission: "stock_marca",
                            }]
                          : []),
                        // El Sorteo pasó a Marketing. Reportes Comerciales vive
                        // en /reportes-comerciales (fuera de /superadmin).
                        ...((isSuperAdminRole || isBIRole) && allowedSections.includes("reportes_comerciales")
                          ? [{
                              label: t("reportes_comerciales"),
                              href: `/${locale}/reportes-comerciales`,
                              permission: "reportes_comerciales",
                            }]
                          : []),
                        ...((isSuperAdminRole || isBIRole || isGerenteOperaciones) && allowedSections.includes("semaforo_clientes")
                          ? [{
                              label: "Semáforo de clientes",
                              href: `/${locale}/semaforo-clientes`,
                              permission: "semaforo_clientes",
                            }]
                          : []),
                        ...((isSuperAdminRole || isGerenteOperaciones) && allowedSections.includes("perfiles_clientes")
                          ? [{
                              label: "Perfiles de clientes",
                              href: `/${locale}/perfiles-clientes`,
                              permission: "perfiles_clientes",
                            }]
                          : []),
                        ...((isSuperAdminRole || isBIRole || isGerenteOperaciones) && allowedSections.includes("cupo_credito")
                          ? [{
                              label: "Cupo de crédito",
                              href: `/${locale}/cupo-credito`,
                              permission: "cupo_credito",
                            }]
                          : []),
                        ...((isSuperAdminRole || isBIRole) && allowedSections.includes("precios_tienda")
                          ? [{
                              label: "Precios faltantes de la tienda",
                              href: `/${locale}/precios-tienda`,
                              permission: "precios_tienda",
                            }]
                          : []),
                        ...(isSuperAdminRole && allowedSections.includes("planificacion_visitas")
                          ? [{
                              label: "Planificación de visitas",
                              href: `${basePath}/planificacion`,
                              permission: "planificacion_visitas",
                            }]
                          : []),
                        // Gerente de Operaciones: solo la de Caracas (la API responde 403 a las demás sedes).
                        ...((isSuperAdminRole || (isGerenteOperaciones && Number(userCids) === 10)) && allowedSections.includes("mercancia_valencia")
                          ? [{
                              label: "Mercancía comprada a Valencia",
                              href: `${basePath}/mercancia-valencia`,
                              permission: "mercancia_valencia",
                            }]
                          : []),
                        ...((isSuperAdminRole || isBIRole) && allowedSections.includes("crear_cliente")
                          ? [{
                              label: t("crear_cliente"),
                              href: `${basePath}/crear-cliente`,
                              permission: "crear_cliente",
                            }]
                          : []),
                        {
                          label: t("mapa_de_clientes"),
                          // Fuera de /superadmin no puede ser ".../vendedores": el middleware lo
                          // reserva al rol Vendedor.
                          href: isGerenteOperaciones || isBIRole ? `${basePath}/mapa_clientes` : `${basePath}/vendedores`,
                          permission: "seller_map",
                        },
                        {
                          label: t("spiff"),
                          href: `${basePath}/spiff`,
                          permission: "spiff",
                        },
                      ].map((subItem, index) => {
                        const isSubActive = pathname === subItem.href;

                        return (
                          <Link
                            key={index}
                            href={subItem.href}
                            onClick={() => {
                              if (
                                window.matchMedia("(max-width: 767px)").matches
                              )
                                onToggle();
                            }}
                          >
                            <div
                              className={`px-4 py-2 text-sm rounded-lg transition-colors ${isSubActive ? `${accentColor} font-medium bg-white/5` : "text-slate-400 hover:text-white hover:bg-slate-800/30"}`}
                            >
                              {subItem.label}
                            </div>
                          </Link>
                        );
                      })}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            )}

            {/* Submenú Desplegable de CUENTAS POR COBRAR */}
            {showCxCDropdown && (
              <div className="space-y-1">
                <button
                  onClick={() => setIsCxCOpen(!isCxCOpen)}
                  className="w-full group flex items-center justify-between px-4 py-3 rounded-xl transition-all duration-200 hover:bg-slate-800/50 hover:text-white"
                >
                  <div className="flex items-center gap-3">
                    <DollarSign size={20} className="text-slate-400" />
                    <span className="text-sm">Cuentas por Cobrar</span>
                  </div>
                  <ChevronDown
                    size={16}
                    className={`text-slate-400 transition-transform duration-200 ${isCxCOpen ? "rotate-180" : ""}`}
                  />
                </button>

                <AnimatePresence>
                  {isCxCOpen && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                      className="pl-9 space-y-1 overflow-hidden"
                    >
                      {[
                        {
                          label: "Cuentas por cobrar",
                          href: `/${locale}/cuentas-por-cobrar`,
                          permission: "cuentas_por_cobrar",
                        },
                        {
                          label: "Alertas",
                          href: `/${locale}/cuentas-por-cobrar/alertas`,
                          permission: "cxc_alerts",
                        },
                        {
                          label: "Contado/Crédito",
                          href: `/${locale}/cuentas-por-cobrar/contado-credito`,
                          permission: "cxc_contado_credito",
                        },
                        {
                          label: "Pago de Clientes",
                          href: `/${locale}/cuentas-por-cobrar/pago-clientes`,
                          permission: "cxc_pago_clientes",
                        },
                        {
                          label: "Clasificación de Clientes",
                          href: `/${locale}/cuentas-por-cobrar/clasificacion-clientes`,
                          permission: "cxc_clasificacion_clientes",
                        },
                        {
                          label: "Tiempo de Cobro",
                          href: `/${locale}/cuentas-por-cobrar/tiempo-cobro`,
                          permission: "cxc_tiempo_cobro",
                        },
                        {
                          label: "Incobrables",
                          href: `/${locale}/cuentas-por-cobrar/incobrables`,
                          permission: "cxc_incobrables",
                        },
                        {
                          label: "Sobregiro",
                          href: `/${locale}/cuentas-por-cobrar/sobregiro`,
                          permission: "cxc_sobregiro",
                        },
                        {
                          label: "Facturado detallado",
                          href: `/${locale}/cuentas-por-cobrar/facturado-detallado`,
                          permission: "cxc_facturado_detallado",
                        },
                        {
                          label: "Pagos reportados",
                          href: `/${locale}/cuentas-por-cobrar/pagos-reportados`,
                          permission: "cxc_pagos_reportados",
                        },
                        {
                          label: "Stoplight Report",
                          href: `/${locale}/cuentas-por-cobrar/StoplightReport`,
                          permission: "stoplight_reports",
                        },
                        {
                          label: "Integración De Pago",
                          href: `/${locale}/cuentas-por-cobrar/integraciondepago`,
                          permission: "integraciondepago",
                        },
                        {
                          label: "Referencia Comercial",
                          href: `/${locale}/cuentas-por-cobrar/referencia-comercial`,
                          permission: "referencia_comercial",
                        },
                        {
                          label: "Buscar Facturas",
                          href: `/${locale}/cuentas-por-cobrar/buscar`,
                          permission: "cxc_search",
                        },
                        {
                          label: "Top Clientes / Vendedor",
                          href: `/${locale}/cuentas-por-cobrar/top-clientes-vendedor`,
                          permission: "cxc_top_clients",
                        },
                        {
                          label: "Estado de cuenta",
                          href: `/${locale}/cuentas-por-cobrar/estado-cuenta`,
                          permission: "estado_cuenta",
                          soloAdministracion: true,
                        },
                      ]
                        // Administracion ve solo lo que su rol tiene en lib/types.ts;
                        // superadmin y Gerencia de Operaciones siguen viendo la lista
                        // de siempre (Estado de cuenta ya lo tienen en otro lado).
                        // Inteligencia de Negocio, solo las de CxC de su rol (el
                        // Stoplight ya lo tiene suelto en el menú).
                        .filter((subItem: { permission: string; soloAdministracion?: boolean }) =>
                          isAdministracionRole
                            ? allowedSections.includes(subItem.permission)
                            : isBIRole
                              ? subItem.permission.startsWith("cxc_") && allowedSections.includes(subItem.permission)
                              : !subItem.soloAdministracion,
                        )
                        .map((subItem, index) => {
                        const isSubActive = pathname === subItem.href;

                        return (
                          <Link
                            key={index}
                            href={subItem.href}
                            onClick={() => {
                              if (
                                window.matchMedia("(max-width: 767px)").matches
                              )
                                onToggle();
                            }}
                          >
                            <div
                              className={`px-4 py-2 text-sm rounded-lg transition-colors ${isSubActive ? `${accentColor} font-medium bg-white/5` : "text-slate-400 hover:text-white hover:bg-slate-800/30"}`}
                            >
                              {subItem.label}
                            </div>
                          </Link>
                        );
                      })}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            )}

            {/* Submenú Desplegable de CLASIFICACIÓN de Inteligencia de Negocio (lib/inteligencia-negocio/clasificacion) */}
            {isBIRole && allowedSections.includes("bi_clasificacion") && (
              <div className="space-y-1">
                <button
                  onClick={() => setIsClasificacionOpen(!isClasificacionOpen)}
                  className="w-full group flex items-center justify-between px-4 py-3 rounded-xl transition-all duration-200 hover:bg-slate-800/50 hover:text-white"
                >
                  <div className="flex items-center gap-3">
                    <Shapes size={20} className="text-slate-400" />
                    <span className="text-sm">Clasificación</span>
                  </div>
                  <ChevronDown
                    size={16}
                    className={`text-slate-400 transition-transform duration-200 ${isClasificacionOpen ? "rotate-180" : ""}`}
                  />
                </button>

                <AnimatePresence>
                  {isClasificacionOpen && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                      className="pl-9 space-y-1 overflow-hidden"
                    >
                      {[
                        { label: "Productos", href: `${basePath}/clasificacion/productos` },
                        { label: "Clientes", href: `${basePath}/clasificacion/clientes` },
                        { label: "Por marca", href: `${basePath}/clasificacion/marcas` },
                      ].map((subItem, index) => {
                        const isSubActive = pathname === subItem.href;
                        return (
                          <Link
                            key={index}
                            href={subItem.href}
                            onClick={() => {
                              if (window.matchMedia("(max-width: 767px)").matches) onToggle();
                            }}
                          >
                            <div
                              className={`px-4 py-2 text-sm rounded-lg transition-colors ${isSubActive ? `${accentColor} font-medium bg-white/5` : "text-slate-400 hover:text-white hover:bg-slate-800/30"}`}
                            >
                              {subItem.label}
                            </div>
                          </Link>
                        );
                      })}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            )}

            {/* Submenú Desplegable de REPORTES de Inteligencia de Negocio (lib/inteligencia-negocio/reportes.ts) */}
            {isBIRole && allowedSections.includes("bi_reportes") && (
              <div className="space-y-1">
                <button
                  onClick={() => setIsReportsOpen(!isReportsOpen)}
                  className="w-full group flex items-center justify-between px-4 py-3 rounded-xl transition-all duration-200 hover:bg-slate-800/50 hover:text-white"
                >
                  <div className="flex items-center gap-3">
                    <BarChart3 size={20} className="text-slate-400" />
                    <span className="text-sm">{t("reportes")}</span>
                  </div>
                  <ChevronDown
                    size={16}
                    className={`text-slate-400 transition-transform duration-200 ${isReportsOpen ? "rotate-180" : ""}`}
                  />
                </button>

                <AnimatePresence>
                  {isReportsOpen && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                      className="pl-9 space-y-1 overflow-hidden"
                    >
                      {[
                        { label: "Facturación", href: `${basePath}/reportes/facturacion` },
                        { label: "Productos", href: `${basePath}/reportes/productos` },
                        { label: "Clientes", href: `${basePath}/reportes/clientes` },
                      ].map((subItem, index) => {
                        const isSubActive = pathname === subItem.href;
                        return (
                          <Link
                            key={index}
                            href={subItem.href}
                            onClick={() => {
                              if (window.matchMedia("(max-width: 767px)").matches) onToggle();
                            }}
                          >
                            <div
                              className={`px-4 py-2 text-sm rounded-lg transition-colors ${isSubActive ? `${accentColor} font-medium bg-white/5` : "text-slate-400 hover:text-white hover:bg-slate-800/30"}`}
                            >
                              {subItem.label}
                            </div>
                          </Link>
                        );
                      })}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            )}

            {/* Submenú Desplegable de REPORTES Original */}
            {hasReportsPermission && (
              <div className="space-y-1">
                <button
                  onClick={() => setIsReportsOpen(!isReportsOpen)}
                  className="w-full group flex items-center justify-between px-4 py-3 rounded-xl transition-all duration-200 hover:bg-slate-800/50 hover:text-white"
                >
                  <div className="flex items-center gap-3">
                    <BarChart3 size={20} className="text-slate-400" />
                    <span className="text-sm">{t("reportes")}</span>
                  </div>
                  <ChevronDown
                    size={16}
                    className={`text-slate-400 transition-transform duration-200 ${isReportsOpen ? "rotate-180" : ""}`}
                  />
                </button>

                <AnimatePresence>
                  {isReportsOpen && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                      className="pl-9 space-y-1 overflow-hidden"
                    >
                      {[
                        { label: t("inventario"), slug: "/reports/inventory" },
                        { label: t("por_vendedor"), slug: "/reports/sellers" },
                        { label: t("por_cliente"), slug: "/reports/clients" },
                      ].map((subItem, index) => {
                        const subHref = `${basePath}${subItem.slug}`;
                        const isSubActive = pathname === subHref;

                        return (
                          <Link
                            key={index}
                            href={subHref}
                            onClick={() => {
                              if (
                                window.matchMedia("(max-width: 767px)").matches
                              )
                                onToggle();
                            }}
                          >
                            <div
                              className={`px-4 py-2 text-sm rounded-lg transition-colors ${isSubActive ? `${accentColor} font-medium bg-white/5` : "text-slate-400 hover:text-white hover:bg-slate-800/30"}`}
                            >
                              {subItem.label}
                            </div>
                          </Link>
                        );
                      })}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            )}

            {/* Submenú Desplegable de MARKETING (superadmin e Inteligencia de Negocio) */}
            {(userRole === "superAdmin" || isBIRole) && (
              <div className="space-y-1">
                <button
                  onClick={() => setIsMarketingOpen(!isMarketingOpen)}
                  className="w-full group flex items-center justify-between px-4 py-3 rounded-xl transition-all duration-200 hover:bg-slate-800/50 hover:text-white"
                >
                  <div className="flex items-center gap-3">
                    <Megaphone size={20} className="text-slate-400" />
                    <span className="text-sm">Marketing</span>
                  </div>
                  <ChevronDown
                    size={16}
                    className={`text-slate-400 transition-transform duration-200 ${isMarketingOpen ? "rotate-180" : ""}`}
                  />
                </button>

                <AnimatePresence>
                  {isMarketingOpen && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                      className="pl-9 space-y-1 overflow-hidden"
                    >
                      {[
                        { label: "Plan de Contenido", href: `${basePath}/vista-custom` },
                        { label: "Frecuencia CPM", href: `${basePath}/frecuencia-cpm` },
                        { label: "Banco de Flyers", href: `${basePath}/banco-imagenes` },
                        { label: "KPI de Diseños", href: `${basePath}/disenos` },
                        // Material POP vive en /adminleads (no hay copia bajo
                        // /superadmin): el enlace va a esa ruta.
                        // Marketing y Electrodomésticos no entra a /adminleads: tiene su copia.
                        { label: t("material_pop"), href: esRolMarketingElectro(userRole) ? `${basePath}/material-pop` : `/${locale}/adminleads/material-pop` },
                        ...(allowedSections.includes("competencia_redes")
                          ? [{ label: "Competencia en redes", href: `/${locale}/adminleads/competencia` }]
                          : []),
                        ...(allowedSections.includes("kpi_contenido")
                          ? [{ label: "KPI de contenido", href: `/${locale}/adminleads/kpi-contenido` }]
                          : []),
                        ...(allowedSections.includes("clientes_marketing")
                          ? [{ label: "Clientes de mercadeo", href: `/${locale}/adminleads/clientes` }]
                          : []),
                        ...(allowedSections.includes("sorteo_caracas")
                          ? [{ label: t("sorteo_caracas"), href: `${basePath}/sorteo` }]
                          : []),
                        ...(allowedSections.includes("opiniones")
                          ? [{ label: t("opiniones"), href: `${basePath}/opiniones` }]
                          : []),
                      ].map((subItem, index) => {
                        const isSubActive = pathname === subItem.href;
                        return (
                          <Link
                            key={index}
                            href={subItem.href}
                            onClick={() => {
                              if (window.matchMedia("(max-width: 767px)").matches) onToggle();
                            }}
                          >
                            <div
                              className={`px-4 py-2 text-sm rounded-lg transition-colors ${isSubActive ? `${accentColor} font-medium bg-white/5` : "text-slate-400 hover:text-white hover:bg-slate-800/30"}`}
                            >
                              {subItem.label}
                            </div>
                          </Link>
                        );
                      })}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            )}

            {/* Submenú Desplegable de ADMINISTRACIÓN (solo superadmin) */}
            {userRole === "superAdmin" && (
              <div className="space-y-1">
                <button
                  onClick={() => setIsAdministracionOpen(!isAdministracionOpen)}
                  className="w-full group flex items-center justify-between px-4 py-3 rounded-xl transition-all duration-200 hover:bg-slate-800/50 hover:text-white"
                >
                  <div className="flex items-center gap-3">
                    <Activity size={20} className="text-slate-400" />
                    <span className="text-sm">Administración</span>
                  </div>
                  <ChevronDown
                    size={16}
                    className={`text-slate-400 transition-transform duration-200 ${isAdministracionOpen ? "rotate-180" : ""}`}
                  />
                </button>

                <AnimatePresence>
                  {isAdministracionOpen && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                      className="pl-9 space-y-1 overflow-hidden"
                    >
                      {[
                        { label: "Salud Administrativa", href: `/${locale}/administracion` },
                        { label: "Gastos y Presupuesto", href: `/${locale}/administracion/gastos` },
                        { label: "Cuentas por Pagar", href: `/${locale}/administracion/cuentas-por-pagar` },
                        { label: "Tesorería y Bancos", href: `/${locale}/administracion/tesoreria` },
                        { label: "Conciliación Binance", href: `/${locale}/administracion/binance` },
                        { label: "Conciliación bancaria", href: `/${locale}/administracion/bancos` },
                        { label: "Pagos entre sedes", href: `/${locale}/administracion/intercompania` },
                        { label: "Fiscal", href: `/${locale}/administracion/fiscal` },
                        { label: "Contabilidad y cierre", href: `/${locale}/administracion/contabilidad` },
                      ].map((subItem, index) => {
                        const isSubActive = pathname === subItem.href;
                        return (
                          <Link
                            key={index}
                            href={subItem.href}
                            onClick={() => {
                              if (window.matchMedia("(max-width: 767px)").matches) onToggle();
                            }}
                          >
                            <div
                              className={`px-4 py-2 text-sm rounded-lg transition-colors ${isSubActive ? `${accentColor} font-medium bg-white/5` : "text-slate-400 hover:text-white hover:bg-slate-800/30"}`}
                            >
                              {subItem.label}
                            </div>
                          </Link>
                        );
                      })}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            )}

            {/* Submenú Desplegable de IT (solo superadmin): lo que hace el rol IT */}
            {userRole === "superAdmin" && allowedSections.includes("notas_credito") && (
              <div className="space-y-1">
                <button
                  onClick={() => setIsITOpen(!isITOpen)}
                  className="w-full group flex items-center justify-between px-4 py-3 rounded-xl transition-all duration-200 hover:bg-slate-800/50 hover:text-white"
                >
                  <div className="flex items-center gap-3">
                    <Monitor size={20} className="text-slate-400" />
                    <span className="text-sm">IT</span>
                    {!isITOpen && notasCredito.pendientes > 0 && (
                      <span className="text-[10px] font-semibold rounded-full bg-amber-500/20 text-amber-300 px-1.5 py-0.5">
                        {notasCredito.pendientes}
                      </span>
                    )}
                  </div>
                  <ChevronDown
                    size={16}
                    className={`text-slate-400 transition-transform duration-200 ${isITOpen ? "rotate-180" : ""}`}
                  />
                </button>

                <AnimatePresence>
                  {isITOpen && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                      className="pl-9 space-y-1 overflow-hidden"
                    >
                      {[
                        {
                          label: `Notas de crédito${notasCredito.pendientes ? ` (${notasCredito.pendientes})` : ""}`,
                          href: `/${locale}/notas-credito`,
                        },
                      ].map((subItem, index) => {
                        const isSubActive = pathname === subItem.href;
                        return (
                          <Link
                            key={index}
                            href={subItem.href}
                            onClick={() => {
                              if (window.matchMedia("(max-width: 767px)").matches) onToggle();
                            }}
                          >
                            <div
                              className={`px-4 py-2 text-sm rounded-lg transition-colors ${isSubActive ? `${accentColor} font-medium bg-white/5` : "text-slate-400 hover:text-white hover:bg-slate-800/30"}`}
                            >
                              {subItem.label}
                            </div>
                          </Link>
                        );
                      })}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            )}

            {/* Submenú Desplegable de RECURSOS HUMANOS (solo superadmin) */}
            {userRole === "superAdmin" && (
              <div className="space-y-1">
                <button
                  onClick={() => setIsRRHHOpen(!isRRHHOpen)}
                  className="w-full group flex items-center justify-between px-4 py-3 rounded-xl transition-all duration-200 hover:bg-slate-800/50 hover:text-white"
                >
                  <div className="flex items-center gap-3">
                    <UserSearch size={20} className="text-slate-400" />
                    <span className="text-sm">Recursos Humanos</span>
                  </div>
                  <ChevronDown
                    size={16}
                    className={`text-slate-400 transition-transform duration-200 ${isRRHHOpen ? "rotate-180" : ""}`}
                  />
                </button>

                <AnimatePresence>
                  {isRRHHOpen && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                      className="pl-9 space-y-1 overflow-hidden"
                    >
                      {[
                        { label: "Solicitudes de personal", href: `/${locale}/solicitudes-personal` },
                        { label: "Selección de personal", href: `/${locale}/recursos_humanos/seleccion` },
                        { label: "Asistencia", href: `/${locale}/recursos_humanos/asistencia` },
                        { label: "Organigrama", href: `/${locale}/organigrama` },
                        { label: "Flujogramas", href: `/${locale}/flujogramas` },
                      ].map((subItem, index) => {
                        const isSubActive = pathname === subItem.href;
                        return (
                          <Link
                            key={index}
                            href={subItem.href}
                            onClick={() => {
                              if (window.matchMedia("(max-width: 767px)").matches) onToggle();
                            }}
                          >
                            <div
                              className={`px-4 py-2 text-sm rounded-lg transition-colors ${isSubActive ? `${accentColor} font-medium bg-white/5` : "text-slate-400 hover:text-white hover:bg-slate-800/30"}`}
                            >
                              {subItem.label}
                            </div>
                          </Link>
                        );
                      })}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            )}

            {/* Submenú Desplegable de INTELIGENCIA DE NEGOCIO (solo superadmin): las pantallas propias
                del rol BI (Días promedio, Reportes y Clasificación), que viven en /inteligencia_negocio. */}
            {userRole === "superAdmin" && (
              <div className="space-y-1">
                <button
                  onClick={() => setIsBIOpen(!isBIOpen)}
                  className="w-full group flex items-center justify-between px-4 py-3 rounded-xl transition-all duration-200 hover:bg-slate-800/50 hover:text-white"
                >
                  <div className="flex items-center gap-3">
                    <PieChart size={20} className="text-slate-400" />
                    <span className="text-sm">Inteligencia de Negocio</span>
                  </div>
                  <ChevronDown
                    size={16}
                    className={`text-slate-400 transition-transform duration-200 ${isBIOpen ? "rotate-180" : ""}`}
                  />
                </button>

                <AnimatePresence>
                  {isBIOpen && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                      className="pl-9 space-y-1 overflow-hidden"
                    >
                      {[
                        {
                          grupo: "",
                          items: [
                            { label: "Días promedio", slug: "dias-promedio" },
                            { label: "Por llegar", slug: "por-llegar" },
                          ],
                        },
                        {
                          grupo: "Reportes",
                          items: [
                            { label: "Facturación", slug: "reportes/facturacion" },
                            { label: "Productos", slug: "reportes/productos" },
                            { label: "Clientes", slug: "reportes/clientes" },
                          ],
                        },
                        {
                          grupo: "Clasificación",
                          items: [
                            { label: "Productos", slug: "clasificacion/productos" },
                            { label: "Clientes", slug: "clasificacion/clientes" },
                            { label: "Por marca", slug: "clasificacion/marcas" },
                          ],
                        },
                      ].map(({ grupo, items }) => (
                        <div key={grupo || "general"} className="space-y-1">
                          {grupo && (
                            <p className="px-4 pt-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">{grupo}</p>
                          )}
                          {items.map((subItem) => {
                            const href = `/${locale}/inteligencia_negocio/${subItem.slug}`;
                            const isSubActive = pathname === href;
                            return (
                              <Link
                                key={subItem.slug}
                                href={href}
                                onClick={() => {
                                  if (window.matchMedia("(max-width: 767px)").matches) onToggle();
                                }}
                              >
                                <div
                                  className={`px-4 py-2 text-sm rounded-lg transition-colors ${isSubActive ? `${accentColor} font-medium bg-white/5` : "text-slate-400 hover:text-white hover:bg-slate-800/30"}`}
                                >
                                  {subItem.label}
                                </div>
                              </Link>
                            );
                          })}
                        </div>
                      ))}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            )}

            {/* Submenú Desplegable de GERENTE DE MARCA: para el superadmin, las pantallas del rol, que
                viven en /gerente_marca (sin ?gerente= se ven las marcas de todos juntas), y la asignación;
                para el vendedor con marcas asignadas, «Mis marcas» con esas mismas pantallas. */}
            {((userRole === "superAdmin" && allowedSections.includes("gerencia_marca")) || (esVendedorSesion && vendedorConMarcas)) && (
              <div className="space-y-1">
                <button
                  onClick={() => setIsGMOpen(!isGMOpen)}
                  className="w-full group flex items-center justify-between px-4 py-3 rounded-xl transition-all duration-200 hover:bg-slate-800/50 hover:text-white"
                >
                  <div className="flex items-center gap-3">
                    <Award size={20} className="text-slate-400" />
                    <span className="text-sm">{esVendedorSesion ? "Mis marcas" : "Gerente de Marca"}</span>
                  </div>
                  <ChevronDown
                    size={16}
                    className={`text-slate-400 transition-transform duration-200 ${isGMOpen ? "rotate-180" : ""}`}
                  />
                </button>

                <AnimatePresence>
                  {isGMOpen && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                      className="pl-9 space-y-1 overflow-hidden"
                    >
                      {[
                        { label: "Dashboard", href: `/${locale}/gerente_marca` },
                        { label: "Meta del mes", href: `/${locale}/gerente_marca/metas` },
                        { label: "Inventario por marca", href: `/${locale}/gerente_marca/inventario` },
                        { label: "Antigüedad de inventario", href: `/${locale}/gerente_marca/antiguedad` },
                        { label: "Ventas por marca", href: `/${locale}/gerente_marca/ventas` },
                        { label: "Clientes y vendedores", href: `/${locale}/gerente_marca/clientes` },
                        // El vendedor ya tiene su Banco de Flyers en el menú.
                        ...(esVendedorSesion ? [] : [
                          { label: "Banco de Flyers", href: `/${locale}/gerente_marca/banco-imagenes` },
                          { label: "Configuración de marcas", href: `/${locale}/gerente_marca/configuracion` },
                        ]),
                      ].map((subItem, index) => {
                        const isSubActive = pathname === subItem.href;
                        return (
                          <Link
                            key={index}
                            href={subItem.href}
                            onClick={() => {
                              if (window.matchMedia("(max-width: 767px)").matches) onToggle();
                            }}
                          >
                            <div
                              className={`px-4 py-2 text-sm rounded-lg transition-colors ${isSubActive ? `${accentColor} font-medium bg-white/5` : "text-slate-400 hover:text-white hover:bg-slate-800/30"}`}
                            >
                              {subItem.label}
                            </div>
                          </Link>
                        );
                      })}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            )}
          </nav>

          {/* Reportar al equipo del panel: anclado, fuera del menú que se reordena, para todos los roles
              menos los desarrolladores y Gabriel, que tienen los tickets en el header (lib/tickets). */}
          {!ticketsEnHeader && (
            <div className="flex-shrink-0 px-4 pb-3 pt-2">
              <Link
                href={`/${locale}/tickets`}
                onClick={() => { if (window.matchMedia("(max-width: 767px)").matches) onToggle(); }}
                className={`group relative flex items-center gap-3 overflow-hidden rounded-2xl bg-gradient-to-r from-indigo-600 via-blue-600 to-cyan-500 px-4 py-3 text-white shadow-lg shadow-blue-900/40 ring-1 ring-white/10 transition hover:-translate-y-0.5 hover:shadow-blue-700/50 ${
                  /\/tickets(\/|$)/.test(pathname) ? "ring-2 ring-white/60" : ""
                }`}
              >
                <span className="pointer-events-none absolute inset-y-0 -left-1/2 w-1/2 -skew-x-12 bg-gradient-to-r from-transparent via-white/25 to-transparent transition-transform duration-700 group-hover:translate-x-[320%]" />
                <span className="relative flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl bg-white/20">
                  <MessageSquarePlus size={18} />
                  {ticketsSinVer > 0 && (
                    <span
                      className="absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold leading-none text-white ring-2 ring-blue-600"
                      aria-label={`${ticketsSinVer} con respuesta sin ver`}
                    >
                      {ticketsSinVer > 99 ? "99+" : ticketsSinVer}
                    </span>
                  )}
                </span>
                <span className="relative min-w-0 flex-1">
                  <span className="block text-sm font-bold leading-tight">Reportar al equipo</span>
                  <span className="block truncate text-[11px] text-blue-100">Fallas, mejoras e ideas del panel</span>
                </span>
                <Pin size={14} className="relative flex-shrink-0 rotate-45 text-white/70" aria-label="Anclado" />
              </Link>
            </div>
          )}

          {/* Footer del Sidebar */}
          <div className="p-4 bg-slate-900/50 border-t border-slate-800/50">
            <div className="flex items-center gap-3 px-2 py-3 mb-2">
              <div
                className={`h-9 w-9 rounded-full ${bgColor} flex items-center justify-center text-xs font-bold text-white uppercase shadow-inner`}
              >
                {userName.substring(0, 2)}
              </div>
              <div className="flex-1 overflow-hidden">
                <p className="text-sm font-bold text-white truncate">
                  {userName}
                </p>
                <p
                  className={`text-[10px] ${accentColor} truncate uppercase font-bold`}
                >
                  {userRole === "superAdmin" ? t("super_admin") : user.role}
                </p>
              </div>
            </div>
            <button
              onClick={handleLogout}
              className="w-full flex items-center gap-3 px-4 py-2 text-sm text-slate-400 hover:text-red-400 hover:bg-red-400/5 rounded-lg transition-colors"
            >
              <LogOut size={18} /> <span>{t("cerrar_sesion")}</span>
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
