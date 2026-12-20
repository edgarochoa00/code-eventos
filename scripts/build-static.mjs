import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const apiOrigin = (process.env.NEXT_PUBLIC_API_ORIGIN ?? "https://code-eventos.vercel.app").trim().replace(/\/+$/, "");

if (!/^https:\/\/[^/\s]+$/.test(apiOrigin)) {
  console.error(`NEXT_PUBLIC_API_ORIGIN inválido: "${apiOrigin}". Usa un origen https:// sin barra final.`);
  process.exit(1);
}

// Next.js `output: "export"` rechaza Route Handlers dinámicos y `proxy.ts`.
// Se mueven temporalmente fuera del proyecto durante la compilación estática y se restauran siempre.
const stagingDir = fs.mkdtempSync(path.join(path.dirname(root), ".code-eventos-static-"));
const moved = [];

function moveAside(relativePath) {
  const src = path.join(root, relativePath);
  if (!fs.existsSync(src)) return;
  const dest = path.join(stagingDir, relativePath);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.renameSync(src, dest);
  moved.push({ src, dest });
}

function restore() {
  for (const { src, dest } of moved.reverse()) {
    if (fs.existsSync(dest) && !fs.existsSync(src)) {
      fs.renameSync(dest, src);
    }
  }
  moved.length = 0;
  fs.rmSync(stagingDir, { recursive: true, force: true });
}

process.on("SIGINT", () => { restore(); process.exit(130); });
process.on("SIGTERM", () => { restore(); process.exit(143); });

let exitCode = 1;
try {
  moveAside("app/api");
  moveAside("proxy.ts");
  moveAside("tests");
  fs.rmSync(path.join(root, ".next", "types"), { recursive: true, force: true });
  fs.rmSync(path.join(root, "out"), { recursive: true, force: true });

  console.log(`Compilando frontend estático con NEXT_PUBLIC_API_ORIGIN=${apiOrigin}`);
  const result = spawnSync(
    process.platform === "win32" ? "npx.cmd" : "npx",
    ["next", "build"],
    {
      cwd: root,
      stdio: "inherit",
      env: {
        ...process.env,
        BUILD_TARGET: "static",
        NEXT_PUBLIC_API_ORIGIN: apiOrigin,
      },
    },
  );
  exitCode = result.status ?? 1;
} finally {
  restore();
}

process.exit(exitCode);
