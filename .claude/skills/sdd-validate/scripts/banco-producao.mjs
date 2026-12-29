/**
 * Compara a produção com o repositório. SÓ LEITURA: roda SELECT, PRAGMA de conferência e
 * listagens do wrangler; nunca aplica migração, publica ou altera nada. Mostra apenas contagens
 * e nomes, sem dados pessoais nem valores de chaves.
 *
 *   node .claude/skills/sdd-validate/scripts/banco-producao.mjs
 *
 * Precisa do login do wrangler (npx wrangler login). Sai com código 1 se houver bloqueio e 2 se
 * alguma consulta não pôde ser feita.
 */
import { execFile } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";

const BANCO = "knodori-db";
const env = { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" };
const wrangler = async (...args) =>
  (
    await promisify(execFile)(
      process.execPath,
      ["node_modules/wrangler/bin/wrangler.js", ...args],
      {
        env,
        maxBuffer: 1 << 26,
        timeout: 60_000,
      },
    )
  ).stdout;

function consulta(sql) {
  if (!/^\s*(SELECT|PRAGMA foreign_key_check)\b/i.test(sql) || sql.includes(";")) {
    throw new Error("este script só faz leituras.");
  }
  return wrangler("d1", "execute", BANCO, "--remote", "--json", "--command", sql).then(
    (s) => JSON.parse(s.slice(s.indexOf("[")))[0].results,
  );
}

const linhas = { BLOQUEIO: [], ATENCAO: [], OK: [], NAO_VERIFICADO: [] };
const anotar = (nivel, texto) => linhas[nivel].push(texto);

const tarefas = {
  migracoes: consulta("SELECT name FROM d1_migrations ORDER BY id"),
  esquema: consulta(
    "SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> 'd1_migrations'",
  ),
  colunas: consulta(
    "SELECT m.name AS tabela, p.name AS coluna FROM sqlite_master m JOIN pragma_table_info(m.name) p WHERE m.type = 'table' AND m.name NOT LIKE 'sqlite_%' AND m.name NOT LIKE '_cf_%' AND m.name <> 'd1_migrations'",
  ),
  orfaos: consulta("PRAGMA foreign_key_check"),
  contas: consulta(
    "SELECT COUNT(*) AS total, COALESCE(SUM(role = 'ADMIN' AND status = 'ATIVO'), 0) AS admins, COALESCE(SUM(email LIKE '%@exemplo.com' OR id = 'usr_gom_01'), 0) AS mocks FROM users",
  ),
  buckets: wrangler("r2", "bucket", "list"),
  chaves: wrangler("secret", "list").then((s) =>
    JSON.parse(s.slice(s.indexOf("["))).map((k) => k.name),
  ),
  deploys: wrangler("deployments", "list"),
};
const nomes = Object.keys(tarefas);
const respostas = await Promise.allSettled(Object.values(tarefas));
const r = {};
respostas.forEach((x, i) => {
  if (x.status === "fulfilled") r[nomes[i]] = x.value;
  else {
    const motivo = String(x.reason.stderr || x.reason.message)
      .trim()
      .split("\n")
      .slice(0, 3);
    anotar("NAO_VERIFICADO", `${nomes[i]}: ${motivo.join(" ")}`);
  }
});

const arquivos = readdirSync("migrations")
  .filter((f) => f.endsWith(".sql"))
  .sort();

if (r.migracoes) {
  const aplicadas = r.migracoes.map((m) => m.name);
  const faltam = arquivos.filter((f) => !aplicadas.includes(f));
  const extras = aplicadas.filter((f) => !arquivos.includes(f));
  if (faltam.length)
    anotar("BLOQUEIO", `migrações não aplicadas em produção: ${faltam.join(", ")}`);
  else anotar("OK", `as ${arquivos.length} migrações estão aplicadas`);
  if (extras.length) anotar("BLOQUEIO", `migrações só em produção: ${extras.join(", ")}`);

  if (r.esquema && r.colunas) {
    // Monta em memória o banco que produção deveria ter e compara objeto por objeto
    const db = new DatabaseSync(":memory:");
    for (const f of arquivos.filter((a) => aplicadas.includes(a))) {
      db.exec(readFileSync(`migrations/${f}`, "utf8"));
    }
    const limpo = (s) => s.replace(/\s+/g, " ").trim();
    const mapa = (rows) => new Map(rows.map((o) => [`${o.type} ${o.name}`, limpo(o.sql)]));
    const esperado = mapa(
      db
        .prepare(
          "SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'",
        )
        .all(),
    );
    const real = mapa(r.esquema);
    const difs = [
      ...[...esperado.keys()].filter((k) => !real.has(k)).map((k) => `falta ${k}`),
      ...[...real.keys()].filter((k) => !esperado.has(k)).map((k) => `sobra ${k}`),
      ...[...esperado]
        .filter(([k, v]) => real.has(k) && real.get(k) !== v)
        .flatMap(([k]) => {
          const [tipo, tabela] = k.split(" ");
          if (tipo !== "table") return [`${k} diferente`];
          const la = r.colunas.filter((c) => c.tabela === tabela).map((c) => c.coluna);
          const aqui = db
            .prepare("SELECT name FROM pragma_table_info(?)")
            .all(tabela)
            .map((c) => c.name);
          const sobram = la.filter((c) => !aqui.includes(c));
          // Coluna a mais não quebra o app, mas uma migração futura com o mesmo nome falharia
          if (sobram.length) {
            anotar("ATENCAO", `coluna sem migração em ${tabela}: ${sobram.join(", ")}`);
          }
          const faltando = aqui.filter((c) => !la.includes(c));
          if (faltando.length) return [`falta coluna em ${tabela}: ${faltando.join(", ")}`];
          return sobram.length ? [] : [`${k} diferente`];
        }),
    ];
    if (difs.length) anotar("BLOQUEIO", `estrutura diferente das migrações: ${difs.join("; ")}`);
    else anotar("OK", `nada falta em relação às migrações aplicadas (${real.size} objetos)`);
  }
}
if (r.orfaos) {
  if (r.orfaos.length) anotar("BLOQUEIO", `${r.orfaos.length} registro(s) órfão(s) no banco`);
  else anotar("OK", "chaves estrangeiras íntegras");
}
if (r.contas) {
  const { total, admins, mocks } = r.contas[0];
  if (!admins) {
    anotar(
      "BLOQUEIO",
      `nenhuma admin ativa (${total} conta(s) no banco): ninguém consegue aprovar comunidades. Ver o guia, seção 6.3`,
    );
  } else anotar("OK", `${admins} admin(s) ativa(s), ${total} conta(s)`);
  if (mocks) anotar("BLOQUEIO", `${mocks} conta(s) de exemplo em produção, com senha pública`);
  else anotar("OK", "sem contas de exemplo");
}
if (r.buckets) {
  const bucket = /"bucket_name":\s*"([^"]+)"/.exec(readFileSync("wrangler.jsonc", "utf8"))?.[1];
  const existe = new RegExp(`^name:\\s+${bucket}\\s*$`, "m").test(r.buckets);
  anotar(existe ? "OK" : "BLOQUEIO", `bucket ${bucket} ${existe ? "existe" : "não existe"}`);
}
if (r.chaves) {
  const GRUPOS = [
    ["login com Google", ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"]],
    ["e-mail de recuperação de senha", ["RESEND_API_KEY", "EMAIL_REMETENTE"]],
    ["notificações push", ["VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT"]],
    ["WhatsApp automático (opcional)", ["WHATSAPP_TOKEN", "WHATSAPP_PHONE_ID"]],
  ];
  for (const [uso, precisa] of GRUPOS) {
    const faltam = precisa.filter((k) => !r.chaves.includes(k));
    if (faltam.length) anotar("ATENCAO", `${uso}: falta ${faltam.join(", ")}`);
    else anotar("OK", `${uso}: chaves cadastradas`);
  }
  if (r.chaves.includes("APP_URL")) anotar("ATENCAO", "APP_URL é só do dev e está em produção");
}
if (r.deploys) {
  const datas = [...r.deploys.matchAll(/^Created:\s+(\S+)/gm)].map((m) => m[1]).sort();
  if (datas.length)
    anotar("OK", `última publicação: ${datas.at(-1)} (compare com o último commit)`);
  else anotar("ATENCAO", "o Worker ainda não foi publicado");
}

for (const [nivel, itens] of Object.entries(linhas)) {
  if (itens.length) console.log(`${nivel}\n${itens.map((i) => `  - ${i}`).join("\n")}\n`);
}
process.exitCode = linhas.BLOQUEIO.length ? 1 : linhas.NAO_VERIFICADO.length ? 2 : 0;
