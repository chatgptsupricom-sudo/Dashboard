// Tipos de roles - Actualizados para coincidir con SQL
export enum UserRole {
  SUPER_ADMIN = "superAdmin",
  MARKETING_MANAGEMENT = "marketingManagement",
  MARKETING = "marketing",
  PROGRAMMERS = "programmers",
  AUDIT = "audit",
  SELLER = "seller",
  ADMIN_LEADS = "adminLeads",
  GERENTE_VENTA = "Gerencia De Ventas",
  GERENTE_OPERACIONES = "Gerente de Operaciones",
  RECURSOS_HUMANOS = "recursos humanos",
  COMPRAS = "compras",
  RMA = "rma",
  CUENTAS_POR_COBRAR = "cuentas por cobrar",
  DISENADOR = "diseñador",
  ASISTENTE_VENTAS = "asistente de ventas",
  ADMINISTRACION = "administración",
  SEGURIDAD = "seguridad",
  ALMACEN = "almacen",
  PROCESOS = "procesos",
  IT = "it",
  INTELIGENCIA_NEGOCIO = "inteligencia de negocio",
  GERENTE_MARCA = "gerente de marca",
  MARKETING_ELECTRO = "marketing y electrodomesticos",
  MARKETING_CONTENIDO = "marketing y contenido",
}

// Permisos por rol
export type RolePermissions = {
  [K in UserRole]: {
    canViewAllSections: boolean;
    canManageUsers: boolean;
    canEditUsers: boolean;
    canDisableUsers: boolean;
    canViewAudit: boolean;
    sections: string[];
  };
};

export const rolePermissions: RolePermissions = {
  [UserRole.SUPER_ADMIN]: {
    canViewAllSections: true,
    canManageUsers: true,
    canEditUsers: true,
    canDisableUsers: true,
    canViewAudit: true,
    sections: [
      "politicas", // Políticas y Acuerdos (lib/politicas)
      "alert", // Sistema de alertas para el SuperAdmin
      "dashboard", // Stats y KPIs generales
      "graficas", // Centro de mando: gráficas de todas las áreas (lib/graficas)
      "adminleads", // Clave para el menú principal (Dashboard Leads)
      "monitoreo_leads", // Clave para el submenú Monitoreo
      "cierres_adminleads", // Clave para el submenú Cierres
      "recompra_adminleads", // Recompra de clientes de leads
      "compras_mes_adminleads", // Clientes que compraron en el mes
      "stoplight_reports", // Reportes de Stoplight
      "seguridad", // Recepción y despacho de RMA (el módulo vive en /seguridad)
      "salud_financiera", // Administración: índice de salud financiera
      "gastos_presupuesto", // Administración: gastos vs presupuesto
      "admin_cxp", // Administración: cuentas por pagar
      "admin_tesoreria", // Administración: tesorería y bancos
      "admin_binance", // Administración: conciliación de pagos de Binance
      "admin_bancos", // Administración: conciliación bancaria (estado de cuenta, cobros de Odoo y comprobantes)
      "admin_intercompania", // Administración: pagos entre sedes y a qué facturas se aplicaron
      "admin_fiscal", // Administración: fiscal (SENIAT / DGI)
      "admin_contabilidad", // Administración: contabilidad y cierre
      "users", // Gestión de usuarios
      "reports", // Reportes
      "seller_map", // Para Christian Rodriguez
      "actividad", // Activaciones
      "inventory", // Stock publicitario
      "audit",
      "auditoria_panel", // Auditoría de acciones
      "auditoria_nc", // Auditoría de notas de crédito, facturas anuladas y reabiertas
      "calidad_odoo", // Calidad de datos de Odoo: errores y desorden a corregir (para el auditor)
      "marketing_management", // Gestión de marketing
      "marketing", // Marketing operativo
      "agenteia", // Agente IA para pruebas internas
      "integraciondepago", // Integración De Pago
      "compras", // Agregado para que el SuperAdmin también vea compras
      "ordenes_compra", // Órdenes de compra: cola de aprobación del SuperAdmin
      "recepcion_packing", // Packing lists y su recepción en Almacén
      "cuota", // Gestión de cuotas de vendedores
      "MapaClientes", // Mapa de Clientes
      "spiff", // Gestión de spiffs por marca
      "reportes_comerciales", // Sección Reportes Comerciales (trimestral Panamá por marca)
      "reporte_diario", // Reporte Diario de Ventas
      "reporte_ventas", // Reporte de Ventas (desglose Smartbitt + clientes inactivos)
      "semaforo_clientes", // Semáforo de clientes: cartera en verde/amarillo/rojo (lib/semaforo-clientes)
      "mercancia_valencia", // Mercancía que Caracas le compró a Valencia y cuánto sigue allá (lib/ventas/mercanciaValencia.ts)
      "planificacion_visitas", // Planificación de visitas (PL-CAP-01), en el desplegable Ventas
      "cupo_credito", // Cupo de crédito: consumo del límite por cliente, vendedor y zona, con histórico (lib/cupo-credito)
      "perfiles_clientes", // Perfiles que los clientes escriben en Mi cuenta de la tienda web (lib/tienda-web/clientes/perfilesPanel.ts)
      "rotacion_inventario", // Rotación de inventario: semáforo por días sin venta y apoyo de marcas (lib/rotacion-inventario)
      "precios_tienda", // Precios faltantes de la tienda web: lo publicado sin precio en la lista de la sede (lib/tienda-web/preciosFaltantes.ts)
      "crear_cliente", // Crear clientes en Odoo con validaciones (lib/clientes-odoo)
      "metas_marca", // Metas de venta por marca y cumplimiento (Ventas > Metas por Marca)
      "stock_marca", // Stock vs vendido por marca, % vendido (Ventas > Stock por Marca)
      "sorteo_caracas", // Ruleta del sorteo de clientes, sede configurable (Ventas > Sorteo de clientes)
      "opiniones", // Opiniones de clientes (encuesta pública de ventas y RMA)
      "cuentas_por_cobrar", // Cuentas por Cobrar
      "cxc_pago_clientes", // Pago de Clientes
      "cxc_clasificacion_clientes", // Clasificación de clientes (buena/mala paga)
      "cxc_tiempo_cobro", // Tiempo de cobro (días de emisión a pago completo)
      "cxc_incobrables", // Incobrables marcados a mano, con justificación
      "cxc_sobregiro", // Sobregiro: uso del límite de crédito de cada cliente
      "cupo_credito", // Cupo de crédito de su sede: por cliente, vendedor, zona e histórico (lib/cupo-credito)
      "cxc_facturado_detallado", // Facturado detallado: el reporte de Odoo de cualquier mes
      "cxc_pagos_reportados", // Pagos reportados por los clientes desde Mi cuenta de la tienda web
      "rma", // Servicio Técnico / RMA
      "banco_imagenes", // Banco de Imágenes (AdminLeads)
      "vista_custom", // Vista HTML personalizada de AdminLeads
      "frecuencia_cpm", // HTML de Frecuencia CPM (mismo flujo que vista_custom)
      "catalogo_disenos", // Catálogo de Diseños del Diseñador
      "material_pop", // Inventario de Material POP (solo AdminLeads Valencia)
      "competencia_redes", // Competencia en redes: Instagram propio vs competidores (lib/marketing/competencia.ts)
      "kpi_contenido",
      "clientes_marketing",
      "organigrama", // Organigrama y actividades de cada cargo (también rol Procesos)
      "flujogramas", // Flujogramas de procesos (también rol Procesos)
      "manuales", // Manuales y tutoriales de cada rol (también los escribe, como Procesos)
      "gerencia_marca", // Lo que ve cada Gerente de Marca y a quién se le asigna cada marca
      "seleccion_personal", // Matriz de selección de personal (también RRHH)
      "solicitudes_personal", // Aprueba las solicitudes de personal de los gerentes
      "asistencia", // Asistencia por biométrico (también RRHH)
      "rutagrama", // Rutagrama de los nuevos ingresos (también RRHH)
    ],
  },
  [UserRole.MARKETING_MANAGEMENT]: {
    canViewAllSections: false,
    canManageUsers: true,
    canEditUsers: true,
    canDisableUsers: true,
    canViewAudit: true,
    sections: ["dashboard", "users", "audit"],
  },
  [UserRole.MARKETING]: {
    canViewAllSections: false,
    canManageUsers: false,
    canEditUsers: false,
    canDisableUsers: false,
    canViewAudit: false,
    sections: ["dashboard", "reports"], // Vista para Jose & Marlyn
  },
  [UserRole.PROGRAMMERS]: {
    canViewAllSections: true,
    canManageUsers: true,
    canEditUsers: true,
    canDisableUsers: true,
    canViewAudit: true,
    sections: ["dashboard", "users", "audit"],
  },
  [UserRole.AUDIT]: {
    canViewAllSections: false,
    canManageUsers: false,
    canEditUsers: false,
    canDisableUsers: false,
    canViewAudit: true,
    sections: ["audit"], // Vista para Juan & Ramon
  },
  [UserRole.SELLER]: {
    canViewAllSections: false,
    canManageUsers: false,
    canEditUsers: false,
    canDisableUsers: false,
    canViewAudit: false,
    sections: [
      "dashboard",
      "metodo_retiro", // Método de retiro de sus pedidos (sucursal, ruta o transporte externo)
      "rma_seller", // Casos de RMA de sus clientes, del ticket a la entrega (solo lectura)
      "rma_por_llegar_seller", // Equipos de sus clientes por llegar a RMA; aviso a los 3 días hábiles
      "buscar_factura_seller", // Buscar factura de RMA en la sede de su cids
      "clientes",
      "leads",
      "cierres",
      "catalogo",
      "actividad",
      "top_clientes",
      "semaforo_clientes", // Semáforo de su cartera (lib/semaforo-clientes)
      "cupo_credito", // Cupo de crédito: consumo del límite por cliente, vendedor y zona, con histórico (lib/cupo-credito)
      "perfiles_clientes", // Perfiles que los clientes escriben en Mi cuenta de la tienda web (lib/tienda-web/clientes/perfilesPanel.ts)
      "spiff",
      "planificacion_visitas",
      "banco_imagenes_seller",
      // Solicitudes de Material POP (solo vendedores de Valencia; el corte por
      // sede lo imponen el middleware y el cidsOnly del menu)
      "material_pop_seller",
      // Stoplight Report — el grupo "Ventas" completo, pero con SUS propias
      // cifras (la API /api/vendedores/stoplight filtra por s.user_id).
      "stoplight_reports",
    ], // IDs que deben coincidir con menuItems
  },
  [UserRole.ADMIN_LEADS]: {
    canViewAllSections: false,
    canManageUsers: false,
    canEditUsers: false,
    canDisableUsers: false,
    canViewAudit: false,
    sections: [
      "sales_dashboard",
      "adminleads",
      "monitoreo_leads",
      "cierres_adminleads",
      "recompra_adminleads",
      "compras_mes_adminleads",
      "configuracion_leads",
      "catalogo_adminleads",
      "catalogo_disenador",
      "llegadas_disenador",
      "banco_imagenes",
      "actividad",
      "vista_custom",
      "frecuencia_cpm",
      "competencia_redes",
      "kpi_contenido",
      "clientes_marketing",
      "material_pop", // Inventario de Material POP (solo AdminLeads Valencia)
      "mapa_clientes_adminleads", // Mapa de clientes: solo cantidades, elige Venezuela o Panamá (lib/mapaClientes/acceso.ts)
    ],
  },
  // AdminLeads sin Leads (lib/auth/marketingContenido.ts): usa las pantallas
  // de /adminleads que no son de Leads. Orden = el del menú.
  [UserRole.MARKETING_CONTENIDO]: {
    canViewAllSections: false,
    canManageUsers: false,
    canEditUsers: false,
    canDisableUsers: false,
    canViewAudit: false,
    sections: [
      "actividad",
      "vista_custom",
      "frecuencia_cpm",
      "competencia_redes",
      "kpi_contenido",
      "clientes_marketing",
      "banco_imagenes",
      "material_pop",
      "sales_dashboard", // Rotación de productos (/adminleads/dashboard)
      "catalogo_adminleads",
      "llegadas_disenador",
    ],
  },
  [UserRole.GERENTE_VENTA]: {
    canViewAllSections: false,
    canManageUsers: false,
    canEditUsers: false,
    canDisableUsers: false,
    canViewAudit: false,
    sections: ["politicas", "solicitudes_personal", "dashboard", "cuota", "MapaClientes", "inventory", "actividad", "spiff", "metodo_retiro", "planificacion_visitas", "reportes_comerciales", "reporte_diario", "reporte_ventas", "semaforo_clientes", "cupo_credito", "perfiles_clientes", "rotacion_inventario", "precios_tienda", "opiniones", "cuentas_por_cobrar", "stoplight_reports", "estado_cuenta", "mercancia_valencia"],
  },
  [UserRole.ASISTENTE_VENTAS]: {
    canViewAllSections: false,
    canManageUsers: false,
    canEditUsers: false,
    canDisableUsers: false,
    canViewAudit: false,
    sections: ["dashboard", "cuota", "spiff", "reporte_diario", "catalogo", "estado_cuenta", "metodo_retiro", "crear_cliente"],
  },
  [UserRole.ADMINISTRACION]: {
    canViewAllSections: false,
    canManageUsers: false,
    canEditUsers: false,
    canDisableUsers: false,
    canViewAudit: false,
    // Sin "dashboard": su inicio es Salud Administrativa (/administracion).
    sections: [
      "politicas", // Políticas y Acuerdos (lib/politicas)
      "solicitudes_personal", // Solicitudes de personal (lib/solicitudes-personal)
      "salud_financiera",
      "gastos_presupuesto",
      "admin_cxp",
      "admin_tesoreria",
      "admin_binance",
      "admin_bancos",
      "admin_intercompania",
      "admin_fiscal",
      "admin_contabilidad",
      // Todas las secciones de Cuentas por Cobrar (desplegable en el menu).
      "cuentas_por_cobrar",
      "cxc_alerts",
      "cxc_contado_credito",
      "cxc_pago_clientes",
      "cxc_clasificacion_clientes",
      "cxc_tiempo_cobro",
      "cxc_incobrables",
      "cxc_sobregiro",
      "cxc_facturado_detallado", // Facturado detallado: el reporte de Odoo de cualquier mes
      "cxc_pagos_reportados", // Pagos reportados por los clientes desde Mi cuenta de la tienda web
      "spiff", // Spiff de su sede, solo lectura, con las facturas de soporte para pagarlo
      "stoplight_reports",
      "integraciondepago",
      "referencia_comercial",
      "cxc_search",
      "cxc_top_clients",
      "estado_cuenta",
    ],
  },
  [UserRole.GERENTE_OPERACIONES]: {
    canViewAllSections: false,
    canManageUsers: false,
    canEditUsers: false,
    canDisableUsers: false,
    canViewAudit: true,
    sections: [
      "politicas", // Políticas y Acuerdos (lib/politicas)
      "solicitudes_personal", // Solicitudes de personal (lib/solicitudes-personal)
      "dashboard", // Stats y KPIs generales
      "actividad", // Activaciones
      "users", // Gestión de usuarios
      "cuota", // Gestion de Cuota
      "reports", // Reportes
      "MapaClientes", // Para Christian Rodriguez
      "inventory", // Stock publicitario
      "inventario_fisico", // Inventario físico del almacén principal de cada sede: lo dirige (lib/inventario-fisico)
      "integraciondepago", // Integración De Pago,
      "audit", // Auditoria de Odoo
      "auditoria_panel", // Auditoría de acciones
      "spiff", // Gestión de spiffs por marca
      "planificacion_visitas", // Planificación de visitas (marca realizadas, como Gerencia de Ventas)
      "cuentas_por_cobrar", // Cuentas por Cobrar
      // Alertas
      "alert", // Sistema de alertas
      // Ventas dropdown
      "reporte_diario", // Reporte Diario
      "reporte_ventas", // Reporte de Ventas (de su sede, payload.cids)
      "semaforo_clientes", // Semáforo de clientes de su sede (lib/semaforo-clientes)
      "cupo_credito", // Cupo de crédito: consumo del límite por cliente, vendedor y zona, con histórico (lib/cupo-credito)
      "perfiles_clientes", // Perfiles que los clientes escriben en Mi cuenta de la tienda web (lib/tienda-web/clientes/perfilesPanel.ts)
      "mercancia_valencia", // Caracas: facturas de Valencia con lo entregado y lo que resta (lib/ventas/mercanciaValencia.ts)
      "seller_map", // Mapa de Clientes (sub-item de Ventas)
      // Leads dropdown
      "adminleads", // Leads (permiso principal del dropdown)
      "monitoreo_leads", // Monitoreo de Leads
      "cierres_adminleads", // Cierres
      "recompra_adminleads", // Recompra de clientes
      "compras_mes_adminleads", // Clientes del mes
      "configuracion_leads", // Configuración de Leads
      // CxC dropdown sub-items
      "cxc_alerts", // Alertas CxC
      "stoplight_reports", // Stoplight Report
      "referencia_comercial", // Referencia Comercial
      "cxc_search", // Buscar Facturas
      "cxc_top_clients", // Top Clientes / Vendedor
      "cxc_pago_clientes", // Pago de Clientes
      "cxc_clasificacion_clientes", // Clasificación de clientes (buena/mala paga)
      "cxc_tiempo_cobro", // Tiempo de cobro (días de emisión a pago completo)
      "cxc_incobrables", // Incobrables marcados a mano, con justificación
      "cxc_sobregiro", // Sobregiro: uso del límite de crédito de cada cliente
      "cxc_facturado_detallado", // Facturado detallado: el reporte de Odoo de cualquier mes
    ],
  },
  [UserRole.RECURSOS_HUMANOS]: {
    canViewAllSections: false,
    canManageUsers: false,
    canEditUsers: false,
    canDisableUsers: false,
    canViewAudit: false,
    sections: [
      "politicas", // Políticas y Acuerdos (lib/politicas)
      "dashboard", // KPIs globales de personal
      "asistencia", // Asistencia por biométrico: carga del Excel, retardos y ausencias (lib/asistencia)
      "recibos_pago", // Emisión automatizada con firma digital
      "seleccion_personal", // Matriz de rastreo de selección de personal (lib/seleccion)
      "solicitudes_personal", // Solicitudes de personal aprobadas (lib/solicitudes-personal)
      "organigrama", // Organigrama (también lo edita)
      "flujogramas", // Flujogramas (también los edita)
      "rutagrama", // Rutagrama de los nuevos ingresos: enlace, mapa y planilla LOPCYMAT (lib/rutagrama)
      "solicitudes_permiso", // Gestión de ausencias y vacaciones
      "onboarding", // Digitalización de inducciones y rutograma
      "documentacion_institucional", // Manuales, cargo y código de vestimenta
      "clima_organizacional", // Buzón de sugerencias y encuestas
    ],
  },
  // NUEVA DEFINICIÓN: Rol Compras
  [UserRole.COMPRAS]: {
    canViewAllSections: false,
    canManageUsers: false,
    canEditUsers: false,
    canDisableUsers: false,
    canViewAudit: false,
    sections: [
      "politicas", // Políticas y Acuerdos (lib/politicas)
      "solicitudes_personal", // Solicitudes de personal (lib/solicitudes-personal)
      "dashboard",
      "sugeridos",
      "moq",
      "menor_rotacion",
      "mayor_rotacion",
      "cobertura",
      "rotacion_categoria",
      "tendencia",
      "stoplight_reports",
      "pareto_80_20",
      "clasificacion_clientes_compras", // Clasificación de clientes por actividad comercial (lib/inteligencia-negocio/clasificacion)
      "ordenes_compra", // Órdenes de compra: crear/editar/enviar a aprobación
      "recepcion_packing", // Packing lists: Compras los carga, Almacén los recibe
      "rotacion_inventario", // Rotación de inventario: solo la ve Oscar (correo en lib/rotacion-inventario/acceso.ts); el sidebar la oculta a los demás
      "actualizacion_precios", // Excel de asignación por sede → listas de precios de Odoo (lib/compras/actualizacionPrecios)
      "precios_tienda", // Precios faltantes de la tienda web: lo publicado sin precio en la lista de la sede (lib/tienda-web/preciosFaltantes.ts)
      "validar_factura", // Factura de compra → SKU que faltan en Odoo y crearlos (lib/compras/validarFactura)
    ],
  },
  [UserRole.RMA]: {
    canViewAllSections: false,
    canManageUsers: false,
    canEditUsers: false,
    canDisableUsers: false,
    canViewAudit: false,
    sections: [
      "dashboard", // Métricas de RMA (/rma)
      // Sin "rma": su item apuntaba también a /rma y se marcaba activo junto
      // con "dashboard". El inventario va separado por procedencia.
      "rma_por_llegar", // Tickets abiertos cuyo equipo todavía no llegó
      "rma_buscar_factura", // Buscar factura / serial: ¿el equipo se compró en la empresa?
      "rma_tabulador", // Precios del servicio con costo, para el presupuesto previo (lib/rma/presupuesto)
      "rma_inventario_supricom", // Inventario RMA de equipos vendidos por Supricom
      "rma_inventario_externo", // Inventario RMA de equipos no vendidos por Supricom
      "rma_nota_credito", // Solicitudes de nota de crédito (las aprueba superAdmin)
      "rma_personal", // Personal de RMA: cada rol registra solo a su gente
    ],
  },
  [UserRole.CUENTAS_POR_COBRAR]: {
    canViewAllSections: false,
    canManageUsers: false,
    canEditUsers: false,
    canDisableUsers: false,
    canViewAudit: false,
    sections: [
      "politicas", // Políticas y Acuerdos (lib/politicas)
      "dashboard",
      "cuentas_por_cobrar",
      "estado_cuenta", // Estado de cuenta por cliente, con descarga a Excel
      "stoplight_reports",
      "referencia_comercial",
      "integraciondepago",
      "cxc_alerts",
      "cxc_search",
      "cxc_top_clients",
      "cxc_contado_credito",
      "cxc_pago_clientes",
      "cxc_clasificacion_clientes", // Clasificación de clientes (buena/mala paga)
      "cxc_tiempo_cobro", // Tiempo de cobro (días de emisión a pago completo)
      "cxc_incobrables", // Incobrables marcados a mano, con justificación
      "cxc_sobregiro", // Sobregiro: uso del límite de crédito de cada cliente
      "cxc_facturado_detallado", // Facturado detallado: el reporte de Odoo de cualquier mes
      "cxc_pagos_reportados", // Pagos reportados por los clientes desde Mi cuenta de la tienda web
      "cxc_binance", // Conciliación Binance de su sede, solo lectura (lo del Excel)
      "cxc_bancos", // Comprobantes bancarios: subir los comprobantes de transferencias y Pago Movil de su sede
    ],
  },
  [UserRole.DISENADOR]: {
    canViewAllSections: false,
    canManageUsers: false,
    canEditUsers: false,
    canDisableUsers: false,
    canViewAudit: false,
    sections: [
      "sales_dashboard",
      "actividad",
      "catalogo_disenador",
      "catalogo", // El de AdminLeads: Valencia, Caracas o las dos (lib/adminleads/catalogo.ts)
      "llegadas_disenador",
      "catalogo_disenos", // Catálogo de Diseños propios (carga masiva por carpeta)
      "editor_ia_disenador", // Editor con IA (Seedream vía KIE)
      "vista_custom",
      "frecuencia_cpm",
      "banco_imagenes_seller", // Banco de Flyers (vista/descarga)
      "mapa_clientes_disenador", // Mapa de clientes en 3D: solo cantidades, país de su sede
    ],
  },
    // Rol Seguridad: el equipo de almacen/control de acceso de OSC.
    //
    // El modulo vive en /seguridad, fuera del dashboard, pero SI se llega
    // desde el sidebar del panel: se decidio integrarlo en vez de publicarlo
    // en un subdominio propio. Tres dominios sirviendo la misma aplicacion
    // eran tres despliegues que mantener sincronizados y tres logins
    // expuestos — y uno se quedo atras, sin limite de intentos en el login.
    //
    // `sections` sigue vacio porque este rol usa el layout de /seguridad, no
    // el sidebar del panel.
  [UserRole.SEGURIDAD]: {
    canViewAllSections: false,
    canManageUsers: false,
    canEditUsers: false,
    canDisableUsers: false,
    canViewAudit: false,
    // El modulo se unifico con el panel: usa el mismo layout oscuro y el mismo
    // sidebar que los demas roles. Antes tenia `sections: []` y una estetica
    // propia, heredada de cuando iba a vivir en su propio subdominio — esa
    // decision se revirtio y la apariencia se habia quedado atras.
    sections: [
      "dashboard",
      "seguridad",
      "seguridad_ingresos",
      "seguridad_despachos",
      "seguridad_por_llegar",
      "seguridad_mercancia_ingreso",
      "seguridad_mercancia_egreso",
      "seguridad_almacenistas",
    ],
  },
  // Prepara el egreso de mercancia — busca la orden de despacho, junta las
  // facturas del camion, asigna almacenista(s) — y se lo entrega a Seguridad,
  // que lo verifica en el porton (issue #44). Es DELIBERADAMENTE angosto: no
  // ve RMA (equipos de un cliente en reparacion) ni el resto de Mercancia
  // (ingresos, calificacion de almacenistas), que siguen siendo de Seguridad.
  // Separar quien carga el camion de quien lo verifica es el punto de esto.
  [UserRole.ALMACEN]: {
    canViewAllSections: false,
    canManageUsers: false,
    canEditUsers: false,
    canDisableUsers: false,
    canViewAudit: false,
    sections: [
      "dashboard",
      "almacen_egresos",
      "almacen_ordenes",
      "almacen_recepcion", // Recepción de contenedores por packing list
      "almacen_personal", // Almacenistas y choferes: solo Almacen los registra
      "almacen_unidades",
      "almacen_mantenimiento", // Mantenimiento de camiones y montacargas
      "almacen_actas_rma",
    ],
  },
  // Rol Procesos: documenta los procesos. Ve Manuales, donde crea y edita
  // (lib/manuales/datos.ts, puedeEditar), y el Organigrama con las
  // actividades de cada cargo (lib/organigrama/datos.ts).
  [UserRole.PROCESOS]: {
    canViewAllSections: false,
    canManageUsers: false,
    canEditUsers: false,
    canDisableUsers: false,
    canViewAudit: false,
    sections: ["politicas", "manuales", "organigrama", "flujogramas"],
  },
  // IT (Rangel): por ahora su trabajo en el panel es preaprobar notas de
  // credito. La entrada a /notas-credito la da ser responsable de un paso en
  // nc_aprobadores (lib/notas-credito/acceso.ts), no el rol.
  [UserRole.IT]: {
    canViewAllSections: false,
    canManageUsers: false,
    canEditUsers: false,
    canDisableUsers: false,
    canViewAudit: false,
    sections: ["notas_credito"],
  },
  // Inteligencia de Negocio (BI): ve los tableros de las tres sedes (Panamá 7,
  // Valencia 9, Caracas 10) y no cambia nada. Sus páginas viven en
  // /inteligencia_negocio (las mismas del SuperAdmin) y las APIs le cortan
  // todo lo que escribe (lib/auth/inteligenciaNegocio.ts).
  [UserRole.INTELIGENCIA_NEGOCIO]: {
    canViewAllSections: false,
    canManageUsers: false,
    canEditUsers: false,
    canDisableUsers: false,
    canViewAudit: false,
    sections: [
      "dashboard",
      "actividad",
      "stoplight_reports",
      "inventory",
      "bi_dias_promedio", // Días promedio de cobro, inventario y pago
      "bi_por_llegar", // Productos en camino y si ya se vendieron (lib/inteligencia-negocio/porLlegar.ts)
      "bi_precios", // Inteligencia comercial: tablero de precios, surtido y demanda (lib/inteligencia-negocio/comercial)
      "bi_rotacion_productos", // Rotación productos: el Dashboard de Productos de AdminLeads, con costo, fuera del desplegable Leads
      "bi_reportes", // Desplegable Reportes: Facturación, Productos, Clientes (lib/inteligencia-negocio/reportes.ts)
      "bi_clasificacion", // Desplegable Clasificación: productos, clientes y por marca (lib/inteligencia-negocio/clasificacion)
      "catalogo", // El de los vendedores, de Valencia (lib/catalogo/sede.ts)
      "agenteia",
      // Desplegable Leads
      "adminleads",
      "monitoreo_leads",
      "cierres_adminleads",
      "recompra_adminleads",
      "compras_mes_adminleads",
      "configuracion_leads",
      // Desplegable Ventas
      "reporte_diario",
      "reporte_ventas",
      "cuota",
      "metas_marca",
      "stock_marca",
      "reportes_comerciales",
      "semaforo_clientes", // Semáforo de clientes, las tres sedes (lib/semaforo-clientes)
      "cupo_credito", // Cupo de crédito: consumo del límite por cliente, vendedor y zona, con histórico (lib/cupo-credito)
      "rotacion_inventario", // Rotación de inventario, solo lectura (lib/rotacion-inventario)
      "precios_tienda", // Precios faltantes de la tienda web: lo publicado sin precio en la lista de la sede (lib/tienda-web/preciosFaltantes.ts)
      "crear_cliente", // Crear clientes en Odoo (lib/clientes-odoo); elige Valencia o Caracas
      "seller_map",
      "spiff",
      // Desplegable Marketing
      "vista_custom",
      "frecuencia_cpm",
      "banco_imagenes",
      "catalogo_disenos",
      "material_pop",
      "sorteo_caracas",
      "opiniones",
      // Cuentas por Cobrar (solo estas cuatro)
      "cxc_contado_credito",
      "cxc_incobrables",
      "cxc_tiempo_cobro",
      "cxc_sobregiro",
    ],
  },
  // Gerente de Marca: solo las marcas que el SuperAdmin le asigna, en
  // Valencia y Caracas (lib/gerente-marca/). Solo lee.
  [UserRole.GERENTE_MARCA]: {
    canViewAllSections: false,
    canManageUsers: false,
    canEditUsers: false,
    canDisableUsers: false,
    canViewAudit: false,
    sections: ["gm_dashboard", "gm_metas", "gm_inventario", "gm_antiguedad", "gm_ventas", "gm_clientes", "gm_banco_imagenes", "actividad"],
  },
  // Marketing y Electrodomésticos (lib/auth/marketingElectro.ts): lo mismo que
  // Inteligencia de Negocio menos Leads, más ventas e inventario por marca (todas
  // las marcas) y rotación de Compras. Solo lee.
  [UserRole.MARKETING_ELECTRO]: {
    canViewAllSections: false,
    canManageUsers: false,
    canEditUsers: false,
    canDisableUsers: false,
    canViewAudit: false,
    sections: [
      "dashboard",
      "actividad",
      "stoplight_reports",
      "inventory",
      "gm_inventario",
      "gm_ventas",
      "bi_dias_promedio",
      "bi_reportes",
      "catalogo",
      "agenteia",
      // Compras
      "mayor_rotacion",
      "menor_rotacion",
      "tendencia",
      // Desplegable Ventas
      "reporte_diario",
      "reporte_ventas",
      "cuota",
      "metas_marca",
      "stock_marca",
      "reportes_comerciales",
      "semaforo_clientes", // Semáforo de clientes, como BI (lib/semaforo-clientes)
      "cupo_credito", // Cupo de crédito: consumo del límite por cliente, vendedor y zona, con histórico (lib/cupo-credito)
      "precios_tienda", // Precios faltantes de la tienda web: lo publicado sin precio en la lista de la sede (lib/tienda-web/preciosFaltantes.ts)
      "seller_map",
      "spiff",
      // Desplegable Marketing
      "vista_custom",
      "frecuencia_cpm",
      "banco_imagenes",
      "catalogo_disenos",
      "material_pop",
      "sorteo_caracas",
      "opiniones",
      // Cuentas por Cobrar
      "cxc_contado_credito",
      "cxc_incobrables",
      "cxc_tiempo_cobro",
      "cxc_sobregiro",
    ],
  },
};

// Usuario autenticado
export interface AuthUser {
  uid: number; // ID que viene de Odoo
  id: number; // Si prefieres usar id, agrégalo aquí
  email: string;
  role: UserRole;
  odooId: number;
  avatar?: string;
  active: boolean;
  lastLogin?: string;
  name: string;
  cids?: number;
  activo?: number; // 1 = recibe leads, 0 = pausado
}

// Token JWT
/** Lo que lleva el token de sesión (lo firma POST /api/auth/login). */
export interface JWTPayload {
  /** id de users_config. */
  sub: string;
  /** Usuario de Odoo. */
  uid: number;
  email: string;
  /** Nombre del rol tal cual la tabla roles (se compara en minúsculas). */
  role: string;
  role_id: number;
  name: string;
  /** Sede (company_id de Odoo); null si el rol no tiene. */
  cids: number | null;
  iat?: number;
  exp?: number;
}

// Respuesta de login
export interface LoginResponse {
  token: string;
  user: AuthUser;
  expiresIn: number;
}

// Solicitud de login
export interface LoginRequest {
  email: string;
  password: string;
  rememberMe: boolean;
}

// Entrada de auditoría
export interface AuditLog {
  id: string;
  userId: string;
  userName: string;
  action: string;
  resource: string;
  oldValues?: Record<string, any>;
  newValues?: Record<string, any>;
  timestamp: string;
  ipAddress?: string;
  userAgent?: string;
  status: "success" | "failed";
}
