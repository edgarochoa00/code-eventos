import { NextResponse, type NextRequest } from "next/server";

const STATIC_ALLOWED_ORIGINS = new Set([
  "https://feria2026.web.app",
  "https://feria2027.web.app",
  "https://code-eventos.vercel.app",
]);

const PREVIEW_CHANNEL_PATTERN = /^https:\/\/feria2026--[a-z0-9-]+\.web\.app$/;
const DEV_ORIGINS = new Set([
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "http://localhost:3100",
  "http://127.0.0.1:3100",
]);

function allowedOrigin(origin: string | null) {
  if (!origin) return null;
  if (STATIC_ALLOWED_ORIGINS.has(origin) || PREVIEW_CHANNEL_PATTERN.test(origin)) return origin;
  const extra = process.env.ALLOWED_ORIGINS?.split(",").map((item) => item.trim().replace(/\/+$/, "")).filter(Boolean) ?? [];
  if (extra.includes(origin)) return origin;
  if (process.env.NODE_ENV !== "production" && DEV_ORIGINS.has(origin)) return origin;
  return null;
}

function applyCorsHeaders(headers: Headers, origin: string) {
  headers.set("Access-Control-Allow-Origin", origin);
  headers.set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
  headers.set("Access-Control-Max-Age", "86400");
  const vary = headers.get("Vary");
  headers.set("Vary", vary ? (vary.toLowerCase().includes("origin") ? vary : `${vary}, Origin`) : "Origin");
}

export function proxy(request: NextRequest) {
  const origin = allowedOrigin(request.headers.get("origin"));

  if (request.method === "OPTIONS") {
    const response = new NextResponse(null, { status: origin ? 204 : 403 });
    if (origin) applyCorsHeaders(response.headers, origin);
    return response;
  }

  const response = NextResponse.next();
  if (origin) applyCorsHeaders(response.headers, origin);
  return response;
}

export const config = {
  matcher: "/api/:path*",
};
