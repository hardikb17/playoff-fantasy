// Never copy project environment files into this disposable server.
import { cpSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";

const root = mkdtempSync(join(tmpdir(), "playoff-browser-"));
for (const entry of ["src", "tsconfig.json", "next.config.ts", "package.json"]) {
  cpSync(entry, join(root, entry), { recursive: true });
}
symlinkSync(resolve("node_modules"), join(root, "node_modules"), "dir");
const child = spawn(process.execPath, [resolve("node_modules/next/dist/bin/next"),
  "dev", "--webpack", "-H", "127.0.0.1", "-p", "39821"], {
  cwd: root, stdio: "inherit",
  env: {
    PATH: process.env.PATH, HOME: process.env.HOME, NEXT_TELEMETRY_DISABLED: "1",
    NODE_OPTIONS: `--import="${new URL("./mock-fetch.mjs", import.meta.url).href}"`,
    NEXT_PUBLIC_SITE_URL: "http://127.0.0.1:39821",
    NEXT_PUBLIC_SUPABASE_URL: "https://yxpuuraezuhsnddlluvt.supabase.co",
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_synthetic",
    SUPABASE_SECRET_KEY: "sb_secret_synthetic", RESEND_API_KEY: "re_synthetic",
    INVITATION_FROM: "sender@example.invalid",
  },
});
process.on("SIGTERM", () => child.kill("SIGTERM"));
child.on("exit", code => {
  rmSync(root, { recursive: true, force: true });
  process.exitCode = code ?? 0;
});
