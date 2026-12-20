import "server-only";

import { cert, getApps, initializeApp, type AppOptions } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";

function serviceAccountCredential() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  const base64 = process.env.FIREBASE_SERVICE_ACCOUNT_JSON_BASE64?.trim();
  if (!raw && !base64) return undefined;
  const json = raw ?? Buffer.from(base64!, "base64").toString("utf8");
  let parsed: { project_id?: string; client_email?: string; private_key?: string };
  try {
    parsed = JSON.parse(json) as { project_id?: string; client_email?: string; private_key?: string };
  } catch {
    throw new Error("La credencial JSON de Firebase Admin no es válida.");
  }
  if (!parsed.client_email || !parsed.private_key) {
    throw new Error("Faltan campos obligatorios en la credencial de Firebase Admin.");
  }
  return cert({
    projectId: parsed.project_id ?? process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
    clientEmail: parsed.client_email,
    privateKey: parsed.private_key.replace(/\\n/g, "\n"),
  });
}

function adminApp() {
  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
  if (!projectId) throw new Error("Falta configurar Firebase en el servidor.");
  const existing = getApps().find((candidate) => candidate.name === "team-enrollment");
  if (existing) return existing;
  if (process.env.NEXT_PUBLIC_USE_EMULATORS === "true") {
    if (process.env.NODE_ENV === "production" || !projectId.startsWith("demo-")) {
      throw new Error("Los emuladores requieren un proyecto demo local.");
    }
    process.env.FIREBASE_AUTH_EMULATOR_HOST = "127.0.0.1:9099";
    process.env.FIRESTORE_EMULATOR_HOST = "127.0.0.1:8085";
    return initializeApp({ projectId }, "team-enrollment");
  }
  // En Vercel usa FIREBASE_SERVICE_ACCOUNT_JSON (o _BASE64); en App Hosting o local usa ADC.
  const credential = serviceAccountCredential();
  const options: AppOptions = credential ? { projectId, credential } : { projectId };
  return initializeApp(options, "team-enrollment");
}

export function adminServices() {
  const app = adminApp();
  return { auth: getAuth(app), db: getFirestore(app) };
}

export function adminStorageBucket(bucketName: string) {
  return getStorage(adminApp()).bucket(bucketName);
}
