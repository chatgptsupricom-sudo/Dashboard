"use client";

import { useEffect, useState } from "react";
import { PlayCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/**
 * Botón «Video de inducción»: abre el video que explica cómo se dirige el
 * inventario físico (GET /api/inventario-fisico/video). Con `?video=1` en la
 * dirección se abre solo: es el enlace del correo a los responsables.
 */
export function VideoInduccion() {
  const [abierto, setAbierto] = useState(false);
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("video") === "1") setAbierto(true);
  }, []);
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setAbierto(true)} className="shrink-0">
        <PlayCircle className="mr-2 h-4 w-4 text-blue-600" /> Video de inducción
      </Button>
      <Dialog open={abierto} onOpenChange={setAbierto}>
        <DialogContent className="max-w-5xl p-4 sm:p-6">
          <DialogHeader>
            <DialogTitle>Inducción: cómo se hace el inventario físico</DialogTitle>
            <DialogDescription>
              De principio a fin: crear la jornada, registro con el QR, grupos, corte, conteo, monitor, resultado y cierre (8 min).
            </DialogDescription>
          </DialogHeader>
          {abierto && (
            <video
              src="/api/inventario-fisico/video"
              controls
              autoPlay
              playsInline
              preload="metadata"
              className="aspect-video w-full rounded-lg bg-black"
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
