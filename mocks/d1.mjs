/** Chama o wrangler sempre com --local: nada desta pasta alcança o banco de produção. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export function d1(args) {
  if (args.includes("--remote")) throw new Error("os mocks são só do banco local.");
  return execFileSync(
    process.execPath,
    ["node_modules/wrangler/bin/wrangler.js", "d1", ...args, "--local"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );
}

/** SQL grande vai por arquivo: o Windows limita o tamanho do comando. */
export function d1Sql(sql) {
  const pasta = mkdtempSync(join(tmpdir(), "knodori-mocks-"));
  try {
    writeFileSync(join(pasta, "dados.sql"), sql);
    return d1(["execute", "knodori-db", "--file", join(pasta, "dados.sql")]);
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
}

export function erroD1(e) {
  console.error("\nnão deu certo:\n" + (e.stderr || e.stdout || e.message));
  process.exitCode = 1;
}
