import * as esbuild from "esbuild";
import { mkdir, copyFile } from "fs/promises";
import { existsSync, readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, resolve } from "path";

const watch = process.argv.includes("--watch");

const __dirname = dirname(fileURLToPath(import.meta.url));

function loadEnv(path) {
  if (!existsSync(path)) return {};
  const out = {};
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const m = trimmed.match(/^([A-Z0-9_]+)\s*=\s*(.*)$/);
    if (!m) continue;
    let value = m[2];
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    out[m[1]] = value;
  }
  return out;
}

const env = loadEnv(resolve(__dirname, ".env"));

const required = ["GEMINI_API_KEY", "GOOGLE_OAUTH_CLIENT_ID"];
const missing = required.filter((k) => !env[k]);
if (missing.length > 0) {
  console.warn(
    `[build] Warning: missing required env values: ${missing.join(", ")}. The extension will fail at runtime until these are filled in.`
  );
}

const define = {
  __GEMINI_API_KEY__: JSON.stringify(env.GEMINI_API_KEY ?? ""),
  __GOOGLE_OAUTH_CLIENT_ID__: JSON.stringify(env.GOOGLE_OAUTH_CLIENT_ID ?? ""),
  __AIRTABLE_API_KEY__: JSON.stringify(env.AIRTABLE_API_KEY ?? ""),
  __AIRTABLE_BASE_ID__: JSON.stringify(env.AIRTABLE_BASE_ID ?? ""),
  __AIRTABLE_TABLE_NAME__: JSON.stringify(
    env.AIRTABLE_TABLE_NAME ?? "Email Rejections"
  ),
};

await mkdir("dist", { recursive: true });

const sharedConfig = {
  bundle: true,
  format: "esm",
  target: "chrome120",
  logLevel: "info",
  define,
};

const entryPoints = [
  { in: "src/background.ts", out: "dist/background" },
  { in: "src/popup.ts", out: "dist/popup" },
];

if (watch) {
  const contexts = await Promise.all(
    entryPoints.map((ep) =>
      esbuild.context({
        ...sharedConfig,
        entryPoints: [ep.in],
        outfile: ep.out + ".js",
      })
    )
  );
  await Promise.all(contexts.map((ctx) => ctx.watch()));
  console.log("Watching for changes...");
} else {
  await Promise.all(
    entryPoints.map((ep) =>
      esbuild.build({
        ...sharedConfig,
        entryPoints: [ep.in],
        outfile: ep.out + ".js",
      })
    )
  );
  console.log("Build complete → dist/");
}
