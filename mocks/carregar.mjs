/**
 * Carrega os mocks no banco LOCAL: contas, comunidades e dados de exemplo.
 *
 *   npm run mocks          carrega
 *   npm run mocks:limpar   volta para um banco local vazio
 *
 * Esta pasta inteira é só para testes. Para se livrar dela: rode o "limpar", apague a pasta
 * mocks/ e as duas linhas "mocks" do package.json. O app não usa nada daqui.
 */
import { readFileSync } from "node:fs";
import { d1, d1Sql, erroD1 } from "./d1.mjs";
import { criarRodadas } from "./rodadas.mjs";

try {
  console.log("aplicando as migrações no banco local…");
  d1(["migrations", "apply", "knodori-db"]);
  const saida = d1([
    "execute",
    "knodori-db",
    "--json",
    "--command",
    "SELECT COUNT(*) AS n FROM users WHERE id = 'usr_gom_01'",
  ]);
  const carregado = /"n":\s*1/.test(saida);
  // O 01 só pode rodar uma vez; os outros completam o que faltar
  for (const f of ["01-base", "02-contas", "03-exemplos"].slice(carregado ? 1 : 0)) {
    console.log(`carregando ${f}…`);
    d1(["execute", "knodori-db", "--file", `mocks/${f}.sql`]);
  }
  // As contas de exemplo já aceitaram a versão atual dos termos
  const legal = readFileSync("src/app/lib/legal.ts", "utf8");
  const versao = (doc) => new RegExp(`${doc}: "([\\d-]+)"`).exec(legal)[1];
  d1([
    "execute",
    "knodori-db",
    "--command",
    ["TERMOS", "GOM"]
      .map(
        (doc) =>
          `INSERT OR IGNORE INTO aceites (user_id, documento, versao, maior_idade) SELECT id, '${doc}', '${versao(doc)}', 1 FROM users WHERE onboarding_ok = 1${doc === "GOM" ? " AND role = 'GOM'" : ""}`,
      )
      .concat(
        "UPDATE users SET nascimento = '2000-05-10' WHERE onboarding_ok = 1 AND nascimento IS NULL",
      )
      .join("; "),
  ]);
  console.log("criando as rodadas de claims…");
  d1Sql(criarRodadas());
  console.log("\npronto. rode: npm run dev\n");
  console.log("admin   admin@knodori.app");
  console.log("GOM     gom@knodori.app      (comunidade Knodori)");
  console.log("GOM     sakura@exemplo.com   (comunidade Sakura CEGs)");
  console.log("joiner  bia@exemplo.com, ana@exemplo.com, marina@exemplo.com, lara@exemplo.com");
  console.log("a senha de todas é knodori123");
  console.log("\nclaims  uma rodada abre em 5 minutos. para recomeçar: npm run mocks:claims");
} catch (e) {
  erroD1(e);
}
