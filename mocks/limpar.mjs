/**
 * Volta para um banco LOCAL vazio, só com as tabelas. O banco e os arquivos de antes não são
 * apagados: vão para .wrangler/state-antigo-<data>, que você pode excluir quando quiser.
 */
import { existsSync, renameSync } from "node:fs";
import { d1, erroD1 } from "./d1.mjs";

const atual = ".wrangler/state";
try {
  if (existsSync(atual)) {
    const antigo = `${atual}-antigo-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}`;
    try {
      renameSync(atual, antigo);
    } catch {
      throw new Error("o banco está em uso. pare o `npm run dev` e tente de novo.");
    }
    console.log(`o banco de antes foi guardado em ${antigo}`);
  }
  d1(["migrations", "apply", "knodori-db"]);
  console.log("pronto: o banco local está vazio.");
} catch (e) {
  erroD1(e);
}
