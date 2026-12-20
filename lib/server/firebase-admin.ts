import "server-only";

import { getVercelOidcToken } from "@vercel/oidc";
import { cert, getApps, initializeApp, type AppOptions, type Credential } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { Firestore, getFirestore } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";
import { ExternalAccountClient, type BaseExternalAccountClient } from "google-auth-library";

let cachedOidcClient: BaseExternalAccountClient | undefined;
let cachedOidcFirestore: Firestore | undefined;

function vercelOidcClient(): BaseExternalAccountClient | undefined {
  const projectNumber = process.env.GCP_PROJECT_NUMBER?.trim();
  const serviceAccountEmail = process.env.GCP_SERVICE_ACCOUNT_EMAIL?.trim();
  const poolId = process.env.GCP_WORKLOAD_IDENTITY_POOL_ID?.trim();
  const providerId = process.env.GCP_WORKLOAD_IDENTITY_POOL_PROVIDER_ID?.trim();
  if (!projectNumber || !serviceAccountEmail || !poolId || !providerId) return undefined;
  if (cachedOidcClient) return cachedOidcClient;

  const providerPath = `projects/${projectNumber}/locations/global/workloadIdentityPools/${poolId}/providers/${providerId}`;
  const oidcAudience = process.env.GCP_AUDIENCE?.trim() || `https://iam.googleapis.com/${providerPath}`;
  const stsAudience = `//iam.googleapis.com/${providerPath}`;

  const client = ExternalAccountClient.fromJSON({
    type: "external_account",
    audience: stsAudience,
    subject_token_type: "urn:ietf:params:oauth:token-type:jwt",
    token_url: "https://sts.googleapis.com/v1/token",
    service_account_impersonation_url: `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${serviceAccountEmail}:generateAccessToken`,
    subject_token_supplier: {
      // Se invoca de forma diferida dentro de la solicitud para leer `x-vercel-oidc-token`.
      getSubjectToken: () => getVercelOidcToken({ audience: oidcAudience }),
    },
  });
  if (!client) throw new Error("No se pudo inicializar la credencial OIDC de GCP.");
  cachedOidcClient = client;
  return client;
}

function oauthClientCredential(client: BaseExternalAccountClient): Credential {
  return {
    async getAccessToken() {
      const response = await client.getAccessToken();
      if (!response.token) throw new Error("No se pudo obtener el token de acceso de GCP.");
      const expiry = client.credentials.expiry_date;
      const expiresIn = expiry ? Math.max(60, Math.floor((expiry - Date.now()) / 1000)) : 3500;
      return { access_token: response.token, expires_in: expiresIn };
    },
  };
}

function serviceAccountCredential(): Credential | undefined {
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

function isEmulatorMode(projectId: string) {
  if (process.env.NEXT_PUBLIC_USE_EMULATORS !== "true") return false;
  if (process.env.NODE_ENV === "production" || !projectId.startsWith("demo-")) {
    throw new Error("Los emuladores requieren un proyecto demo local.");
  }
  return true;
}

function adminApp() {
  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
  if (!projectId) throw new Error("Falta configurar Firebase en el servidor.");
  const existing = getApps().find((candidate) => candidate.name === "team-enrollment");
  if (existing) return existing;
  if (isEmulatorMode(projectId)) {
    process.env.FIREBASE_AUTH_EMULATOR_HOST = "127.0.0.1:9099";
    process.env.FIRESTORE_EMULATOR_HOST = "127.0.0.1:8085";
    return initializeApp({ projectId }, "team-enrollment");
  }
  // Prioridad: Vercel OIDC (WIF sin claves) → JSON de servicio → ADC (App Hosting / local).
  const oidcClient = vercelOidcClient();
  const credential = oidcClient ? oauthClientCredential(oidcClient) : serviceAccountCredential();
  const options: AppOptions = credential ? { projectId, credential } : { projectId };
  return initializeApp(options, "team-enrollment");
}

export function adminServices() {
  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
  if (!projectId) throw new Error("Falta configurar Firebase en el servidor.");
  const app = adminApp();
  const oidcClient = isEmulatorMode(projectId) ? undefined : vercelOidcClient();
  if (oidcClient) {
    // `firebase-admin/firestore` exige ServiceAccountCredential o ADC; pasamos `authClient` directo por REST.
    cachedOidcFirestore ??= new Firestore({ projectId, authClient: oidcClient, preferRest: true });
    return { auth: getAuth(app), db: cachedOidcFirestore };
  }
  return { auth: getAuth(app), db: getFirestore(app) };
}

export function adminStorageBucket(bucketName: string) {
  return getStorage(adminApp()).bucket(bucketName);
}
