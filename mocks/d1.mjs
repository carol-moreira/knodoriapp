/** Chama o wrangler sempre com --local: nada desta pasta alcança o banco de produção. */
import { execFileSync } from "node:child_process";

export function d1(args) {
  if (args.includes("--remote")) throw new Error("os mocks são só do banco local.");
  return execFileSync(
    process.execPath,
    ["node_modules/wrangler/bin/wrangler.js", "d1", ...args, "--local"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );
}

export function erroD1(e) {
  console.error("\nnão deu certo:\n" + (e.stderr || e.stdout || e.message));
  process.exitCode = 1;
}
