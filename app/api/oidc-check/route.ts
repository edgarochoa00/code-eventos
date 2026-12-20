import { createHash, timingSafeEqual } from "node:crypto";
import { adminServices } from "@/lib/server/firebase-admin";

const EXPECTED_HASH = Buffer.from("4702f7017a9a4046dd79557e085a8733e305485391cf5f579285966076e0090e", "hex");

export async function POST(request: Request) {
  const token = request.headers.get("x-check-token") ?? "";
  const actual = createHash("sha256").update(token).digest();
  if (actual.length !== EXPECTED_HASH.length || !timingSafeEqual(actual, EXPECTED_HASH)) {
    return Response.json({ error: "No autorizado" }, { status: 401 });
  }
  const result: Record<string, unknown> = {};
  const { auth, db } = adminServices();
  try {
    await auth.listUsers(1);
    result.auth = "ok";
  } catch (error) {
    result.auth = "error";
    result.authError = error instanceof Error ? error.message.slice(0, 400) : String(error);
  }
  try {
    await db.collection("events").limit(1).select().get();
    result.firestore = "ok";
  } catch (error) {
    result.firestore = "error";
    result.firestoreError = error instanceof Error ? error.message.slice(0, 400) : String(error);
  }
  const ok = result.auth === "ok" && result.firestore === "ok";
  return Response.json({ ok, ...result }, { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
