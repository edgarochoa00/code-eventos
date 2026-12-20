"use client";

import { useParams } from "next/navigation";
import { useSyncExternalStore } from "react";

const PLACEHOLDER_SEGMENT = "__shell__";
const noop = () => () => {};
const getPathname = () => window.location.pathname;
const getServerPathname = () => "";

function decodeSegment(value: string | undefined) {
  if (!value) return "";
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * En export estático (Firebase Hosting), `/eventos/<id>` sirve `/eventos/__shell__.html`.
 * Si `useParams()` devuelve el marcador "__shell__", obtenemos el ID real de `window.location.pathname`.
 */
export function useEventRouteId() {
  const params = useParams<{ id?: string }>();
  const pathname = useSyncExternalStore(noop, getPathname, getServerPathname);
  if (params.id && params.id !== PLACEHOLDER_SEGMENT) return params.id;
  const match = pathname.match(/^\/eventos\/([^/?#]+)/);
  const resolved = decodeSegment(match?.[1]);
  return resolved && resolved !== PLACEHOLDER_SEGMENT && resolved !== "nuevo" ? resolved : "";
}

export function useProjectRouteIds() {
  const params = useParams<{ id?: string; pid?: string }>();
  const pathname = useSyncExternalStore(noop, getPathname, getServerPathname);
  if (params.id && params.id !== PLACEHOLDER_SEGMENT && params.pid && params.pid !== PLACEHOLDER_SEGMENT) {
    return { id: params.id, pid: params.pid };
  }
  const match = pathname.match(/^\/eventos\/([^/?#]+)\/proyectos\/([^/?#]+)/);
  const id = decodeSegment(match?.[1]);
  const pid = decodeSegment(match?.[2]);
  if (!id || !pid || id === PLACEHOLDER_SEGMENT || pid === PLACEHOLDER_SEGMENT) return { id: "", pid: "" };
  return { id, pid };
}
