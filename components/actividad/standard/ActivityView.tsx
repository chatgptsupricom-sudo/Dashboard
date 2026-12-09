"use client";

import KanbanBoard from "@/components/actividad/kanban/KanbanBoard";
import AssignActivityModal from "@/components/actividad/standard/AssignActivityModal";
import EditActivityModal from "@/components/actividad/standard/EditActivityModal";
import NewActivityModal from "@/components/actividad/standard/NewActivityModal";
import ContextSelector from "@/components/actividad/superadmin/ContextSelector";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuthStore } from "@/lib/stores/auth.store";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { io } from "socket.io-client";
import useSWR from "swr";

const PRIVILEGED_ROLES = [
  "superadmin",
  "gerente de operaciones",
  "gerencia de ventas",
  // Ve las actividades de cualquiera; asignar o editar le da 403 (solo lectura).
  "inteligencia de negocio",
];

const fetcher = (url: string) => fetch(url).then((res) => res.json());

export default function ActivityView() {
  const user = useAuthStore((state) => state.user);
  const isLoading = useAuthStore((state) => state.isLoading);
  const searchParams = useSearchParams();
  const router = useRouter();

  // Estado para el control del Toggle (Mis Actividades / Asignadas por Mí)
  const [activeTab, setActiveTab] = useState<"mis-actividades" | "asignadas">(
    "mis-actividades",
  );

  const isPrivileged = useMemo(() => {
    if (!user?.role) return false;
    const normalizedRole = user.role.toLowerCase().trim();
    return PRIVILEGED_ROLES.includes(normalizedRole);
  }, [user]);

  const userId = searchParams.get("userId");

  // Redirección inicial si no hay un userId establecido en la URL
  useEffect(() => {
    if (!isLoading && user?.id && !userId) {
      router.replace(`/es/gestion/actividades?userId=${user.id}`);
    }
  }, [user, userId, router, isLoading]);

  // Cargamos usuarios completos para roles privilegiados (Asignaciones)
  const { data: allUsers } = useSWR(
    isPrivileged ? "/api/superadmin/users-full" : null,
    fetcher,
  );

  // Determinamos la URL dinámica de SWR dependiendo del Tab Activo
  const swrKey = useMemo(() => {
    if (!userId || !user) return null;

    if (activeTab === "mis-actividades") {
      return `/api/activities?userId=${userId}`;
    } else {
      // Endpoint GET que filtra por creador/asignador sin discriminar estados
      return `/api/activities/assign?assignedBy=${encodeURIComponent(user.name)}`;
    }
  }, [userId, activeTab, user]);

  // Cargamos las actividades de forma reactiva según la clave dinámica de arriba
  const { data: activities, mutate } = useSWR(swrKey, fetcher, {
    dedupingInterval: 0,
    revalidateOnFocus: true,
    revalidateIfStale: true,
  });

  // Lógica de Socket.io para actualizaciones en tiempo real globales
  useEffect(() => {
    // El socket vive en el mismo servidor que sirve la app (server.js), asi
    // que siempre es este mismo origen. Antes salia de NEXT_PUBLIC_SOCKET_URL,
    // que se hornea en build y en produccion apuntaba al dominio de test.
    const socket = io(window.location.origin);

    socket.on("activity-updated", (data) => {
      console.log(
        "Cambio detectado por Socket, actualizando clave activa SWR:",
        swrKey,
      );
      if (swrKey) {
        mutate(undefined, { revalidate: true });
      }
    });

    return () => {
      socket.disconnect();
    };
  }, [mutate, swrKey]);

  // Estados de control para modales
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isAssignModalOpen, setIsAssignModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [editingActivity, setEditingActivity] = useState<any>(null);

  if (isLoading || !user)
    return (
      <div className="p-6 text-center text-slate-500">
        Cargando actividades...
      </div>
    );

  const handleFilterChange = (newFilters: any) => {
    router.push(`/es/gestion/actividades?userId=${newFilters.userId}`);
  };

  const getAuthHeaders = () => {
    const token = document.cookie
      .split("; ")
      .find((row) => row.startsWith("token="))
      ?.split("=")[1];
    return {
      "Content-Type": "application/json",
      Authorization: token ? `Bearer ${token}` : "",
    };
  };

  return (
    <div className="space-y-6 p-6">
      {/* Encabezado Principal Completo con Toggle Integrado en la Derecha */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-100 pb-6">
        <div className="space-y-1 max-w-3xl">
          <h1 className="text-3xl font-bold tracking-tight text-slate-900">
            Panel de actividades
          </h1>
          <p className="text-slate-500 leading-relaxed text-sm">
            Bienvenido,{" "}
            <span className="font-semibold text-slate-700">{user?.name}</span> a
            tu panel de actividades, aquí podrás ver tu planificación y
            gestionar tus actividades.
          </p>
        </div>

        {/* CONTENEDOR DEL TOGGLE (Ubicado en el Header - Lado Derecho) */}
        <div className="bg-slate-100/80 p-1 rounded-xl border border-slate-200/40 w-full md:w-[360px] self-start md:self-center">
          <Tabs
            value={activeTab}
            onValueChange={(value) => setActiveTab(value as any)}
            className="w-full"
          >
            <TabsList className="grid w-full grid-cols-2 bg-transparent gap-1 p-0 h-9">
              <TabsTrigger
                value="mis-actividades"
                className="rounded-lg text-xs font-medium data-[state=active]:bg-white data-[state=active]:text-slate-950 data-[state=active]:shadow-sm transition-all"
              >
                Mis Actividades
              </TabsTrigger>
              <TabsTrigger
                value="asignadas"
                className="rounded-lg text-xs font-medium data-[state=active]:bg-white data-[state=active]:text-slate-950 data-[state=active]:shadow-sm transition-all"
              >
                Asignadas por Mí
              </TabsTrigger>
            </TabsList>
          </Tabs>
        </div>
      </div>

      {/* Barra Secundaria de Filtros y Acciones de Creación */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          {/* Selector de Contexto para Administradores / Gerentes (Solo visible en Mis Actividades) */}
          {isPrivileged && activeTab === "mis-actividades" && (
            <ContextSelector
              selectedUserId={userId || ""}
              onFilterChange={handleFilterChange}
            />
          )}
        </div>

        {/* Botones de acción */}
        <div className="flex gap-2 self-end sm:self-auto">
          <Button
            onClick={() => setIsAddModalOpen(true)}
            className="bg-slate-900 text-white hover:bg-slate-800 shadow-sm"
          >
            + Nueva Actividad
          </Button>

          {isPrivileged && (
            <Button
              onClick={() => setIsAssignModalOpen(true)}
              className="bg-blue-600 text-white hover:bg-blue-500 shadow-sm"
            >
              Asignar
            </Button>
          )}
        </div>
      </div>

      {/* Renderizado de Tablero Kanban */}
      <KanbanBoard
        activities={Array.isArray(activities) ? activities : []}
        userRole={user.role}
        onStatusChange={async (id: string, status: string) => {
          if (!swrKey) return;

          const currentActivities = activities || [];

          // 1. Forzamos la mutación optimista apuntando explícitamente al swrKey actual
          // (el mutate de useSWR recibe los datos, no la llave: con la llave
          // el caché quedaba con el texto de la URL y el tablero se vaciaba)
          mutate(
            currentActivities.map((a: any) =>
              a.id === id ? { ...a, status } : a,
            ),
            false, // false evita revalidación inmediata antes del fetch
          );

          // 2. Petición al servidor (PATCH)
          await fetch("/api/activities", {
            method: "PATCH",
            headers: getAuthHeaders(),
            body: JSON.stringify({ id, status }),
          });

          // 3. Forzamos la actualización de la clave activa correcta
          mutate();
        }}
        onEdit={(act: any) => {
          setEditingActivity(act);
          setIsEditModalOpen(true);
        }}
        onUpdateObservation={async (id: string, observacion: string) => {
          if (!swrKey) return;

          await fetch("/api/activities", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id, observacion }),
          });

          // Revalidamos pasando la clave explícita para evitar pérdidas de renderizado
          mutate();
        }}
      />

      {/* Modal: Agregar Nueva Actividad Personal */}
      <NewActivityModal
        isOpen={isAddModalOpen}
        onClose={() => setIsAddModalOpen(false)}
        onSave={async (data: any) => {
          await fetch("/api/activities/newactivity", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ...data, user_email: user.email }),
          });
          if (swrKey) mutate();
          setIsAddModalOpen(false);
        }}
      />

      {/* Modal: Delegar/Asignar Nueva Actividad a otros Roles */}
      {isPrivileged && (
        <AssignActivityModal
          isOpen={isAssignModalOpen}
          onClose={() => setIsAssignModalOpen(false)}
          users={allUsers}
          onSave={async (data: any) => {
            await fetch("/api/activities/assign", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ ...data, assigned_by: user.name }),
            });
            if (swrKey) mutate();
            setIsAssignModalOpen(false);
          }}
        />
      )}

      {/* Modal: Edición de campos generales de una Actividad */}
      {isEditModalOpen && (
        <EditActivityModal
          isOpen={isEditModalOpen}
          activity={editingActivity}
          onClose={() => setIsEditModalOpen(false)}
          onSave={async (data: any) => {
            await fetch("/api/activities", {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ id: editingActivity.id, ...data }),
            });
            if (swrKey) mutate();
            setIsEditModalOpen(false);
          }}
        />
      )}
    </div>
  );
}
