// "use client";

// import type { AuthUser } from "@/lib/types";
// import Cookies from "js-cookie";
// import { create } from "zustand";
// import { persist } from "zustand/middleware";

// interface AuthStore {
//   user: AuthUser | null;
//   token: string | null;
//   isLoading: boolean;
//   isAuthenticated: boolean;
//   setUser: (user: AuthUser | null) => void;
//   setToken: (token: string | null) => void;
//   setLoading: (loading: boolean) => void;
//   logout: () => void;
//   initializeFromToken: (token: string) => Promise<void>;
// }

// export const useAuthStore = create<AuthStore>()(
//   persist(
//     (set, get) => ({
//       user: null,
//       token: null,
//       isLoading: true,
//       isAuthenticated: false,

//       setUser: (user) => {
//         set({ user, isAuthenticated: !!user });
//       },

//       setToken: (token) => {
//         set({ token });
//         if (token) {
//           Cookies.set("token", token, {
//             secure: process.env.NODE_ENV === "production",
//             sameSite: "Lax",
//             expires: 7,
//             path: "/",
//           });
//         } else {
//           Cookies.remove("token");
//         }
//       },

//       setLoading: (loading) => {
//         set({ isLoading: loading });
//       },

//       logout: () => {
//         set({
//           user: null,
//           token: null,
//           isAuthenticated: false,
//         });
//         Cookies.remove("token");
//       },

//       // initializeFromToken: async (token: string) => {
//       //   try {
//       //     const response = await fetch("/api/auth/verify", {
//       //       headers: {
//       //         Authorization: `Bearer ${token}`,
//       //       },
//       //     });

//       //     if (response.ok) {
//       //       const data = await response.json();
//       //       set({
//       //         user: data.user,
//       //         token,
//       //         isAuthenticated: true,
//       //       });
//       //     } else {
//       //       // CORREGIDO: Limpieza consistente si el token no es válido
//       //       set({
//       //         user: null,
//       //         token: null,
//       //         isAuthenticated: false,
//       //       });
//       //       Cookies.remove("token"); // Antes decía 'authToken'
//       //     }
//       //   } catch (error) {
//       //     console.error("Error verifying token:", error);
//       //     set({
//       //       user: null,
//       //       token: null,
//       //       isAuthenticated: false,
//       //     });
//       //     Cookies.remove("token");
//       //   }
//       // },
//       // lib/stores/auth.store.ts
//       initializeFromToken: async () => {
//         set({ isLoading: true });
//         try {
//           const res = await fetch("/api/auth/verify", {
//             method: "GET",
//             headers: { "Content-Type": "application/json" },
//             credentials: "include", // <--- ESTO ES LO QUE TE FALTA. Sin esto, la cookie no viaja.
//           });

//           if (res.ok) {
//             const data = await res.json();
//             // Al hacer este 'set', Zustand disparará un renderizado en todos los componentes
//             // que usen useAuthStore (como tu Sidebar)
//             set({ user: data.user, isAuthenticated: true, isLoading: false });
//           } else {
//             set({ user: null, isAuthenticated: false, isLoading: false });
//           }
//         } catch (error) {
//           set({ user: null, isAuthenticated: false, isLoading: false });
//         }
//       },
//     }),
//     {
//       name: "auth-storage",
//     },
//   ),
// );
"use client";

import type { AuthUser } from "@/lib/types";
import { create } from "zustand";
import { persist } from "zustand/middleware";

const LIMITE_VERIFICACION_MS = 15_000;

interface AuthStore {
  user: AuthUser | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  /**
   * La verificación de la sesión no respondió (sin red, red muy lenta o el
   * servidor caído). No es lo mismo que "sin sesión": no se manda al login,
   * se muestra un aviso con «Reintentar».
   */
  errorConexion: boolean;
  setUser: (user: AuthUser | null) => void;
  setLoading: (loading: boolean) => void;
  logout: () => void;
  initializeFromToken: () => Promise<void>; // Ajustado: ya no necesita token por parámetro
}

export const useAuthStore = create<AuthStore>()(
  persist(
    (set, get) => ({
      user: null,
      isLoading: true, // Empezamos en true
      isAuthenticated: false,
      errorConexion: false,

      setUser: (user) => set({ user, isAuthenticated: !!user }),

      setLoading: (loading) => set({ isLoading: loading }),

      // El JWT nunca pasa por el cliente (ni el store, ni una cookie propia
      // no-httpOnly): vive solo en la cookie httpOnly que pone el servidor.
      // Por eso cerrar sesion tiene que ser una llamada al servidor — antes
      // esto solo limpiaba el estado de Zustand y no existia ningun
      // endpoint que borrara esa cookie, asi que "cerrar sesion" no
      // invalidaba nada del lado del servidor.
      logout: () => {
        set({ user: null, isAuthenticated: false });
        fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
      },

      initializeFromToken: async () => {
        set({ isLoading: true, errorConexion: false });
        // Sin límite, con datos móviles flojos la llamada podía quedarse
        // colgada y la pantalla se quedaba en la ruedita para siempre.
        const control = new AbortController();
        const limite = setTimeout(() => control.abort(), LIMITE_VERIFICACION_MS);
        try {
          const res = await fetch("/api/auth/verify", {
            method: "GET",
            headers: { "Content-Type": "application/json" },
            credentials: "include",
            signal: control.signal,
          });

          if (res.ok) {
            const data = await res.json();
            set({ user: data.user, isAuthenticated: true, isLoading: false });
          } else if (res.status >= 500) {
            // El servidor falló: la sesión puede seguir valiendo.
            set({ isLoading: false, errorConexion: true });
          } else {
            set({ user: null, isAuthenticated: false, isLoading: false });
          }
        } catch (error) {
          // Sin red o se pasó del límite: no es una sesión inválida, así que
          // no se saca a la persona al login (antes caía aquí y la mandaba).
          set({ isLoading: false, errorConexion: true });
        } finally {
          clearTimeout(limite);
        }
      },
    }),
    {
      name: "auth-storage",
      // El aviso de conexión es de esta visita, no se guarda.
      partialize: ({ errorConexion, ...resto }) => resto,
      // ESTA ES LA CLAVE PARA EL F5
      onRehydrateStorage: () => (state) => {
        // Cuando Zustand termina de leer del localStorage,
        // no marcamos isLoading como false aún, porque debemos
        // esperar a que initializeFromToken valide con el servidor.
        console.log("Zustand hidratado, iniciando validación con servidor...");
      },
    },
  ),
);
