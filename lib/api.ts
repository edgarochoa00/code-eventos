const API_ORIGIN = (process.env.NEXT_PUBLIC_API_ORIGIN ?? "").trim().replace(/\/+$/, "");

/**
 * Construye la URL hacia la API del servidor.
 * En Vercel o desarrollo local (mismo origen) queda relativa (`/api/...`).
 * En export estático para Firebase Hosting apunta a `NEXT_PUBLIC_API_ORIGIN`.
 */
export function apiUrl(path: string) {
  if (!path.startsWith("/")) throw new Error(`Ruta API inválida: ${path}`);
  return `${API_ORIGIN}${path}`;
}
