/**
 * Testa o banco de ponta a ponta pela API, em um banco TEMPORÁRIO:
 *   migrações do zero → mocks → Worker de verdade → fluxos completos → integridade.
 *
 *   node .claude/skills/sdd-validate/scripts/banco-local.mjs
 *
 * Não toca no banco local do projeto (.wrangler/state) nem no de produção, e não lê o .dev.vars:
 * nenhum e-mail, WhatsApp ou push sai daqui. Sai com código 1 se algo falhar.
 */
import { execFile, spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";

const WRANGLER = "node_modules/wrangler/bin/wrangler.js";
const SENHA = "teste1234";
const inicio = Date.now();
const tmp = mkdtempSync(join(tmpdir(), "knodori-validate-"));
const estado = join(tmp, "state");
const env = { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" };

const resultados = [];
const registrar = (nome, erro) => resultados.push({ nome, erro });
/** Roda uma verificação. Se falhar, interrompe só o fluxo em que ela está. */
async function passo(nome, fn) {
  try {
    const r = await fn();
    registrar(nome);
    return r;
  } catch (e) {
    registrar(nome, e.message);
    throw Object.assign(new Error(`parou em: ${nome}`), { registrado: true });
  }
}
async function fluxo(nome, fn) {
  try {
    await fn();
    return true;
  } catch (e) {
    if (!e.registrado) registrar(nome, e.message);
    return false;
  }
}
const exigir = (condicao, mensagem) => {
  if (!condicao) throw new Error(mensagem);
};
const igual = (a, b, o) => exigir(a === b, `${o}: esperado ${b}, veio ${a}`);

// ── Cliente HTTP ────────────────────────────────────────────────────────────

let base = "";
const chamadas = new Set();

class Conta {
  /** Cookies do "aparelho": sessão em uso e outras contas conectadas. */
  pote = new Map();
  get cookie() {
    return [...this.pote].map(([k, v]) => `${k}=${v}`).join("; ");
  }
  constructor(email) {
    this.email = email;
  }
  /** Faz a chamada e exige o status. `corpo` pode ser objeto (JSON) ou FormData. */
  async api(metodo, caminho, corpo, esperado = [200, 201], extra = {}) {
    const form = corpo instanceof FormData;
    const r = await fetch(base + caminho, {
      method: metodo,
      headers: {
        ...(this.cookie ? { cookie: this.cookie } : {}),
        ...(corpo && !form ? { "content-type": "application/json" } : {}),
        ...extra,
      },
      body: corpo && !form ? JSON.stringify(corpo) : corpo,
    });
    for (const c of r.headers.getSetCookie()) {
      const [, nome, valor] = /^([^=]+)=([^;]*)/.exec(c);
      if (valor) this.pote.set(nome, valor);
      else this.pote.delete(nome);
    }
    if (r.ok) chamadas.add(`${metodo} ${caminho.split("?")[0]}`);
    const tipo = r.headers.get("content-type") ?? "";
    const dados = tipo.includes("json") ? await r.json() : await r.arrayBuffer();
    if (![esperado].flat().includes(r.status)) {
      throw new Error(`${metodo} ${caminho} → ${r.status} ${dados?.message ?? ""}`.trim());
    }
    return dados;
  }
  get = (c, e) => this.api("GET", c, undefined, e);
  post = (c, d = {}, e) => this.api("POST", c, d, e);
}

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
/** Foto 8 × 4 com GPS, aparelho e orientação no EXIF. */
const JPEG_COM_GPS = Buffer.from(
  "/9j/4AAQSkZJRgABAQAAAQABAAD/4QCuRXhpZgAATU0AKgAAAAgAAwEPAAIAAAANAAAAMgESAAMAAAABAAYAAIglAAQAAAABAAAAQAAAAABTRUdSRURPUEhPTkUAAAAEAAEAAgAAAAJTAAAAAAIABQAAAAMAAAB2AAMAAgAAAAJXAAAAAAQABQAAAAMAAACOAAAAAAAAABcAAAABAAAAIQAAAAEAAAABAAAAAQAAAC4AAAABAAAAJgAAAAEAAAACAAAAAf/bAEMAGxIUFxQRGxcWFx4cGyAoQisoJSUoUTo9MEJgVWVkX1VdW2p4mYFqcZBzW12FtYaQnqOrratngLzJuqbHmairpP/bAEMBHB4eKCMoTisrTqRuXW6kpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpP/AABEIAAQACAMBIgACEQEDEQH/xAAVAAEBAAAAAAAAAAAAAAAAAAAABP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAVAQEBAAAAAAAAAAAAAAAAAAAEBv/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AIAA1I//2Q==",
  "base64",
);
const formulario = (campos = {}, arquivos = 1) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(campos)) f.set(k, String(v));
  for (let i = 0; i < arquivos; i++) f.append("arquivo", new Blob([PNG]), `teste${i}.png`);
  return f;
};

const legal = readFileSync("src/app/lib/legal.ts", "utf8");
const versao = (doc) => new RegExp(`${doc}: "([\\d-]+)"`).exec(legal)[1];

/** Pede para entrar com um código que espera aprovação; devolve o id do pedido. */
async function pedirEntrada(conta, codigo) {
  const r = await conta.post("/api/entrada", { codigo });
  igual(r.entrou, false, "entrou sem aprovação");
  return (await conta.get("/api/entrada")).find((p) => p.papel && p.id).id;
}
const trancar = (dona, trancada, esperado) =>
  dona.api("PUT", "/api/comunidade/tranca", { trancada }, esperado);

async function novaConta(apelido, extra = {}) {
  const c = new Conta(`${apelido}@teste.invalid`);
  await c.post("/api/auth/register", { email: c.email, password: SENHA });
  const semTelefone = {
    nome: `Teste ${apelido}`,
    username: `@teste_${apelido}`,
    aceiteTermos: versao("TERMOS"),
    nascimento: "1999-02-28",
  };
  await c.api("PATCH", "/api/auth/onboarding", semTelefone, 400);
  await c.api("PATCH", "/api/auth/onboarding", { ...semTelefone, telefone: "1234" }, 400);
  const comTelefone = { ...semTelefone, telefone: "(11) 98888-7777" };
  const anos = (n) => `${new Date().getFullYear() - n}-01-01`;
  for (const nascimento of [undefined, "", "2000-02-31", "28/02/1999", "1850-01-01", anos(-1)]) {
    await c.api("PATCH", "/api/auth/onboarding", { ...comTelefone, nascimento }, 400);
  }
  const { user } = await c.api("PATCH", "/api/auth/onboarding", {
    ...semTelefone,
    telefone: "(11) 98888-7777",
    ...extra,
  });
  c.id = user.id;
  c.username = user.username;
  return c;
}
async function entrar(email, senha) {
  const c = new Conta(email);
  const { user } = await c.post("/api/auth/login", { email, password: senha });
  c.id = user.id;
  return c;
}

// ── Ambiente ────────────────────────────────────────────────────────────────

const d1 = (args) =>
  promisify(execFile)(
    process.execPath,
    [WRANGLER, "d1", ...args, "--local", "--persist-to", estado],
    { env, maxBuffer: 1 << 26 },
  ).catch((e) => {
    throw new Error((e.stderr || e.stdout || e.message).trim().slice(-1200));
  });

const portaLivre = () =>
  new Promise((ok, falha) => {
    const s = createServer().once("error", falha);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => ok(port));
    });
  });

let worker;
let log = "";
async function subirWorker() {
  // Arquivo próprio: com --env-file o wrangler não lê o .dev.vars (chaves reais ficam de fora)
  const vars = join(tmp, "vars.env");
  writeFileSync(vars, "TESTE_VALIDATE=1\n");
  mkdirSync("dist/knodori/browser", { recursive: true });
  const [porta, inspetor] = [await portaLivre(), await portaLivre()];
  worker = spawn(
    process.execPath,
    // prettier-ignore
    [WRANGLER, "dev", "--local", "--ip", "127.0.0.1", "--port", porta, "--inspector-port", inspetor,
     "--persist-to", estado, "--env-file", vars, "--show-interactive-dev-session=false"].map(String),
    { env, stdio: ["ignore", "pipe", "pipe"] },
  );
  for (const s of [worker.stdout, worker.stderr]) s.on("data", (d) => (log += d));
  base = `http://127.0.0.1:${porta}`;
  for (let i = 0; i < 240; i++) {
    if (worker.exitCode !== null) break;
    const r = await fetch(`${base}/api/auth/me`).catch(() => null);
    if (r?.status === 401) {
      exigir(
        !/RESEND_API_KEY|WHATSAPP_TOKEN|VAPID_PRIVATE_KEY/.test(log),
        "o Worker de teste carregou chaves reais. abortado para não enviar mensagens.",
      );
      return;
    }
    await new Promise((ok) => setTimeout(ok, 250));
  }
  throw new Error(`o Worker não subiu:\n${log.slice(-1500)}`);
}
/** Encerra só o processo que este script abriu, com os filhos dele. */
async function pararWorker() {
  if (!worker || worker.exitCode !== null) return;
  const fim = new Promise((ok) => worker.once("exit", ok));
  if (process.platform === "win32") spawnSync("taskkill", ["/PID", worker.pid, "/T", "/F"]);
  else worker.kill("SIGTERM");
  await Promise.race([fim, new Promise((ok) => setTimeout(ok, 5000))]);
}

// ── Fluxos ──────────────────────────────────────────────────────────────────

const c = {}; // contas do teste
const f = {}; // registros que um fluxo deixa para o outro

async function contas() {
  await passo("login da admin da plataforma", async () => {
    c.admin = await entrar("admin@knodori.app", "knodori123");
  });
  await passo("GOM cria conta e pede a comunidade", async () => {
    c.gom = await novaConta("gom", {
      avatarUrl: `data:image/png;base64,${PNG.toString("base64")}`,
      comunidade: { nome: "Comunidade Teste", instagram: "@teste", aceite: versao("GOM") },
    });
    exigir((await c.gom.get("/api/cadastro-comunidade"))?.status === "PENDENTE", "pedido sumiu");
  });
  await passo("admin aprova e a conta vira GOM dona", async () => {
    const pedido = (await c.admin.get("/api/admin/comunidades")).find(
      (p) => p.gom.email === c.gom.email,
    );
    exigir(pedido, "o pedido não aparece para a admin");
    await c.admin.post(`/api/admin/comunidades/${pedido.id}/aprovar`);
    const { user } = await c.gom.get("/api/auth/me");
    igual(`${user.role}/${user.papel}`, "GOM/DONA", "papel depois da aprovação");
  });
  await passo("joiners criam conta, usam o código e são aprovadas", async () => {
    const { comunidade } = await c.gom.get("/api/comunidade");
    c.comunidade = comunidade.id;
    exigir(comunidade.codigoEntrada, "a comunidade nasceu sem código de entrada");
    igual(comunidade.trancada, false, "nasceu trancada");
    // Trancada: os fluxos daqui em diante passam pela aprovação
    await trancar(c.gom, true);
    for (const j of ["j1", "j2", "j3", "j4", "j5"]) {
      c[j] = await novaConta(j);
      await c[j].post("/api/entrada", { codigo: comunidade.codigoEntrada });
    }
    const pedidos = await c.gom.get("/api/comunidade/pedidos");
    igual(pedidos.length, 5, "pedidos de entrada");
    for (const p of pedidos) await c.gom.post(`/api/comunidade/pedidos/${p.id}/aprovar`);
    igual((await c.gom.get("/api/comunidade/joiners")).length, 5, "joiners na comunidade");
    igual((await c.j1.get("/api/minhas-comunidades")).length, 1, "comunidades da joiner");
  });
  await passo("tutorial: progresso por conta e role", async () => {
    const ver = async (conta) => (await conta.get("/api/auth/me")).user.tutorial;
    const gravar = (conta, corpo, esperado) =>
      conta.api("PUT", "/api/auth/tutorial", corpo, esperado);
    exigir((await ver(c.j1)) === undefined, "conta nova já veio com o tutorial visto");
    await gravar(c.j1, { role: "JOINER", vistos: [], passo: "inicio" });
    await gravar(c.j1, { role: "JOINER", vistos: ["inicio"], passo: "vitrine" });
    await gravar(c.j1, { role: "JOINER", vistos: ["pagar", "inicio"] });
    const t = await ver(c.j1);
    igual(t.vistos.sort().join(), "inicio,pagar", "assuntos vistos somados");
    igual(t.passo, "vitrine", "assunto avulso mexeu no ponto de parada");
    await gravar(c.j1, { role: "JOINER", vistos: [], passo: null });
    igual((await ver(c.j1)).passo, null, "tutorial concluído");
    await gravar(c.j1, { role: "GOM", vistos: [], passo: null }, 409);
    await gravar(c.j1, { role: "JOINER", vistos: ["inventado"] }, 400);
    await gravar(c.j1, { role: "JOINER", vistos: [], passo: "fila" }, 400);
    exigir((await ver(c.j2)) === undefined, "o progresso vazou para outra conta");
    exigir((await ver(c.gom)) === undefined, "quem virou GOM não vai ver o tutorial de GOM");
    igual((await c.j1.get("/api/auth/dados")).tutorial?.length, 1, "tutorial na cópia dos dados");
  });
}

async function claims() {
  await passo("CEG criada com itens e rodada aberta", async () => {
    const { id } = await c.gom.post("/api/cegs", {
      nome: "CEG teste",
      prazo: "2099-12-31",
      origem: "INTER",
      pais: "KR",
      status: "ABERTA",
      itens: [
        { codigo: "A1", nome: "Felix", valor: 50.1 },
        { codigo: "A2", nome: "Hyunjin", valor: 20 },
      ],
      agenda: { abreEm: new Date(Date.now() - 60_000).toISOString(), avisoMinutos: 0 },
    });
    f.ceg = id;
    await c.gom.post(`/api/cegs/${id}/itens`, { codigo: "A3", nome: "Seungmin", valor: 10 });
    await c.gom.post(`/api/cegs/${id}/itens`, { codigo: "a3", nome: "Repetido", valor: 10 }, 409);
  });
  const itens = async (conta = c.gom) =>
    (await conta.get("/api/claims")).itens.filter((i) => i.cegId === f.ceg);
  await passo("claims simultâneos entram na fila sem se perder", async () => {
    f.item = (await itens()).find((i) => i.codigo === "A1").id;
    await Promise.all([
      c.j1.post(`/api/cegs/${f.ceg}/mensagens`, { texto: "quero o A1" }),
      c.j2.post(`/api/cegs/${f.ceg}/claims`, { itemId: f.item }),
    ]);
    f.fila = (await c.gom.get("/api/claims")).claims.filter((x) => x.itemId === f.item);
    igual(f.fila.length, 2, "claims na fila");
    exigir(f.fila[0].seq !== f.fila[1].seq, "dois claims com a mesma posição");
  });
  await passo("dois cliques em confirmar: só um vale", async () => {
    const [meu, outro] = [c.j1, c.j2].map((j) => f.fila.find((x) => x.joinerId === j.id).id);
    const r = await Promise.all(
      [1, 2].map(() =>
        c.gom.post(`/api/claims/${meu}/confirmar`).then(
          () => "ok",
          (e) => e.message,
        ),
      ),
    );
    igual(r.filter((x) => x === "ok").length, 1, "confirmações aceitas");
    const { claims: depois } = await c.gom.get("/api/claims");
    igual(depois.find((x) => x.id === outro).status, "REJEITADO", "claim da outra joiner");
  });
  await passo("rejeitar o último claim libera o item", async () => {
    const a2 = (await itens()).find((i) => i.codigo === "A2").id;
    await c.j2.post(`/api/cegs/${f.ceg}/claims`, { itemId: a2 });
    const cl = (await c.gom.get("/api/claims")).claims.find((x) => x.itemId === a2);
    await c.gom.post(`/api/claims/${cl.id}/rejeitar`, { motivo: "teste" });
    igual((await itens()).find((i) => i.id === a2).status, "DISPONIVEL", "item sem fila");
  });
  await passo("pagamento só com comprovante, e o arquivo volta igual", async () => {
    const resumo = async () => {
      const lista = (await c.gom.get("/api/ceg-pagamentos"))[f.ceg] ?? [];
      return lista.map((p) => [p.joinerId, p.valorPago, p.valorTotal, p.status].join("/")).join();
    };
    igual(await resumo(), `${c.j1.id}/0/50.1/PENDENTE`, "pagamentos da CEG antes de pagar");
    await c.gom.post(`/api/itens/${f.item}/pagamento`, { pagamento: "PAGO" }, 409);
    const { id } = await c.j1.post(`/api/comprovantes/CEG_ITEM/${f.item}`, formulario());
    const baixado = Buffer.from(await c.gom.get(`/api/comprovantes/${id}`));
    exigir(baixado.equals(PNG), "o comprovante baixado é diferente do enviado");
    await c.j2.get(`/api/comprovantes/${id}`, 404);
    await c.gom.post(`/api/itens/${f.item}/pagamento`, { pagamento: "PAGO" });
    igual(await resumo(), `${c.j1.id}/50.1/50.1/PAGO`, "pagamentos da CEG depois de pagar");
  });
  await passo("CEG: frete e taxas por tipo de item, cobrados, cancelados e pagos", async () => {
    const url = `/api/cegs/${f.ceg}/cobrancas`;
    const { bancoId } = (await itens()).find((i) => i.id === f.item);
    const massa = { ids: [bancoId], acao: "CATEGORIA", categoria: "photocard" };
    await c.gom.post("/api/banco-itens/em-massa", massa);
    igual(
      JSON.stringify((await c.gom.get(`${url}/previa`)).map((j) => [j.id, j.itens])),
      JSON.stringify([[c.j1.id, { photocard: 1 }]]),
      "quem tem itens comprados",
    );
    await c.j1.get(`${url}/previa`, 403);
    const pc = (frete, taxa) => ({ valores: { photocard: { frete, taxa } }, vence: "2099-01-10" });
    await c.gom.post(url, { ...pc(5, 1), vence: "2020-01-01" }, 400);
    await c.gom.post(url, { ...pc(5, 1), valores: { album: { frete: 9, taxa: 0 } } }, 400);
    await c.gom.post(url, pc(-1, 0), 400);
    const [x, y] = await Promise.all(
      [1, 2].map(() =>
        c.gom.post(url, pc(5.5, 1.25), 201).then(
          (r) => r.id,
          () => null,
        ),
      ),
    );
    exigir(!!x !== !!y, "dois cliques geraram duas cobranças");
    const id = x ?? y;
    const daCeg = async (conta) =>
      (await conta.get("/api/cegs")).find((z) => z.id === f.ceg)?.cobrancas ?? [];
    igual((await daCeg(c.j1))[0].joiners[0].frete, 5.5, "a joiner vê a parte dela");
    igual((await daCeg(c.j2)).flatMap((z) => z.joiners).length, 0, "a outra não vê nada");
    await c.gom.api("DELETE", `/api/ceg-cobrancas/${id}`);
    igual((await daCeg(c.gom)).length, 0, "cobrança cancelada");
    await new Promise((ok) => setTimeout(ok, 1));
    const { id: nova } = await c.gom.post(url, pc(5.5, 1.25), 201);
    await c.j2.post(`/api/comprovantes/COBRANCA_CAIXA/${nova}`, formulario(), 404);
    await c.j1.post(`/api/comprovantes/COBRANCA_CAIXA/${nova}`, formulario());
    await c.gom.api("DELETE", `/api/ceg-cobrancas/${nova}`, undefined, 409);
    await c.gom.post(`/api/ceg-cobrancas/${nova}/${c.j1.id}/pago`);
    const paga = (await c.j1.get("/api/extrato")).fretes.find((z) => z.id === `caixa:${nova}`);
    igual(paga.valor, 6.75, "frete e taxas pagos, no extrato");
  });
  await passo("taxa de atraso: a equipe liga, muda e desliga", async () => {
    const url = "/api/comunidade/atraso";
    igual(await c.gom.get(url), null, "começa desligada");
    await c.gom.api("PUT", url, { valor: 0, base: "DIA", prazoDias: 7 }, 400);
    await c.gom.api("PUT", url, { valor: 2, base: "MES", prazoDias: 7 }, 400);
    await c.j1.api("PUT", url, { valor: 2, base: "DIA", prazoDias: 7 }, 403);
    await c.gom.api("PUT", url, { valor: 2.5, base: "ITEM", prazoDias: 7 });
    igual((await c.gom.get(url)).valor, 2.5, "valor salvo");
    exigir(/2,50 por item/.test((await c.j1.get("/api/extrato")).regraAtraso), "regra no extrato");
    const falso = { joinerId: c.j1.id, debitoId: `atraso:CEG_ITEM:${f.item}` };
    await c.gom.post("/api/atrasos/dispensar", falso, 404);
    await c.gom.api("DELETE", url);
    igual(await c.gom.get(url), null, "desligada");
  });
  await passo("item editado, abandonado e devolvido; item removido", async () => {
    const a3 = (await itens()).find((i) => i.codigo === "A3").id;
    await c.j2.post(`/api/cegs/${f.ceg}/claims`, { itemId: a3 });
    const cl = (await c.gom.get("/api/claims")).claims.find((x) => x.itemId === a3);
    await c.gom.post(`/api/claims/${cl.id}/confirmar`);
    const dados = { codigo: "A3", nome: "Seungmin", valor: 12, abandonado: true };
    await c.gom.api("PATCH", `/api/itens/${a3}`, dados);
    await c.gom.post(`/api/itens/${a3}/liberar`);
    await c.gom.api("DELETE", `/api/itens/${a3}`);
  });
  await passo("chat, novidades, encerrar rodada e CEG no Brasil", async () => {
    exigir((await c.j1.get(`/api/cegs/${f.ceg}/mensagens`)).length > 2, "faltam mensagens na sala");
    const { id } = await c.gom.post(`/api/cegs/${f.ceg}/novidades`, {
      tipo: "AVISO",
      texto: "chegou",
    });
    igual((await c.j1.get("/api/novidades")).length, 1, "novidades da joiner");
    await c.gom.api("DELETE", `/api/novidades/${id}`);
    await c.gom.post(`/api/cegs/${f.ceg}/encerrar-claims`);
    await c.j1.post(`/api/cegs/${f.ceg}/mensagens`, { texto: "A2" }, 409);
    const status = (s, esperado) =>
      c.gom.api("PATCH", `/api/cegs/${f.ceg}`, { status: s }, esperado);
    await status("EM_COMPRA", 400); // status antigo
    await status("CHEGOU_GOM", 400); // só de CEG nacional
    for (const s of ["FECHADA", "TRANSITO_WH", "CHEGOU_WH", "TRANSITO_BR", "CHEGOU_BR", "ENVIOS"]) {
      await status(s);
    }
    // Trocar a origem leva o status para o equivalente
    const nac = await c.gom.post("/api/cegs", {
      nome: "nacional",
      origem: "NACIONAL",
      prazo: "2027-01-30",
      status: "CHEGOU_GOM",
    });
    await c.gom.api("PATCH", `/api/cegs/${nac.id}`, { origem: "INTER", pais: "KR" });
    const virou = (await c.gom.get("/api/cegs")).find((x) => x.id === nac.id);
    igual(virou.status, "CHEGOU_BR", "status depois de trocar a origem");
    await c.gom.api("PATCH", `/api/cegs/${nac.id}`, { status: "FINALIZADA" });
    const ceg = (await c.gom.get("/api/cegs")).find((x) => x.id === f.ceg);
    igual(ceg.moeda, "KRW", "moeda da origem depois de mudar só o status");
    await c.gom.api("PATCH", `/api/cegs/${f.ceg}`, {}, 400);
  });
}

/** Depois de claims e mercari, que contam as dívidas da comunidade enquanto rodam juntos. */
async function cegEChat() {
  await passo("CEG sem itens, itens em lote e categoria só no banco", async () => {
    const dados = { nome: "CEG vazia", prazo: "2099-12-31", origem: "NACIONAL", status: "ABERTA" };
    const agenda = { abreEm: new Date().toISOString(), avisoMinutos: 0 };
    await c.gom.post("/api/cegs", { ...dados, itens: [], agenda }, 400);
    const { id } = await c.gom.post("/api/cegs", dados);
    f.cegVazia = id;
    const lote = `/api/cegs/${id}/itens-em-lote`;
    const item = (n, extra) => ({ codigo: `L${n}`, nome: `Lote ${n}`, valor: 25.9, ...extra });
    await c.gom.post(lote, [], 400);
    await c.gom.post(lote, [item(1), item(1)], 400);
    await c.gom.post(lote, [item(1, { categoria: "inventada" })], 400);
    await c.gom.post(
      lote,
      Array.from({ length: 301 }, (_, n) => item(n)),
      400,
    );
    await c.j1.post(lote, [item(1)], 403);
    await c.gom.post(lote, [item(1, { categoria: "album" }), item(2)]);
    // Um código repetido desfaz o lote inteiro
    await c.gom.post(lote, [item(3), item(2)], 409);
    const naCeg = async () => (await c.gom.get("/api/claims")).itens.filter((i) => i.cegId === id);
    const [l1, l2, ...resto] = (await naCeg()).sort((a, b) => a.codigo.localeCompare(b.codigo));
    igual(resto.length, 0, "itens a mais depois do lote recusado");
    const categoria = async (i) =>
      (await c.gom.get("/api/banco-itens")).find((b) => b.id === i.bancoId).categoria;
    igual(`${await categoria(l1)}/${await categoria(l2)}`, "album/undefined", "categorias");
    const editar = (extra) => c.gom.api("PATCH", `/api/itens/${l1.id}`, { ...item(1), ...extra });
    await editar({});
    igual(await categoria(l1), "album", "editar sem mandar a categoria apagou a que existia");
    await editar({ categoria: "photocard" });
    igual(await categoria(l1), "photocard", "categoria trocada pela CEG");
    await editar({ categoria: null });
    igual(await categoria(l1), undefined, "categoria tirada pela CEG");
  });
  await passo(
    "chat: reenvio não duplica mensagem nem claim, e a leitura é incremental",
    async () => {
      const sala = `/api/cegs/${f.cegVazia}/mensagens`;
      await c.gom.api("PUT", `/api/cegs/${f.cegVazia}/agenda`, {
        abreEm: new Date(Date.now() - 60_000).toISOString(),
        avisoMinutos: 0,
      });
      const envioId = crypto.randomUUID();
      const enviar = () => c.j1.post(sala, { envioId, texto: "L2" });
      const [um, dois] = await Promise.all([enviar(), enviar()]);
      igual(`${um.claims}/${dois.claims}`, "1/1", "claims do envio repetido");
      igual(um.mensagem.id, dois.mensagem.id, "mensagem do envio repetido");
      igual(um.mensagem.tipo, "CLAIM", "tipo da mensagem");
      const { claims: lista, itens: todos } = await c.gom.get("/api/claims");
      const l2 = todos.find((i) => i.cegId === f.cegVazia && i.codigo === "L2").id;
      const meus = lista.filter((x) => x.itemId === l2);
      igual(meus.length, 1, "claims no banco depois do reenvio");
      igual(um.mensagem.claimIds?.join(), meus[0].id, "claim ligado à mensagem");
      // O id de outra conta não devolve a mensagem dela
      await c.j2.post(sala, { envioId, texto: "oi" }, 404);
      const novas = await c.gom.get(`${sala}?desde=${um.mensagem.data}`);
      exigir(novas.length >= 1 && novas.every((m) => m.data >= um.mensagem.data), "desde ignorado");
      igual((await c.gom.get(`${sala}?desde=2099-01-01T00:00:00.000Z`)).length, 0, "nada novo");
      await c.gom.get(`${sala}?desde=ontem`, 400);
      const avisos = (await c.gom.get("/api/notificacoes")).filter(
        (n) => n.type === "CLAIM_NOVO" && JSON.stringify(n).includes("L2 (Lote 2)"),
      );
      igual(avisos.length, 1, "avisos de claim depois do reenvio");
      await c.gom.post(`/api/claims/${meus[0].id}/rejeitar`, { motivo: "teste" });
    },
  );
  await passo("leitura de uma sala ou só das abertas é igual à completa", async () => {
    const da = (r, id) =>
      JSON.stringify(
        ["itens", "agendas", "claims"].map((k) =>
          r[k].filter((x) => x.cegId === id).sort((a, b) => ((a.id ?? "") < (b.id ?? "") ? -1 : 1)),
        ),
      );
    for (const conta of [c.gom, c.j1, c.j2]) {
      const tudo = await conta.get("/api/claims");
      const sala = await conta.get(`/api/claims?ceg=${f.ceg}`);
      igual(sala.cegs.join(), f.ceg, "CEGs da leitura de uma sala");
      exigir(
        sala.itens.length > 0 && sala.itens.every((i) => i.cegId === f.ceg),
        "outra sala veio",
      );
      igual(da(sala, f.ceg), da(tudo, f.ceg), "sala diferente da leitura completa");
      const abertas = await conta.get("/api/claims?abertas=1");
      const status = new Map((await conta.get("/api/cegs")).map((x) => [x.id, x]));
      for (const id of tudo.cegs) {
        const x = status.get(id);
        igual(abertas.cegs.includes(id), x.status === "ABERTA" || !!x.avulsos, `aberta: ${x.nome}`);
      }
      for (const id of abertas.cegs) igual(da(abertas, id), da(tudo, id), "aberta diferente");
    }
    await c.gom.get("/api/claims?ceg=nao_existe", 404);
    // Os mocks têm uma CEG de outra comunidade: quem não participa dela não a lê
    await c.j1.get("/api/claims?ceg=ceg_01", 404);
    await c.gom.get("/api/claims?ceg=ceg_01", 404);
  });
}

async function mercari() {
  const pedir = (j, valorJpy) =>
    j.post("/api/pedidos", {
      linkMercari: "https://jp.mercari.com/item/m123",
      valorJpy,
      itens: { photocard: 2 },
      formaPagamento: "pix",
      parcelas: 1,
    });
  await passo(
    "mensagem pronta editada vale no aviso e na equipe toda, e volta ao padrão",
    async () => {
      const rota = "/api/comunidade/mensagens";
      const put = (chave, texto, e) => c.gom.api("PUT", `${rota}/${chave}`, { texto }, e);
      await put("pagamento_pedido", "oi {nmoe}", 400);
      await put("pagamento_pedido", " ", 400);
      await put("pagamento_pedido", "x".repeat(1001), 400);
      await put("nao_existe", "oi", 404);
      await put("constructor", "oi", 404);
      await c.j1.get(rota, 403);
      await put("pagamento_pedido", "pix de {itens} caiu na {comunidade}!");
      await put("pedido_feito", "compramos {itens}");
      await c.gom.api("DELETE", `${rota}/pedido_feito`);
      const lista = await c.gom.get(rota);
      igual(lista.map((m) => m.chave).join(), "pagamento_pedido", "mensagens personalizadas");
      exigir(lista[0].por?.username, "mensagem sem assinatura");
    },
  );
  await passo("taxas salvas valem no preço do pedido", async () => {
    const { config } = await c.gom.get("/api/comunidade/taxas");
    await c.gom.api("PUT", "/api/comunidade/taxas", { ...config, acrescimoBaseJpy: 777 });
    igual(
      (await c.gom.get("/api/comunidade/taxas")).config.acrescimoBaseJpy,
      777,
      "taxa lida de volta",
    );
    const cotacao = await c.j1.post("/api/pricing", { valorJpy: 1000, itens: { photocard: 2 } });
    const pix = cotacao.installments.find((o) => o.formaPagamento === "pix");
    const p = await pedir(c.j1, 1000);
    igual(Math.round(p.valorBrl * 100), pix.totalCents, "pedido x calculadora (centavos)");
    f.p1 = p.id;
    f.p2 = (await pedir(c.j1, 2000)).id;
    f.p3 = (await pedir(c.j2, 3000)).id;
  });
  await passo("pedido pago, comprado com proof e na caixa", async () => {
    await c.gom.post(`/api/pedidos/${f.p1}/status`, { status: "PAGO" }, 409);
    let caixa = "NOVA";
    for (const [j, p] of [
      [c.j1, f.p1],
      [c.j1, f.p2],
      [c.j2, f.p3],
    ]) {
      // Antes de a equipe confirmar o pedido, ainda não dá para pagar
      await j.post(`/api/comprovantes/PEDIDO_MERCARI/${p}`, formulario(), 409);
      await c.gom.post(`/api/pedidos/${p}/status`, { status: "AGUARDANDO_PAGAMENTO" });
      await j.post(`/api/comprovantes/PEDIDO_MERCARI/${p}`, formulario());
      await c.gom.post(`/api/pedidos/${p}/status`, { status: "PAGO" });
      await c.gom.post(`/api/pedidos/${p}/confirmar-compra`, formulario({ cegId: caixa }, 2));
      caixa = f.caixa = (await c.gom.get("/api/pedidos")).find((x) => x.id === p).cegId;
    }
    const avisos = JSON.stringify(await c.j1.get("/api/notificacoes"));
    exigir(/pix de .+ caiu na [^{]+!/.test(avisos), "o aviso não usou o texto da equipe");
    exigir(/a equipe conferiu|a compra de/.test(avisos), "o aviso padrão não saiu");
    const { proofs } = (await c.j1.get("/api/pedidos")).find((x) => x.id === f.p1);
    igual(proofs.length, 2, "proofs do pedido");
    await c.j1.get(proofs[0]);
    await c.j2.get(proofs[0], 404);
  });
  await passo("repasse muda a dona do pedido", async () => {
    const destino = await c.j1.get(`/api/joiners/${c.j2.username.slice(1)}`);
    const { id } = await c.j1.post(
      "/api/repasses",
      formulario({ origem: "MERCARI", refId: f.p2, destinatarioId: destino.id }),
    );
    exigir(
      (await c.gom.get("/api/repasses")).some((r) => r.id === id),
      "a GOM não vê o repasse",
    );
    await c.gom.post(`/api/repasses/${id}/confirmar`);
    exigir(
      (await c.j2.get("/api/pedidos")).some((x) => x.id === f.p2),
      "o pedido não foi para a destinatária",
    );
  });
  await passo("caixa: fechar, ratear frete, conferir, chegar e liberar", async () => {
    await c.gom.post(`/api/caixas/${f.caixa}/fechar`, {}, 409);
    for (const p of [f.p1, f.p2, f.p3]) {
      await c.gom.post(`/api/pedidos/${p}/status`, { status: "NA_WAREHOUSE" });
    }
    await c.gom.post(`/api/caixas/${f.caixa}/fechar`);
    await c.gom.post(`/api/caixas/${f.caixa}/chegou`, {}, 409);
    const previa = await c.gom.get(`/api/cegs/${f.caixa}/cobrancas/previa`);
    const valores = Object.fromEntries(
      previa.flatMap((j) => Object.keys(j.itens)).map((t) => [t, { frete: 10.01, taxa: 5 }]),
    );
    await c.gom.post(`/api/cegs/${f.caixa}/cobrancas`, { valores, vence: "2099-01-10" }, 201);
    const [cobranca] = (await c.gom.get("/api/cegs")).find((x) => x.id === f.caixa).cobrancas;
    for (const j of cobranca.joiners) {
      const qtd = Object.values(previa.find((x) => x.id === j.joinerId).itens).reduce(
        (a, b) => a + b,
      );
      igual(Math.round(j.frete * 100), 1001 * qtd, "frete por unidade (centavos)");
      igual(j.taxa, 5 * qtd, "taxas por unidade");
    }
    const { pendencias } = await c.j1.get("/api/extrato");
    igual(pendencias.length, 1, "frete e taxas da caixa como um pagamento só");
    igual(pendencias[0].pagar.contexto, "COBRANCA_CAIXA", "contexto do pagamento da caixa");
    const minha = cobranca.joiners.find((j) => j.joinerId === c.j1.id);
    igual(
      Math.round(pendencias[0].valor * 100),
      Math.round((minha.frete + minha.taxa) * 100),
      "valor do pagamento da caixa",
    );
    igual(pendencias[0].vence, "2099-01-10", "prazo da cobrança");
    f.freteDaCaixa = cobranca.joiners.reduce((t, j) => t + Math.round((j.frete + j.taxa) * 100), 0);
    f.debitoAntes = (await c.gom.get("/api/devedores")).length;
    igual(f.debitoAntes, 2, "devedoras depois da cobrança");
    const dev = (await c.gom.get("/api/devedores")).find((d) => d.joinerId === c.j1.id);
    await c.gom.post("/api/cobrancas", {
      joinerId: c.j1.id,
      debitoIds: dev.debitos.map((d) => d.id),
      mensagem: "oi",
    });
    await c.gom.post("/api/cobrancas/disparo", { joinerIds: [c.j2.id] });
    for (const j of [c.j1, c.j2]) {
      await c.gom.post(`/api/ceg-cobrancas/${cobranca.id}/${j.id}/pago`, {}, 409);
      await j.post(`/api/comprovantes/COBRANCA_CAIXA/${cobranca.id}`, formulario());
      await c.gom.post(`/api/ceg-cobrancas/${cobranca.id}/${j.id}/pago`);
    }
    igual((await c.gom.get("/api/devedores")).length, 0, "devedoras depois de tudo pago");
    await c.gom.post(`/api/caixas/${f.caixa}/chegou`);
    await c.gom.post(`/api/caixas/${f.caixa}/liberar-envio`);
  });
}

const ENDERECO = {
  cep: "01001000",
  rua: "Rua Teste",
  numero: "1",
  complemento: "",
  bairro: "Centro",
  cidade: "São Paulo",
  estado: "SP",
};

async function envios() {
  await passo("envio com itens de claim e mercari, do pedido ao feedback", async () => {
    const { prontos } = await c.j1.get("/api/envios");
    igual(
      prontos
        .map((p) => p.origem)
        .sort()
        .join(),
      "CLAIM,MERCARI",
      "itens prontos",
    );
    const novo = {
      itens: prontos.map(({ origem, refId }) => ({ origem, refId })),
      endereco: ENDERECO,
    };
    await c.j1.post("/api/envios", { itens: novo.itens }, 400);
    await c.j1.post("/api/envios", { ...novo, endereco: { ...ENDERECO, cep: "" } }, 400);
    const { id } = await c.j1.post("/api/envios", novo);
    await c.j1.post("/api/envios", novo, 409);
    const e = `/api/envios/${id}`;
    await c.gom.post(`${e}/embalar`);
    await c.gom.post(`${e}/aguardando`, { motivo: "falta o CEP certo" });
    await c.gom.post(`${e}/retomar`);
    const pendencia = async () =>
      (await c.j1.get("/api/extrato")).pendencias.find((p) => p.pagar.refId === id);
    igual(await pendencia(), undefined, "frete cobrado antes das opções");
    await c.j1.post(`${e}/opcoes-de-frete`, {}, 403);
    await c.gom.post(`${e}/opcoes-de-frete`);
    await c.gom.post(`${e}/opcoes-de-frete`, {}, 409);
    const p = await pendencia();
    igual(`${p.pagar.contexto} ${p.valor}`, "ENVIO undefined", "frete sem valor nas pendências");

    await c.gom.post(`${e}/pagamento`, {}, 409);
    await c.j1.post(`/api/comprovantes/ENVIO/${id}`, formulario());
    await c.gom.post(`${e}/pagamento`);
    const pago = (await c.j1.get("/api/extrato")).fretes.find((x) => x.id === `envio:${id}`);
    igual(`${pago.pago} ${pago.valor}`, "true undefined", "frete nacional pago no extrato");
    await c.gom.post(`${e}/postar`, { rastreio: "AA123456785BR" });
    await c.j1.post(`${e}/entregue`);
    f.entregues = prontos;
    f.envio = id;
  });
  await passo("feedback só de item entregue, só de quem comprou, um por item", async () => {
    const [a, b] = f.entregues.map(({ origem, refId }) => ({ origem, refId }));
    const etapa = async () =>
      (await c.gom.get("/api/envios")).envios.find((x) => x.id === f.envio).status;
    const [pendente] = (await c.j2.get("/api/envios")).prontos;
    const naoEntregue = { origem: pendente.origem, refId: pendente.refId, nota: 5 };
    await c.j2.post("/api/feedbacks", formulario(naoEntregue, 0), 404);
    await c.j2.post("/api/feedbacks", formulario({ ...a, nota: 1 }, 0), 404);
    await c.j1.post("/api/feedbacks", formulario({ ...a, nota: 6 }, 0), 400);
    await c.gom.post("/api/feedbacks", formulario({ ...a, nota: 5 }, 0), 403);
    igual(await etapa(), "ENTREGUE", "envio sem feedback");
    const cliques = await Promise.allSettled(
      [5, 4].map((nota) =>
        c.j1.post("/api/feedbacks", formulario({ ...a, nota, texto: "tudo certo" }, 0)),
      ),
    );
    igual(cliques.filter((x) => x.status === "fulfilled").length, 1, "feedbacks aceitos");
    igual(await etapa(), "FEEDBACK_FEITO", "envio depois do primeiro feedback");
    const comFoto = formulario({ ...b, nota: 3 }, 0);
    comFoto.append("arquivo", new Blob([JPEG_COM_GPS]), "foto.jpg");
    f.fb = (await c.j1.post("/api/feedbacks", comFoto)).id;
    const itens = (await c.j1.get("/api/envios")).envios.find((x) => x.id === f.envio).itens;
    exigir(!itens.some((i) => i.esperaFeedback), "ainda há item esperando feedback");
    igual((await c.j1.get("/api/feedbacks")).resumo.total, 2, "total de feedbacks");
    const avisos = (await c.gom.get("/api/notificacoes")).filter((n) => n.linkUrl === "/feedbacks");
    igual(avisos.length, 2, "avisos de feedback para a equipe");
  });
  await passo("foto do feedback: sem metadados, conferida pelo conteúdo e trocada", async () => {
    const lida = Buffer.from(await c.j2.get(`/api/feedbacks/${f.fb}/foto`));
    exigir(!lida.includes("SEGREDOPHONE"), "a foto guardada ainda tem os metadados");
    exigir(lida.length > 200, "a foto voltou vazia");
    const editar = (dados, arquivo, esperado) => {
      const form = formulario(dados, 0);
      if (arquivo) form.append("arquivo", new Blob([arquivo]), "x.png");
      return c.j1.api("PUT", `/api/feedbacks/${f.fb}`, form, esperado);
    };
    await editar({ nota: 3 }, Buffer.from("<svg onload=alert(1)>"), 400);
    await editar({ nota: 3 }, Buffer.concat([PNG, Buffer.alloc(4 * 1024 * 1024)]), 413);
    await editar({ nota: 3, removerFoto: 1 });
    await c.j1.get(`/api/feedbacks/${f.fb}/foto`, 404);
    await editar({ nota: 2, texto: "mudei de ideia" }, PNG);
    await c.j2.api("PUT", `/api/feedbacks/${f.fb}`, formulario({ nota: 5 }, 0), 404);
    await c.j2.api("DELETE", `/api/feedbacks/${f.fb}`, undefined, 404);
    await c.gom.api("DELETE", `/api/feedbacks/${f.fb}`, undefined, 404);
  });
  await passo("equipe inclui imagens e oculta; média, filtros e páginas", async () => {
    await c.j1.post("/api/feedbacks/imagens", formulario(), 403);
    await c.gom.post("/api/feedbacks/imagens", formulario({}, 0), 400);
    await c.gom.post("/api/feedbacks/imagens", formulario({}, 2));
    const ver = (q = "", conta = c.j2) => conta.get(`/api/feedbacks${q}`);
    const tudo = await ver();
    igual(tudo.feedbacks.length, 4, "itens na galeria");
    igual(tudo.resumo.total, 2, "as imagens da equipe não contam");
    igual((await ver("?estrelas=2")).feedbacks.length, 1, "filtro de 2 estrelas");
    igual((await ver("?foto=1")).feedbacks.length, 3, "filtro com foto");
    const ids = [];
    for (let cursor = ""; cursor !== null;) {
      const p = await ver(`?limite=1&antes=${encodeURIComponent(cursor)}`);
      ids.push(...p.feedbacks.map((x) => x.id));
      cursor = p.proximo;
    }
    igual(ids.join(), tudo.feedbacks.map((x) => x.id).join(), "páginas x lista inteira");

    await c.j1.post(`/api/feedbacks/${f.fb}/ocultar`, {}, 403);
    await c.gom.post(`/api/feedbacks/${f.fb}/ocultar`);
    await c.gom.post(`/api/feedbacks/${f.fb}/ocultar`, {}, 409);
    igual((await ver()).resumo.total, 1, "total sem o oculto");
    await c.j2.get(`/api/feedbacks/${f.fb}/foto`, 404);
    exigir(
      (await ver("", c.j1)).feedbacks.find((x) => x.id === f.fb)?.oculto,
      "sumiu para quem fez",
    );
    igual((await ver("?ocultos=1", c.gom)).feedbacks[0]?.id, f.fb, "ocultos da equipe");
    await c.gom.post(`/api/feedbacks/${f.fb}/mostrar`);
    const daEquipe = tudo.feedbacks.filter((x) => x.tipo === "EQUIPE");
    await c.gom.post(`/api/feedbacks/${daEquipe[0].id}/ocultar`, {}, 404);
    await c.gom.api("DELETE", `/api/feedbacks/${daEquipe[0].id}`);
    igual((await ver()).feedbacks.length, 3, "galeria depois de excluir a imagem");
  });
  await passo("envio cancelado devolve os itens", async () => {
    const { prontos } = await c.j2.get("/api/envios");
    const { id } = await c.j2.post("/api/envios", {
      itens: prontos.map(({ origem, refId }) => ({ origem, refId })),
      endereco: ENDERECO,
    });
    igual((await c.j2.get("/api/envios")).prontos.length, 0, "prontos durante o envio");
    await c.j2.api("DELETE", `/api/envios/${id}`);
    igual((await c.j2.get("/api/envios")).prontos.length, prontos.length, "prontos após cancelar");
  });
  await passo("financeiro da GOM bate com os extratos das joiners", async () => {
    const g = await c.gom.get("/api/financeiro");
    const cents = (v) => Math.round(v * 100);
    let [itens, fretes] = [0, 0];
    for (const j of [c.j1, c.j2]) {
      const e = await j.get("/api/extrato");
      igual(e.pendencias.length, 0, "pendências no extrato");
      itens += e.compras.reduce((t, x) => t + cents(x.valor), 0);
      fretes += e.fretes.filter((x) => x.pago).reduce((t, x) => t + cents(x.valor ?? 0), 0);
    }
    igual(cents(g.recebidoItens), itens, "itens recebidos (centavos)");
    igual(cents(g.recebidoFretes), fretes, "fretes recebidos (centavos)");
    igual(fretes, f.freteDaCaixa + 675, "fretes esperados (centavos)");
    exigir((await c.gom.get(`/api/comunidade/joiners/${c.j1.id}/historico`)).length > 0, "vazio");
  });
  await passo("taxa de atraso: cobrada, dispensada, fixada no comprovante e paga", async () => {
    const { id } = await c.gom.post("/api/cegs", {
      nome: "CEG atrasada",
      prazo: "2099-12-31",
      origem: "NACIONAL",
      status: "ABERTA",
      itens: ["T1", "T2"].map((codigo) => ({ codigo, nome: codigo, valor: 10 })),
      agenda: { abreEm: new Date(Date.now() - 60_000).toISOString(), avisoMinutos: 0 },
    });
    await c.j1.post(`/api/cegs/${id}/mensagens`, { texto: "T1 e T2" });
    for (const x of (await c.gom.get("/api/claims")).claims.filter((y) => y.cegId === id)) {
      await c.gom.post(`/api/claims/${x.id}/confirmar`);
    }
    const url = "/api/comunidade/atraso";
    const regra = (base) => c.gom.api("PUT", url, { valor: 2, base, prazoDias: 7 });
    const abertas = async () => (await c.j1.get("/api/extrato")).pendencias.filter((p) => p.atraso);
    const ids = (await c.gom.get("/api/claims")).itens.filter((i) => i.cegId === id);
    const total = async () =>
      (await c.j1.post("/api/pagamentos", { itens: ids.map((i) => i.id) })).totalCents / 100;
    await regra("ITEM");
    igual((await abertas()).length, 0, "dentro do prazo");
    noBanco("UPDATE claims SET decidido_em = ? WHERE ceg_id = ?", haDias(10), id);
    igual((await abertas()).length, 0, "ligada hoje: o prazo conta de hoje");
    noBanco("UPDATE config_atraso SET desde = '2020-01-01'");
    igual((await abertas()).map((p) => `${p.valor}/${p.atraso}`).join(), "12/2,12/2", "por item");
    igual(await total(), 24, "pagar tudo, por item");
    await regra("CEG");
    igual(await total(), 22, "por CEG");
    await regra("DIA");
    igual(await total(), 26, "por dia: 3 dias");
    const doJoiner = async () =>
      (await c.gom.get("/api/devedores"))
        .find((d) => d.joinerId === c.j1.id)
        .debitos.filter((d) => d.tipo === "ATRASO");
    const [multa] = await doJoiner();
    igual(multa.valor, 6, "taxa em quem deve");
    const pedido = { joinerId: c.j1.id, debitoId: multa.id };
    await c.j1.post("/api/atrasos/dispensar", pedido, 403);
    await c.gom.post("/api/atrasos/dispensar", { ...pedido, joinerId: c.j2.id }, 404);
    await c.gom.post("/api/atrasos/dispensar", pedido);
    igual((await doJoiner()).length, 0, "dispensada");
    igual(await total(), 20, "sem a taxa");
    noBanco("UPDATE multas_atraso SET ate = date(ate, '-2 days')");
    igual(await total(), 24, "2 dias depois de dispensar");
    const f2 = formulario({ itens: JSON.stringify(ids.map((i) => i.id)), valor: "24" });
    await c.j1.post("/api/pagamentos/comprovante", f2);
    noBanco("UPDATE multas_atraso SET ate = date(ate, '-5 days')");
    igual(
      (await doJoiner()).reduce((t, d) => t + d.valor, 0),
      4,
      "parou no comprovante",
    );
    await c.gom.api("DELETE", url);
    for (const i of ids) await c.gom.post(`/api/itens/${i.id}/pagamento`, { pagamento: "PAGO" });
    const e = await c.j1.get("/api/extrato");
    igual(e.pendencias.length, 0, "nada em aberto depois de pagar");
    igual(e.fretes.filter((x) => /atraso/.test(x.descricao)).length, 1, "taxa paga no extrato");
    noBanco("UPDATE ceg_items SET abandonado = 1 WHERE ceg_id = ?", id); // não prende a conta
  });
  await passo(
    "tags da CEG e do item: limpas, mantidas na edição e vistas pela joiner",
    async () => {
      const dados = {
        nome: "mista",
        origem: "NACIONAL",
        prazo: "2099-12-31",
        status: "ABERTA",
        tags: ["#K-Pop", "k-pop ", "", "  Pré  Venda"],
        itens: [
          { codigo: "T1", nome: "pc 1", valor: 10, tags: ["Stray Kids"] },
          { codigo: "T2", nome: "pc 2", valor: 10 },
        ],
      };
      await c.gom.post("/api/cegs", { ...dados, tags: ["x".repeat(31)] }, 400);
      await c.gom.post("/api/cegs", { ...dados, tags: [..."abcdefghijk"] }, 400);
      const { id } = await c.gom.post("/api/cegs", dados);
      const daCeg = async () =>
        (await c.j1.get("/api/cegs")).find((x) => x.id === id).tags.join("|");
      const doItem = async (conta, codigo) =>
        (await conta.get("/api/claims")).itens.find((i) => i.cegId === id && i.codigo === codigo);
      igual(await daCeg(), "k-pop|pré venda", "tags da CEG");
      igual((await doItem(c.j1, "T1")).tags.join(), "stray kids", "tags do item");
      igual((await doItem(c.j1, "T2")).tags.length, 0, "item sem tags");

      // Editar outra coisa não apaga; lista vazia apaga
      const t1 = await doItem(c.gom, "T1");
      const item = { codigo: "T1", nome: "pc 1 b", valor: 10 };
      await c.gom.api("PATCH", `/api/itens/${t1.id}`, item);
      await c.gom.api("PATCH", `/api/cegs/${id}`, { nome: "mista 2" });
      igual((await doItem(c.j1, "T1")).tags.join(), "stray kids", "tags depois de editar o nome");
      igual(await daCeg(), "k-pop|pré venda", "tags da CEG depois de editar o nome");
      await c.gom.api("PATCH", `/api/itens/${t1.id}`, { ...item, tags: ["BTS", "jimin"] });
      const noBanco = async () =>
        (await c.gom.get("/api/banco-itens")).find((b) => b.id === t1.bancoId).tags.join();
      igual(await noBanco(), "bts,jimin", "tags no banco de itens");
      await c.gom.api("PATCH", `/api/banco-itens/${t1.bancoId}`, {
        nome: "pc 1 b",
        valor: 10,
        tags: [],
      });
      igual((await doItem(c.j1, "T1")).tags.length, 0, "tags apagadas pelo banco");
      await c.gom.api("PATCH", `/api/cegs/${id}`, { tags: [] });
      igual(await daCeg(), "", "tags da CEG apagadas");

      const avulso = await c.gom.post("/api/banco-itens", { nome: "tag", valor: 5, tags: ["TXT"] });
      const visto = (await c.j2.get("/api/vitrine/avulsos")).find((i) => i.id === avulso.id);
      igual(visto.tags.join(), "txt", "tags do avulso na vitrine");
      await c.gom.api("DELETE", `/api/banco-itens/${avulso.id}`);
      await c.gom.api("PATCH", `/api/cegs/${id}`, { status: "FINALIZADA" });
    },
  );
  await passo("cadastro de vários itens no banco: todos ou nenhum, em ordem", async () => {
    const total = async () => (await c.gom.get("/api/banco-itens")).length;
    const antes = await total();
    const lote = (itens, esperado) => c.gom.post("/api/banco-itens/em-lote", itens, esperado);
    await lote([], 400);
    await lote(
      [
        { nome: "ok", valor: 10 },
        { nome: "", valor: 10 },
      ],
      400,
    );
    await lote(
      [
        { nome: "ok", valor: 10 },
        { nome: "sem valor", valor: 0 },
      ],
      400,
    );
    await c.j1.post("/api/banco-itens/em-lote", [{ nome: "x", valor: 10 }], 403);
    igual(await total(), antes, "itens depois das recusas");
    const novos = await lote([
      { nome: "L1", valor: 10, tags: ["Itzy"], notas: "novo", categoria: "album" },
      { nome: "L2", valor: 12.5, naVitrine: false, etapa: "RESERVADO" },
      { nome: "L3", valor: 15 },
    ]);
    igual(novos.map((i) => i.nome).join(), "L1,L2,L3", "ordem do cadastro");
    const n = novos.map((i) => Number(i.codigo.slice(4)));
    igual(`${n[1] - n[0]} ${n[2] - n[1]}`, "1 1", "códigos em sequência");
    const banco = await c.gom.get("/api/banco-itens");
    const [l1, l2] = novos.map((i) => banco.find((b) => b.id === i.id));
    igual(`${l1.tags} ${l1.notas} ${l1.categoria} ${l1.etapa}`, "itzy novo album DISPONIVEL", "L1");
    igual(`${l2.valor} ${l2.naVitrine} ${l2.etapa}`, "12.5 false RESERVADO", "L2");
    const ids = novos.map((i) => i.id);
    await c.gom.post("/api/banco-itens/em-massa", { ids, acao: "EXCLUIR" });
  });
  await passo("vários itens de uma vez: valor, categoria, tags, tirar e excluir", async () => {
    const { id } = await c.gom.post("/api/cegs", {
      nome: "em massa",
      origem: "NACIONAL",
      prazo: "2099-12-31",
      status: "ABERTA",
      itens: ["M1", "M2", "M3", "M4"].map((codigo) => ({ codigo, nome: codigo, valor: 10 })),
      agenda: { abreEm: new Date(Date.now() - 60_000).toISOString(), avisoMinutos: 0 },
    });
    const daCeg = async () =>
      (await c.gom.get("/api/claims")).itens
        .filter((i) => i.cegId === id)
        .sort((a, b) => a.codigo.localeCompare(b.codigo));
    const banco = async (b) => (await c.gom.get("/api/banco-itens")).find((x) => x.id === b);
    const itens = await daCeg();
    const [m1, m2, m3, m4] = itens.map((i) => i.bancoId);
    const massa = (dados, esperado) => c.gom.post("/api/banco-itens/em-massa", dados, esperado);
    const todos = { ids: [m1, m2, m3, m4], cegId: id };
    await c.j2.post(`/api/cegs/${id}/claims`, { itemId: itens[0].id });

    igual((await massa({ ...todos, acao: "VALOR", valor: 25.5 })).feitos, 4, "valores mudados");
    igual((await daCeg()).map((i) => i.valor).join(), "25.5,25.5,25.5,25.5", "valor na CEG");
    igual((await banco(m2)).valor, 10, "valor base depois de mudar na CEG");
    await massa({ ids: [m2], acao: "VALOR", valor: 12 });
    igual((await banco(m2)).valor, 12, "valor base");
    igual((await daCeg())[1].valor, 25.5, "valor na CEG depois de mudar o base");
    await massa({ ...todos, acao: "CATEGORIA", categoria: "album" });
    igual((await banco(m3)).categoria, "album", "categoria");
    await massa({ ids: [m3], acao: "CATEGORIA", categoria: null });
    igual((await banco(m3)).categoria, undefined, "sem categoria");
    await massa({ ids: [m3], acao: "TAGS", tags: ["ITZY"] });
    await massa({ ...todos, acao: "TAGS", tags: ["itzy", "Yeji"] });
    igual((await banco(m3)).tags.join(), "itzy,yeji", "tags somadas");
    igual((await banco(m4)).tags.join(), "itzy,yeji", "tags novas");

    // O item com claim fica de fora, e o resto muda
    const tirou = await massa({ ids: [m1, m2], cegId: id, acao: "TIRAR" });
    igual(tirou.feitos, 1, "itens tirados");
    igual(tirou.ignorados.map((i) => i.codigo + i.motivo).join(), "#M1tem claim", "ignorados");
    igual((await daCeg()).map((i) => i.codigo).join(), "M1,M3,M4", "itens que ficaram");
    igual((await banco(m2)).etapa, "DISPONIVEL", "status do item tirado");
    await massa({ ids: [m1], acao: "EXCLUIR" }, 409);
    await massa({ ids: [m2], cegId: id, acao: "VALOR", valor: 5 }, 404); // não é mais desta CEG
    igual((await massa({ ids: [m1, m2, m3], acao: "EXCLUIR" })).feitos, 2, "itens excluídos");
    igual((await daCeg()).map((i) => i.codigo).join(), "M1,M4", "itens depois de excluir");
    igual(await banco(m3), undefined, "item excluído no banco");

    await massa({ ids: [], acao: "TIRAR" }, 400);
    await massa({ ids: [m4], acao: "VALOR", valor: 0 }, 400);
    await massa({ ids: [m4], acao: "PAGAR" }, 400);
    await c.j1.post("/api/banco-itens/em-massa", { ids: [m4], acao: "EXCLUIR" }, 403);
    const outra = await entrar("sakura@exemplo.com", "knodori123");
    await outra.post("/api/banco-itens/em-massa", { ids: [m4], acao: "EXCLUIR" }, 404);
    await outra.api("DELETE", `/api/cegs/${id}`, undefined, 404);
    f.cegExcluir = { id, item: itens[0].id, m1, m4 };
  });
  await passo("excluir CEG: nunca com compra, fila avisada e destino dos itens", async () => {
    const { id, item, m1, m4 } = f.cegExcluir;
    const existe = async (ceg) => (await c.gom.get("/api/cegs")).some((x) => x.id === ceg);
    const noBanco = async (b) => (await c.gom.get("/api/banco-itens")).some((x) => x.id === b);
    await c.j1.api("DELETE", `/api/cegs/${id}`, undefined, 403);
    // A fila é cancelada com aviso, e os itens voltam para o banco, disponíveis
    await c.gom.api("PATCH", `/api/cegs/${id}`, { status: "FECHADA" });
    await c.gom.api("DELETE", `/api/cegs/${id}?itens=BANCO`);
    igual(await existe(id), false, "CEG excluída na lista");
    igual((await noBanco(m1)) && (await noBanco(m4)), true, "itens de volta ao banco");
    const { etapa } = (await c.gom.get("/api/banco-itens")).find((x) => x.id === m1);
    igual(etapa, "DISPONIVEL", "status de quem voltou de uma CEG fechada");
    exigir(
      (await c.j2.get("/api/notificacoes")).some((n) => /em massa foi cancelada/.test(n.title)),
      "quem estava na fila não foi avisado",
    );
    igual(
      (await c.j2.get("/api/claims")).itens.some((i) => i.id === item),
      false,
      "item na sala",
    );

    // Com claim confirmado, não; os itens podem ir junto quando ninguém comprou
    const nova = await c.gom.post("/api/cegs", {
      nome: "com compra",
      origem: "NACIONAL",
      prazo: "2099-12-31",
      status: "ABERTA",
      agenda: { abreEm: new Date(Date.now() - 60_000).toISOString(), avisoMinutos: 0 },
      itens: [{ codigo: "X1", nome: "x", valor: 10 }],
    });
    const x = (await c.gom.get("/api/claims")).itens.find((i) => i.cegId === nova.id);
    await c.gom.api("POST", `/api/itens/${x.id}/para-mim`);
    await c.gom.api("DELETE", `/api/cegs/${nova.id}?itens=EXCLUIR`, undefined, 409);
    await c.gom.api("DELETE", `/api/itens/${x.id}/para-mim`);
    await c.gom.api("DELETE", `/api/cegs/${nova.id}?itens=EXCLUIR`);
    igual(await existe(nova.id), false, "segunda CEG na lista");
    igual(await noBanco(x.bancoId), false, "item excluído junto");
    await c.gom.post("/api/banco-itens/em-massa", { ids: [m1, m4], acao: "EXCLUIR" });
  });
  await passo("item avulso: do claim na vitrine ao feedback", async () => {
    const avulso = { nome: "Avulso", valor: 15 };
    const { id } = await c.gom.post("/api/banco-itens", avulso);
    const etapa = (e, esperado) =>
      c.gom.api("PATCH", `/api/banco-itens/${id}`, { ...avulso, etapa: e }, esperado);
    const aVenda = async () =>
      (await c.j2.get("/api/vitrine/avulsos")).find((i) => i.id === id)?.etapa;
    igual(await aVenda(), "DISPONIVEL", "status inicial do avulso");
    await etapa("ABERTA", 400); // aberta e fechada são só de CEG
    await etapa("FECHADA", 400);
    for (const e of ["TRANSITO_WH", "CHEGOU_WH", "TRANSITO_BR", "CHEGOU_BR", "ENVIOS"]) {
      await etapa(e);
      igual(await aVenda(), e, "status do avulso na vitrine");
    }
    // Finalizado, sai da vitrine; reservado pela equipe, fica lá sem aceitar claim
    await etapa("FINALIZADA");
    igual(await aVenda(), undefined, "avulso finalizado na vitrine");
    await c.j2.post(`/api/vitrine/avulsos/${id}/claims`, {}, 409);
    await etapa("RESERVADO");
    igual(await aVenda(), "RESERVADO", "avulso reservado na vitrine");
    await c.j2.post(`/api/vitrine/avulsos/${id}/claims`, {}, 409);
    await etapa("DISPONIVEL");
    await c.j2.post(`/api/vitrine/avulsos/${id}/claims`);
    igual(await aVenda(), "RESERVADO", "avulso com claim na fila");
    // Salvar com o "reservado" que veio do claim não vira reserva da equipe
    await etapa("RESERVADO");
    const dados = await c.gom.get("/api/claims");
    const item = dados.itens.find((i) => i.bancoId === id).id;
    await c.gom.post(`/api/claims/${dados.claims.find((x) => x.itemId === item).id}/confirmar`);
    const naVitrine = async (quem) =>
      (await quem.get("/api/vitrine/avulsos")).find((i) => i.id === id);
    const v = await naVitrine(c.j2);
    igual(`${v.etapa} ${v.aceitaClaim} ${v.meu}`, "RESERVADO false true", "avulso confirmado");
    await c.j2.post(`/api/comprovantes/CEG_ITEM/${item}`, formulario());
    const pagar = (pagamento) => c.gom.post(`/api/itens/${item}/pagamento`, { pagamento });
    const doBanco = async () =>
      (await c.gom.get("/api/banco-itens")).find((i) => i.id === id).etapa;
    await pagar("PAGO");
    igual(await naVitrine(c.j2), undefined, "avulso pago na vitrine");
    igual(await doBanco(), "CHEGOU_GOM", "status do avulso pago");
    await etapa("DISPONIVEL", 409);
    await pagar("PENDENTE");
    igual(await doBanco(), "RESERVADO", "status depois de desfazer o pagamento");
    await pagar("PAGO");
    await etapa("TRANSITO_GOM");
    const pedido = { itens: [{ origem: "CLAIM", refId: item }], endereco: ENDERECO };
    const pronto = async () =>
      (await c.j2.get("/api/envios")).prontos.some((i) => i.refId === item);
    igual(await pronto(), false, "avulso a caminho pronto para envio");
    await c.j2.post("/api/envios", pedido, 409);
    await etapa("CHEGOU_GOM");
    igual(await pronto(), true, "avulso com a GOM pronto para envio");
    exigir(
      (await c.j2.get("/api/notificacoes")).some((n) => /Avulso chegou/.test(n.title)),
      "faltou o aviso do status do avulso",
    );
    const envio = `/api/envios/${(await c.j2.post("/api/envios", pedido)).id}`;
    const feedback = () => formulario({ origem: "CLAIM", refId: item, nota: 4 }, 0);
    await c.gom.post(`${envio}/embalar`);
    await c.gom.post(`${envio}/opcoes-de-frete`);

    // Sem valor, o frete é cobrado mas não entra em nenhuma soma
    const devedor = (await c.gom.get("/api/devedores")).find((d) => d.joinerId === c.j2.id);
    igual(devedor.total, 0, "total de quem só deve o frete nacional");
    // A cobrança usa uma conta dos exemplos: há um limite por minuto para cada joiner
    const gom = await entrar("gom@knodori.app", "knodori123");
    const ana = await entrar("ana@exemplo.com", "knodori123");
    const { joinerId } = (await gom.get("/api/devedores")).find((d) => d.username === "@bunbun");
    await gom.post("/api/cobrancas", { joinerId, debitoIds: ["envio:env_e1"], mensagem: "oi" });
    exigir(
      (await ana.get("/api/notificacoes")).some((n) => /\(frete combinado\)/.test(n.message)),
      "a cobrança do frete saiu com valor",
    );

    await c.gom.post(`${envio}/retirada`, {}, 404);
    await c.gom.post(`${envio}/postar`, { rastreio: "AA123456785BR" }, 409);
    await c.j2.post(`/api/comprovantes/ENVIO/${envio.split("/").at(-1)}`, formulario());
    await c.gom.post(`${envio}/pagamento`);
    await c.gom.post(`${envio}/postar`, { rastreio: "AA123456785BR" });
    await c.j2.post("/api/feedbacks", feedback(), 409);
    await c.gom.post(`${envio}/entregue`);
    await c.j2.api(
      "DELETE",
      `/api/feedbacks/${(await c.j2.post("/api/feedbacks", feedback())).id}`,
    );
  });
  await passo("fotos do item: várias, sem metadados, no avulso e na CEG", async () => {
    const { id } = await c.gom.post("/api/banco-itens", { nome: "Com foto", valor: 15 });
    const enviar = (conta, lista, esperado, item = id) => {
      const form = formulario({}, 0);
      for (const b of lista) form.append("arquivo", new Blob([b]), "foto.jpg");
      return conta.post(`/api/banco-itens/${item}/fotos`, form, esperado);
    };
    const naVitrine = async () =>
      (await c.j2.get("/api/vitrine/avulsos")).find((i) => i.id === id)?.fotos;
    const anak = await entrar("anak@exemplo.com", "knodori123");
    const sakura = await entrar("sakura@exemplo.com", "knodori123");
    igual(await naVitrine(), undefined, "fotos antes de incluir");
    await enviar(c.gom, [], 400);
    await enviar(c.gom, [Buffer.from("<svg onload=alert(1)>")], 400);
    await enviar(c.gom, [Buffer.concat([PNG, Buffer.alloc(4 * 1024 * 1024)])], 413);
    await enviar(c.j2, [PNG], 403);
    await enviar(sakura, [PNG], 404);
    await enviar(c.gom, [JPEG_COM_GPS, PNG]);
    for (let n = 0; n < 2; n++) await enviar(c.gom, Array(5).fill(PNG)); // sem limite no total
    const fotos = await naVitrine();
    igual(fotos.length, 12, "fotos do avulso");
    const lida = Buffer.from(await c.j2.get(fotos[0].url));
    exigir(lida.length > 200 && !lida.includes("SEGREDOPHONE"), "a foto ainda tem os metadados");
    await anak.get(fotos[0].url, 404);
    await sakura.get(fotos[0].url, 404);
    await c.j2.api("DELETE", fotos[1].url, undefined, 403);
    await sakura.api("DELETE", fotos[1].url, undefined, 404);
    await c.gom.api("DELETE", fotos[1].url);
    await c.gom.get(fotos[1].url, 404);
    igual((await naVitrine()).length, 11, "fotos depois de excluir");

    // Avulso pago: só a equipe e quem ficou com ele veem
    await c.j2.post(`/api/vitrine/avulsos/${id}/claims`);
    const dados = await c.gom.get("/api/claims");
    const item = dados.itens.find((i) => i.bancoId === id).id;
    await c.gom.post(`/api/claims/${dados.claims.find((x) => x.itemId === item).id}/confirmar`);
    const doClaim = async (conta) =>
      (await conta.get("/api/claims")).itens.find((i) => i.id === item)?.fotos;
    igual((await doClaim(c.j2)).length, 11, "fotos do claim");
    igual(await doClaim(c.j1), undefined, "fotos do avulso de outra pessoa");
    await c.j1.get(fotos[0].url); // reservado, continua na vitrine até o pagamento
    await c.j2.post(`/api/comprovantes/CEG_ITEM/${item}`, formulario());
    await c.gom.post(`/api/itens/${item}/pagamento`, { pagamento: "PAGO" });
    await c.j1.get(fotos[0].url, 404);
    await c.j2.get(fotos[0].url);

    // As fotos vão com o item para a CEG, e toda a comunidade vê
    const b = await c.gom.post("/api/banco-itens", { nome: "Foto em CEG", valor: 15 });
    await enviar(c.gom, [PNG, PNG], 201, b.id);
    const vinculo = [{ bancoId: b.id, codigo: "FT1", valor: 15 }];
    await c.gom.post(`/api/cegs/${f.cegVazia}/itens-do-banco`, vinculo);
    const naCeg = async (conta) =>
      (await conta.get("/api/claims")).itens.find(
        (i) => i.cegId === f.cegVazia && i.codigo === "FT1",
      ).fotos;
    const daCeg = await naCeg(c.j2);
    igual(daCeg.length, 2, "fotos do item na CEG");
    await c.j2.get(daCeg[0].url);
    await anak.get(daCeg[0].url, 404);
    // Item criado direto na CEG também recebe fotos
    const novo = await c.gom.post(`/api/cegs/${f.cegVazia}/itens`, {
      codigo: "FT2",
      nome: "Novo com foto",
      valor: 9,
    });
    await enviar(c.gom, [PNG], 201, novo.bancoId);
    // Excluir o item leva as fotos
    await c.gom.post("/api/banco-itens/em-massa", {
      ids: [b.id, novo.bancoId],
      cegId: f.cegVazia,
      acao: "EXCLUIR",
    });
    await c.gom.get(daCeg[0].url, 404);
  });
  await passo("grupo: a cor e o par do item, no banco, na CEG, em massa e na vitrine", async () => {
    const azul = { cor: "AZUL", saiCom: ["VERDE"] };
    const noBanco = async (id) =>
      JSON.stringify((await c.gom.get("/api/banco-itens")).find((i) => i.id === id)?.grupo ?? null);
    await c.gom.post(
      "/api/banco-itens/em-lote",
      [
        {
          nome: "Grupo A",
          valor: 10,
          naVitrine: true,
          grupo: { cor: "AZUL", saiCom: ["VERDE", "AZUL", "VERDE"] },
        },
        { nome: "Grupo B", valor: 10, naVitrine: true },
      ],
      201,
    );
    const achar = async (nome) =>
      (await c.gom.get("/api/banco-itens")).find((i) => i.nome === nome).id;
    const [a, b] = [await achar("Grupo A"), await achar("Grupo B")];
    igual(await noBanco(a), JSON.stringify(azul), "sem repetir nem a própria cor");
    igual(await noBanco(b), "null", "sem grupo");
    const avulsos = await c.j1.get("/api/vitrine/avulsos");
    igual(
      JSON.stringify(avulsos.find((i) => i.id === a)?.grupo),
      JSON.stringify(azul),
      "na vitrine",
    );

    const editar = (corpo, esperado) =>
      c.gom.api(
        "PATCH",
        `/api/banco-itens/${a}`,
        { nome: "Grupo A", valor: 10, naVitrine: true, ...corpo },
        esperado,
      );
    await editar({});
    igual(await noBanco(a), JSON.stringify(azul), "ausente, fica");
    await editar({ grupo: { cor: "BRANCO", saiCom: [] } }, 400);
    await editar({ grupo: null });
    igual(await noBanco(a), "null", "null tira");

    const massa = (grupo, esperado) =>
      c.gom.post("/api/banco-itens/em-massa", { ids: [a, b], acao: "GRUPO", grupo }, esperado);
    await massa({ cor: "ROSA", saiCom: ["LILAS"] }, 400);
    await massa(azul);
    igual(await noBanco(b), JSON.stringify(azul), "em massa");
    await massa(null);
    igual(await noBanco(a), "null", "em massa, sem grupo");
    await c.gom.post("/api/banco-itens/em-massa", { ids: [a, b], acao: "EXCLUIR" });
  });

  await passo("desconto: o valor cobrado cai, e o de antes aparece na vitrine", async () => {
    const criar = async (nome, valor, extra = {}) =>
      (await c.gom.post("/api/banco-itens", { nome, valor, ...extra })).id;
    const [a, b2] = [await criar("Sale A", 40), await criar("Sale B", 9.99, { desconto: 50 })];
    const ver = async (id) => {
      const i = (await c.j2.get("/api/vitrine/avulsos")).find((x) => x.id === id);
      return [i.valor, i.valorCheio];
    };
    const massa = (corpo, esperado) => c.gom.post("/api/banco-itens/em-massa", corpo, esperado);
    igual(JSON.stringify(await ver(a)), "[40,null]", "sem desconto");
    igual(JSON.stringify(await ver(b2)), "[5,9.99]", "desconto no cadastro");
    for (const desconto of [-1, 100, 1.5]) {
      await massa({ ids: [a], acao: "DESCONTO", desconto }, 400);
    }
    await massa({ ids: [a, b2], acao: "DESCONTO", desconto: 20 });
    igual(JSON.stringify(await ver(a)), "[32,40]", "desconto em massa");
    await massa({ ids: [a, b2], acao: "DESCONTO", desconto: 25 });
    igual(JSON.stringify(await ver(a)), "[30,40]", "o desconto conta sobre o valor cheio");
    igual(JSON.stringify(await ver(b2)), "[7.49,9.99]", "arredondamento");
    // Editar outra coisa mantém o desconto; valor novo sem desconto tira
    await c.gom.api("PATCH", `/api/banco-itens/${a}`, { nome: "Sale A2", valor: 40, desconto: 25 });
    igual(JSON.stringify(await ver(a)), "[30,40]", "edição com o mesmo desconto");
    await c.gom.api("PATCH", `/api/banco-itens/${a}`, { nome: "Sale A2", valor: 30 });
    igual(JSON.stringify(await ver(a)), "[30,40]", "edição sem falar do desconto");
    await massa({ ids: [b2], acao: "VALOR", valor: 12 });
    igual(JSON.stringify(await ver(b2)), "[12,null]", "valor novo tira o desconto");

    // Na CEG: o desconto vai junto pelo mesmo valor, e muda só nela
    const cegId = f.cegVazia;
    await c.gom.post(`/api/cegs/${cegId}/itens-do-banco`, [
      { bancoId: a, codigo: "SA1", valor: 30 },
      { bancoId: b2, codigo: "SA2", valor: 12 },
    ]);
    const naCeg = async (codigo) => {
      const i = (await c.j2.get("/api/claims")).itens.find(
        (x) => x.cegId === cegId && x.codigo === codigo,
      );
      return JSON.stringify([i.valor, i.valorCheio]);
    };
    igual(await naCeg("SA1"), "[30,40]", "desconto levado para a CEG");
    await massa({ ids: [a, b2], cegId, acao: "DESCONTO", desconto: 50 });
    igual(await naCeg("SA1"), "[20,40]", "desconto na CEG");
    igual(await naCeg("SA2"), "[6,12]", "desconto na CEG");
    const doBanco = (await c.gom.get("/api/banco-itens")).find((x) => x.id === a);
    igual(doBanco.valor, 30, "o banco não muda com a CEG");
    await massa({ ids: [a, b2], cegId, acao: "DESCONTO", desconto: 0 });
    igual(await naCeg("SA1"), "[40,null]", "desconto tirado");
    await massa({ ids: [a, b2], cegId, acao: "EXCLUIR" });

    // Com claim o valor do avulso não muda, e a cobrança é a do valor com desconto
    const d = await criar("Sale cobrado", 100, { desconto: 30 });
    await c.j2.post(`/api/vitrine/avulsos/${d}/claims`);
    await massa({ ids: [d], acao: "DESCONTO", desconto: 0 }, 409);
    const dados = await c.gom.get("/api/claims");
    const item = dados.itens.find((i) => i.bancoId === d).id;
    await c.gom.post(`/api/claims/${dados.claims.find((x) => x.itemId === item).id}/confirmar`);
    const conta = await c.j2.post("/api/pagamentos", { itens: [item] });
    igual(conta.totalCents, 7000, "cobrança com desconto");
  });
  await passo("imagens da CEG: várias, sem metadados, e só a comunidade vê", async () => {
    const url = `/api/cegs/${f.cegVazia}/imagens`;
    const enviar = (conta, lista, esperado) => {
      const form = formulario({}, 0);
      for (const b of lista) form.append("arquivo", new Blob([b]), "ceg.jpg");
      return conta.post(url, form, esperado);
    };
    const da = async (conta) =>
      (await conta.get("/api/cegs")).find((x) => x.id === f.cegVazia).imagens;
    igual(await da(c.gom), undefined, "imagens antes de incluir");
    await enviar(c.gom, [], 400);
    await enviar(c.j2, [PNG], 403);
    await enviar(c.gom, [Buffer.from("<svg onload=alert(1)>")], 400);
    await enviar(await entrar("sakura@exemplo.com", "knodori123"), [PNG], 404);
    await enviar(c.gom, [JPEG_COM_GPS, PNG]);
    await enviar(c.gom, Array(6).fill(PNG), 400);
    for (let n = 0; n < 2; n++) await enviar(c.gom, Array(5).fill(PNG)); // sem limite no total
    const imagens = await da(c.j2);
    igual(imagens.length, 12, "imagens na CEG");
    const lida = Buffer.from(await c.j2.get(imagens[0].url));
    exigir(lida.length > 200 && !lida.includes("SEGREDOPHONE"), "a imagem ainda tem os metadados");
    await (await entrar("anak@exemplo.com", "knodori123")).get(imagens[0].url, 404);
    await c.j2.api("DELETE", imagens[0].url, undefined, 403);
    await c.gom.api("DELETE", imagens[0].url);
    await c.gom.get(imagens[0].url, 404);
    igual((await da(c.gom)).length, 11, "imagens depois de excluir");
  });
  await passo("logo da comunidade: só a dona muda, e aparece na sessão e nos avisos", async () => {
    const url = "/api/comunidade/logo";
    const enviar = (conta, b, esperado) => {
      const form = formulario({}, 0);
      if (b) form.append("arquivo", new Blob([b]), "logo.jpg");
      return conta.post(url, form, esperado);
    };
    const daSessao = async (conta) => (await conta.get("/api/auth/me")).user.comunidadeLogo;
    igual(await daSessao(c.j1), undefined, "logo antes de definir");
    await enviar(c.j1, PNG, 403);
    await enviar(c.gom, null, 400);
    await enviar(c.gom, Buffer.from("<svg onload=alert(1)>"), 400);
    const { logoUrl: primeira } = await enviar(c.gom, JPEG_COM_GPS);
    igual(await daSessao(c.j1), primeira, "logo na sessão da joiner");
    const aberta = await fetch(new URL(primeira, base));
    igual(aberta.status, 200, "logo sem sessão (ícone do push)");
    const lida = Buffer.from(await aberta.arrayBuffer());
    exigir(lida.length > 200 && !lida.includes("SEGREDOPHONE"), "a logo ainda tem os metadados");
    const { logoUrl } = await enviar(c.gom, PNG);
    igual((await fetch(new URL(primeira, base))).status, 404, "logo trocada");
    igual((await fetch(new URL("/api/logos/log_nada", base))).status, 404, "logo que não existe");
    igual((await c.gom.get("/api/comunidade")).comunidade.logoUrl, logoUrl, "logo nos ajustes");
    const minha = (await c.j1.get("/api/minhas-comunidades")).find((x) => x.ativa);
    igual(minha.logoUrl, logoUrl, "logo no menu da foto");
    const avisos = await c.j1.get("/api/notificacoes");
    exigir(
      avisos.some((n) => n.logoUrl === logoUrl),
      "avisos sem a logo",
    );
    await c.j1.api("DELETE", url, undefined, 403);
    await c.gom.api("DELETE", url);
    igual(await daSessao(c.gom), undefined, "logo depois de tirar");
  });
  await passo(
    "pagar vários itens de uma vez: Pix com o valor, cartão e um comprovante",
    async () => {
      const nova = await c.gom.post("/api/cegs", {
        ...{ nome: "pagamento junto", prazo: "2099-12-31", origem: "NACIONAL", status: "ABERTA" },
        itens: [1, 2, 3].map((n) => ({ codigo: `P${n}`, nome: `Peca ${n}`, valor: 10.1 * n })),
        agenda: { abreEm: new Date(Date.now() - 60_000).toISOString(), avisoMinutos: 0 },
      });
      const lista = (await c.gom.get("/api/claims")).itens.filter((i) => i.cegId === nova.id);
      igual(lista.length, 3, "itens da CEG");
      const ids = lista.map((i) => i.id);
      await c.j1.post(`/api/cegs/${nova.id}/mensagens`, {
        envioId: crypto.randomUUID(),
        texto: "P1 P2 P3",
      });
      for (const k of (await c.gom.get("/api/claims")).claims.filter((x) => x.cegId === nova.id)) {
        await c.gom.post(`/api/claims/${k.id}/confirmar`);
      }
      const sem = await c.j1.post("/api/pagamentos", { itens: ids });
      exigir(!sem.pix && !sem.whatsapp, "sem chave cadastrada não pode haver Pix");
      const pix = {
        tipo: "EMAIL",
        chave: "Loja@Teste.invalid",
        nome: "José da Conceição",
        cidade: "São Paulo",
      };
      const receber = (d, st) => c.gom.api("PUT", "/api/comunidade/recebimento", d, st);
      await receber({ pix: { ...pix, tipo: "CPF", chave: "111.111.111-11" }, whatsapp: "" }, 400);
      await receber({ pix, whatsapp: "123" }, 400);
      await receber({ pix, whatsapp: "(11) 98765-4321" });
      const p = await c.j1.post("/api/pagamentos", { itens: ids });
      igual(p.totalCents, 6060, "total somado pelo servidor");
      igual(p.whatsapp, "5511987654321", "WhatsApp da equipe");
      exigir(p.pix.codigo.includes("540560.60"), `código sem o valor: ${p.pix.codigo}`);
      exigir(p.pix.codigo.includes("5917Jose da Conceicao6009Sao Paulo"), p.pix.codigo);
      exigir(p.cartao.length === 7 && p.cartao[2].totalCents === 6741, "parcelas do cartão");
      exigir(!JSON.stringify(p).includes("taxa"), "a taxa do cartão não pode sair do servidor");
      await c.j2.post("/api/pagamentos", { itens: ids }, 409);
      await c.j2.post(
        "/api/pagamentos/comprovante",
        formulario({ itens: JSON.stringify(ids) }),
        409,
      );
      const dois = JSON.stringify(ids.slice(0, 2));
      const cliques = await Promise.all(
        [1, 2].map(() =>
          c.j1.post("/api/pagamentos/comprovante", formulario({ itens: dois })).then(
            () => 1,
            () => 0,
          ),
        ),
      );
      igual(cliques[0] + cliques[1], 1, "comprovantes aceitos em dois cliques");
      const depois = (await c.gom.get("/api/claims")).itens.filter((i) => i.cegId === nova.id);
      igual(depois.map((i) => i.comprovantes?.length ?? 0).join(), "1,1,0", "comprovante por item");
      for (const i of depois.slice(0, 2)) {
        const arquivo = Buffer.from(await c.gom.get(i.comprovantes[0].url));
        exigir(arquivo.equals(PNG), "o mesmo arquivo abre em cada item");
        await c.gom.post(`/api/itens/${i.id}/pagamento`, { pagamento: "PAGO" });
      }
      await c.j1.post("/api/pagamentos", { itens: ids }, 409);
      igual(
        (await c.j1.post("/api/pagamentos", { itens: [ids[2]] })).totalCents,
        3030,
        "o que falta",
      );
      // Sem dívida nem item pago por entregar: a exclusão da conta é testada no fim
      for (const [n, id] of ids.entries()) {
        if (n < 2) await c.gom.post(`/api/itens/${id}/pagamento`, { pagamento: "PENDENTE" });
        const { codigo, nome, valor } = lista[n];
        await c.gom.api("PATCH", `/api/itens/${id}`, { codigo, nome, valor, abandonado: true });
      }
    },
  );
  await passo("item de claim: pagar pelo financeiro e repassar", async () => {
    const { id: banco } = await c.gom.post("/api/banco-itens", { nome: "Repassado", valor: 22.5 });
    await c.j1.post(`/api/vitrine/avulsos/${banco}/claims`);
    const dados = await c.gom.get("/api/claims");
    const refId = dados.itens.find((i) => i.bancoId === banco).id;
    await c.gom.post(`/api/claims/${dados.claims.find((x) => x.itemId === refId).id}/confirmar`);

    const pendencia = async () =>
      (await c.j1.get("/api/extrato")).pendencias.find((p) => p.pagar.refId === refId);
    igual((await pendencia()).comprovantes.length, 0, "comprovantes antes de pagar");
    const repasse = (conta, destino, esperado) =>
      conta.post(
        "/api/repasses",
        formulario({ origem: "CLAIM", refId, destinatarioId: destino.id }),
        esperado,
      );
    await repasse(c.j1, c.j2, 409);
    const { contexto } = (await pendencia()).pagar;
    await c.j1.post(`/api/comprovantes/${contexto}/${refId}`, formulario());
    igual((await pendencia()).comprovantes.length, 1, "comprovante em conferência");
    await repasse(c.j1, c.j2, 409);
    await c.gom.post(`/api/itens/${refId}/pagamento`, { pagamento: "PAGO" });
    igual(await pendencia(), undefined, "pendência depois de conferida");

    const pronto = async (conta) =>
      (await conta.get("/api/envios")).prontos.some((i) => i.refId === refId);
    const envio = { itens: [{ origem: "CLAIM", refId }], endereco: ENDERECO };
    exigir(await pronto(c.j1), "item pago não ficou pronto para envio");
    await repasse(c.j2, c.j1, 404);
    await repasse(c.j1, c.j1, 400);
    await repasse(c.j1, c.admin, 404);
    // Quem é da equipe recebe repasse como qualquer joiner
    await c.j1.get(`/api/joiners/${c.gom.username.slice(1)}`);
    const paraGom = await repasse(c.j1, c.gom);
    await c.gom.post(`/api/repasses/${paraGom.id}/recusar`, { motivo: "teste com a equipe" });
    const pedidos = await Promise.allSettled([repasse(c.j1, c.j2), repasse(c.j1, c.j2)]);
    igual(pedidos.filter((x) => x.status === "fulfilled").length, 1, "repasses pedidos juntos");
    exigir(!(await pronto(c.j1)), "item com repasse pendente continuou pronto para envio");
    await c.j1.post("/api/envios", envio, 409);
    await c.gom.post(`/api/itens/${refId}/pagamento`, { pagamento: "PENDENTE" }, 409);

    // Recusado ou cancelado, o item volta a ficar livre com quem pediu
    const pendente = async () =>
      (await c.gom.get("/api/repasses")).find((r) => r.refId === refId && r.status === "PENDENTE");
    const { id: um } = await pendente();
    await c.j2.post(`/api/repasses/${um}/cancelar`, {}, 404);
    await c.j1.post(`/api/repasses/${um}/recusar`, { motivo: "não quero" }, 403);
    await c.gom.post(`/api/repasses/${um}/recusar`, { motivo: "" }, 400);
    await c.gom.post(`/api/repasses/${um}/recusar`, { motivo: "comprovante ilegível" });
    await c.j1.post(`/api/repasses/${um}/cancelar`, {}, 409);
    await c.gom.post(`/api/repasses/${um}/confirmar`, {}, 409);
    exigir(await pronto(c.j1), "item com repasse recusado não ficou livre");
    await repasse(c.j1, c.j2);
    const { id: dois } = await pendente();
    const disputa = await Promise.allSettled([
      c.j1.post(`/api/repasses/${dois}/cancelar`),
      c.gom.post(`/api/repasses/${dois}/recusar`, { motivo: "ao mesmo tempo" }),
    ]);
    igual(disputa.filter((x) => x.status === "fulfilled").length, 1, "decisões aceitas");
    exigir(await pronto(c.j1), "item com repasse cancelado não ficou livre");
    await repasse(c.j1, c.j2);

    const { id } = await pendente();
    await c.j2.post(`/api/repasses/${id}/confirmar`, {}, 403);
    const cliques = await Promise.allSettled(
      [1, 2].map(() => c.gom.post(`/api/repasses/${id}/confirmar`)),
    );
    igual(cliques.filter((x) => x.status === "fulfilled").length, 1, "confirmações aceitas");
    exigir((await pronto(c.j2)) && !(await pronto(c.j1)), "o item não mudou de dono");
    const doDestino = await c.j2.get("/api/claims");
    const item = doDestino.itens.find((i) => i.id === refId);
    igual(item.pagamento, "PAGO", "pagamento depois do repasse");
    igual(item.comprovantes, undefined, "quem recebeu vê o comprovante de quem repassou");
    igual(
      doDestino.claims.find((x) => x.id === item.claimId).joinerId,
      c.j2.id,
      "dono do claim depois do repasse",
    );
    await repasse(c.j1, c.j2, 404);
  });
}

async function bancoDeItens() {
  await passo("banco de itens: cadastrar, atrelar, tirar e excluir", async () => {
    const item = await c.gom.post("/api/banco-itens", { nome: "PC banco", valor: 30 });
    exigir(/^ITM-\d{4}$/.test(item.codigo), `código do item: ${item.codigo}`);
    await c.gom.api("PATCH", `/api/banco-itens/${item.id}`, { nome: "PC banco 2", valor: 31 });
    const { id } = await c.gom.post("/api/cegs", {
      nome: "CEG banco",
      prazo: "2099-12-31",
      origem: "INTER",
      pais: "KR",
      status: "ABERTA",
    });
    const vinculo = [{ bancoId: item.id, codigo: "B1", valor: 35 }];
    await c.gom.post(`/api/cegs/${id}/itens-do-banco`, vinculo);
    await c.gom.api("DELETE", `/api/banco-itens/${item.id}`, undefined, 409);
    await c.gom.api("PUT", `/api/cegs/${id}/agenda`, {
      abreEm: new Date(Date.now() + 5 * 60_000).toISOString(),
      avisoMinutos: 15,
    });
    const noCeg = (await c.gom.get("/api/claims")).itens.find((i) => i.bancoId === item.id);
    await c.gom.api("DELETE", `/api/itens/${noCeg.id}`);
    await c.gom.api("DELETE", `/api/banco-itens/${item.id}`);
    exigir(
      !(await c.gom.get("/api/banco-itens")).some((i) => i.id === item.id),
      "o item excluído continua no banco",
    );
  });
}

async function mensagens() {
  await passo("conversa com imagem, leitura e privacidade", async () => {
    await c.j1.post(`/api/conversas/${c.comunidade}/mensagens`, formulario({ texto: "oi, GOM" }));
    const [conversa] = await c.gom.get("/api/conversas");
    igual(conversa.naoLidas, 1, "não lidas da GOM");
    const [m] = await c.gom.get(`/api/conversas/${c.j1.id}/mensagens`);
    await c.gom.get(m.imagens[0]);
    await c.j2.get(m.imagens[0], 404);
    await c.gom.post(`/api/conversas/${c.j1.id}/lidas`, { ate: m.data });
    igual((await c.gom.get("/api/conversas"))[0].naoLidas, 0, "não lidas após ler");
    await c.gom.post(`/api/conversas/${c.j1.id}/mensagens`, formulario({ texto: "oi!" }, 0));
    igual((await c.j1.get("/api/conversas"))[0].naoLidas, 1, "não lidas da joiner");
    const resposta = (await c.j1.get(`/api/conversas/${c.comunidade}/mensagens`)).at(-1);
    igual(resposta.enviadoPor?.id, c.gom.id, "quem respondeu aparece para a joiner");
    // Quem escreveu descobre a leitura mesmo pedindo só o que é novo
    const depois = "?desde=2999-01-01T00:00:00.000Z";
    const doGom = `/api/conversas/${c.j1.id}/mensagens${depois}`;
    igual((await c.gom.get(doGom)).length, 0, "nada lido ainda");
    await c.j1.post(`/api/conversas/${c.comunidade}/lidas`, { ate: resposta.data });
    const [lidaPelaJoiner] = await c.gom.get(doGom);
    igual(
      `${lidaPelaJoiner?.id} ${lidaPelaJoiner?.lida}`,
      `${resposta.id} true`,
      "lida pela joiner",
    );
    const daGom = (await c.gom.get(`/api/conversas/${c.j1.id}/mensagens`)).at(-1);
    igual(daGom.enviadoPor, undefined, "a própria pessoa não se vê assinada");
  });
  await passo("suporte: cada conta fala com a administração, e só com ela", async () => {
    const daConta = (conta) => `/api/suporte/${conta.id}/mensagens`;
    const envioId = crypto.randomUUID();
    const pedido = () => formulario({ texto: "achei um problema", envioId });
    const [minha] = await c.j1.get("/api/suporte");
    igual(minha.ultima, undefined, "conversa antes da primeira mensagem");
    const um = await c.j1.post(daConta(c.j1), pedido());
    igual(JSON.stringify(await c.j1.post(daConta(c.j1), pedido())), JSON.stringify(um), "reenvio");
    await c.gom.post(daConta(c.gom), formulario({ texto: "e eu, outro" }, 0));
    const conversa = async (conta) =>
      (await c.admin.get("/api/suporte")).find((x) => x.id === conta.id);
    igual((await conversa(c.j1)).naoLidas, 1, "não lidas da administração");
    exigir((await conversa(c.gom)).detalhe.includes("responsável em"), "papel de quem escreveu");
    await c.admin.get(um.imagens[0]);
    await c.gom.get(um.imagens[0], 404);
    await c.gom.get(daConta(c.j1), 404);
    await c.j1.post(daConta(c.gom), formulario({ texto: "oi" }, 0), 404);
    igual((await c.gom.get("/api/suporte")).length, 1, "a GOM só vê a própria conversa");
    await c.admin.post(`/api/suporte/${c.j1.id}/lidas`, { ate: um.data });
    igual((await conversa(c.j1)).naoLidas, 0, "não lidas depois de ler");
    await c.admin.post(daConta(c.j1), formulario({ texto: "vou olhar" }, 0));
    await c.admin.post(
      "/api/suporte/conta_que_nao_existe/mensagens",
      formulario({ texto: "x" }, 0),
      409,
    );
    igual((await c.j1.get("/api/suporte"))[0].naoLidas, 1, "resposta não lida");
    const lista = await c.j1.get(daConta(c.j1));
    igual(lista.map((m) => m.minha).join(), "true,false", "lados da conversa");
    igual(lista[1].enviadoPor, undefined, "quem respondeu não aparece para a conta");
    await c.j1.post(`/api/suporte/${c.j1.id}/lidas`, { ate: lista[1].data });
    igual((await c.j1.get("/api/suporte"))[0].naoLidas, 0, "resposta lida");
    const lidas = await c.admin.get(`${daConta(c.j1)}?desde=2999-01-01T00:00:00.000Z`);
    igual(
      lidas.map((m) => `${m.id} ${m.lida}`).join(),
      `${lista[1].id} true`,
      "leitura no suporte",
    );
    igual(
      (await c.j1.get("/api/auth/dados")).mensagens_enviadas_ao_suporte.length,
      1,
      "cópia dos dados",
    );
  });
  await passo("reenvio não duplica, e a leitura traz só o que é novo", async () => {
    const conversa = `/api/conversas/${c.comunidade}/mensagens`;
    const envioId = crypto.randomUUID();
    const enviar = (conta, url, anexos) =>
      conta.post(url, formulario({ texto: "de novo", envioId }, anexos));
    const um = await enviar(c.j1, conversa);
    const dois = await enviar(c.j1, conversa);
    igual(JSON.stringify(dois), JSON.stringify(um), "resposta do reenvio");
    igual(um.minha, true, "lado da mensagem devolvida");
    await c.gom.get(um.imagens[0]);
    const desde = await c.gom.get(`/api/conversas/${c.j1.id}/mensagens?desde=${um.data}`);
    igual(desde.at(-1).id, um.id, "mensagem nova");
    // Além dela, só a última da equipe que a joiner já leu
    exigir(desde.length <= 2 && desde.slice(0, -1).every((m) => m.minha && m.lida), "só o novo");
    await enviar(c.j4, conversa, 0).then(
      () => exigir(false, "o id de outra conta foi aceito"),
      (e) => exigir(e.message.includes("404"), `resposta inesperada: ${e.message}`),
    );
    await c.j2.get(`/api/conversas/${c.j1.id}/mensagens`, 404);
    await c.gom.get(`/api/conversas/${c.j1.id}/mensagens?desde=x`, 400);
  });
}

async function equipeEModeracao() {
  await passo("comunidade: dados e códigos novos", async () => {
    await c.gom.api("PATCH", "/api/comunidade", { nome: "Comunidade T", instagram: "" });
    const ler = async () => (await c.gom.get("/api/comunidade")).comunidade;
    const antes = await ler();
    await c.gom.post("/api/comunidade/codigo");
    let depois = await ler();
    exigir(depois.codigoEntrada !== antes.codigoEntrada, "o código de entrada não mudou");
    igual(depois.codigoEquipe, antes.codigoEquipe, "código da equipe");
    await c.gom.post("/api/comunidade/codigo", { equipe: true });
    depois = await ler();
    exigir(depois.codigoEquipe !== antes.codigoEquipe, "o código da equipe não mudou");
    await c.j1.post("/api/entrada", { codigo: antes.codigoEquipe }, 404);
  });
  await passo("remoção e banimento passam pela admin", async () => {
    const motivo = "motivo de teste com mais de quinze letras";
    const pedir = (tipo, joinerId) => c.gom.post("/api/moderacao", { tipo, joinerId, motivo });
    const pendente = async (j) =>
      (await c.admin.get("/api/moderacao")).find((s) => s.joinerId === j && s.status === "PENDENTE")
        .id;
    await pedir("REMOCAO", c.j3.id);
    await c.admin.post(`/api/moderacao/${await pendente(c.j3.id)}/recusar`);
    await pedir("REMOCAO", c.j3.id);
    const alvo = await pendente(c.j3.id);
    const cliques = await Promise.allSettled(
      ["aprovar", "recusar"].map((acao) => c.admin.post(`/api/moderacao/${alvo}/${acao}`)),
    );
    igual(cliques.filter((r) => r.status === "fulfilled").length, 1, "decisões aceitas");
    const { status } = (await c.admin.get("/api/moderacao")).find((s) => s.id === alvo);
    const naComunidade = (await c.j3.get("/api/minhas-comunidades")).filter(
      (x) => x.participa,
    ).length;
    igual(naComunidade, status === "APROVADA" ? 0 : 1, "comunidades da joiner x decisão");
    if (status === "RECUSADA") {
      await pedir("REMOCAO", c.j3.id);
      await c.admin.post(`/api/moderacao/${await pendente(c.j3.id)}/aprovar`);
    }
    igual(
      (await c.j3.get("/api/minhas-comunidades")).filter((x) => x.participa).length,
      0,
      "comunidades após a remoção",
    );
    await pedir("BANIMENTO", c.j4.id);
    await c.admin.post(`/api/moderacao/${await pendente(c.j4.id)}/aprovar`);
    await c.j4.get("/api/auth/me", 401);
    await new Conta().post("/api/auth/login", { email: c.j4.email, password: SENHA }, 403);
  });
  await passo("trocar o e-mail da conta troca também o da equipe", async () => {
    const mudar = (email) =>
      c.admin.api("PATCH", `/api/admin/usuarios/${c.gom.id}`, {
        nome: "Teste gom",
        email,
        senha: "knodori123",
      });
    const daEquipe = async () =>
      (await c.gom.get("/api/comunidade")).membros.find((m) => m.userId === c.gom.id).email;
    const novo = `novo-${c.gom.email}`;
    await mudar(novo);
    igual(await daEquipe(), novo, "e-mail na equipe");
    await mudar(c.gom.email);
    igual(await daEquipe(), c.gom.email, "e-mail de volta");
  });
  await passo("admin: usuários, status, role, métricas e sistema", async () => {
    const alvo = `/api/admin/usuarios/${c.j4.id}`;
    await c.admin.api("PATCH", alvo, { nome: "Teste J4", email: c.j4.email });
    await c.admin.post(`${alvo}/status`, { status: "ATIVO" });
    await c.admin.post(`${alvo}/role`, { role: "GOM", senha: "errada123" }, 400);
    await c.admin.post(`${alvo}/role`, { role: "GOM", senha: "knodori123" });
    await c.admin.get(`${alvo}/cegs`);
    // Trocar o tipo de acesso não apaga nada: o vínculo fica guardado e volta
    const conta = async (id) => (await c.admin.get("/api/admin/usuarios")).find((u) => u.id === id);
    const cargos = async (id) =>
      (await conta(id)).vinculos.map((v) => `${v.papel}:${v.pausado}`).join();
    const antes = await cargos(c.j4.id);
    exigir(antes.includes("DONA:false"), `cargos: ${antes}`);
    await c.admin.post(`${alvo}/role`, { role: "JOINER", senha: "knodori123" });
    igual(await cargos(c.j4.id), antes.replaceAll("DONA:false", "DONA:true"), "vínculos pausados");
    await c.admin.post(`${alvo}/role`, { role: "GOM", senha: "knodori123" });
    igual(await cargos(c.j4.id), antes, "vínculos de volta");
    const lia = (await c.admin.get("/api/admin/usuarios")).find(
      (u) => u.email === "lia@knodori.app",
    );
    const daLia = await cargos(lia.id);
    exigir(daLia.includes("ADMIN:false"), `cargos da admin de comunidade: ${daLia}`);
    for (const role of ["JOINER", "GOM"]) {
      await c.admin.post(`/api/admin/usuarios/${lia.id}/role`, { role, senha: "knodori123" });
    }
    igual(await cargos(lia.id), daLia, "admin de comunidade depois da troca");
    const daGom = (await c.admin.get("/api/admin/comunidades-ativas")).find(
      (x) => x.id === c.comunidade,
    );
    const equipe = (await c.gom.get("/api/comunidade")).membros;
    igual(daGom.joiners, (await c.gom.get("/api/comunidade/joiners")).length, "joiners");
    igual(daGom.admins, equipe.filter((m) => m.papel === "ADMIN").length, "admins");
    igual(daGom.responsavel.id, c.gom.id, "responsável");
    await c.gom.get("/api/admin/comunidades-ativas", 403);
    exigir((await c.admin.get("/api/admin/metricas")).length > 0, "métricas vazias");
    exigir((await c.admin.get("/api/admin/sistema")).banco.versaoMigracao, "migração não lida");
  });
}

async function contaPropria() {
  await passo("perfil, troca de senha e recuperação por link", async () => {
    await c.j3.api("PATCH", "/api/auth/perfil", {
      telefone: "(11) 91234-5678",
      whatsappPagamentos: true,
      faves: "skz",
      username: "@teste_j3b",
    });
    await c.j3.api("PATCH", "/api/auth/perfil", { username: "@teste_j3c" }, 409);
    await c.j3.api("PATCH", "/api/auth/perfil", { telefone: "" }, 400);
    igual((await c.j1.get("/api/perfis/teste_j3")).username, "@teste_j3b", "@ antigo → atual");
    await c.j1.get(`/api/avatares/${c.gom.id}`);
    await c.j3.post("/api/auth/senha", { senhaAtual: SENHA, novaSenha: "outra1234" });
    await new Conta().post("/api/auth/senha/esqueci", { email: c.j3.email });
    let token;
    for (let i = 0; i < 40 && !token; i++) {
      await new Promise((ok) => setTimeout(ok, 100));
      token = /redefinir-senha#token=([\w-]+)/.exec(log)?.[1];
    }
    exigir(token, "o link de recuperação não foi gerado");
    await new Conta().post("/api/auth/senha/redefinir", { token, novaSenha: "nova12345" });
    await new Conta().post("/api/auth/senha/redefinir", { token, novaSenha: "nova12345" }, 400);
    await c.j3.get("/api/auth/me", 401);
    c.j3 = Object.assign(await entrar(c.j3.email, "nova12345"), { username: "@teste_j3b" });
    await c.j3.post("/api/auth/aceite", { versoes: {} });
    const daGom = await c.gom.get("/api/comunidade/joiners");
    exigir(daGom.find((j) => j.id === c.j1.id)?.idade >= 27, "a GOM não vê a idade");
    exigir(!JSON.stringify(daGom).includes("1999-02-28"), "a data de nascimento vazou para a GOM");
    const perfil = JSON.stringify(await c.j2.get(`/api/perfis/${c.j1.username.slice(1)}`));
    exigir(!/"idade"|nascimento|1999-02-28/i.test(perfil), "a idade aparece no perfil público");
    igual((await c.j1.get("/api/auth/dados")).conta[0].nascimento, "1999-02-28", "cópia dos dados");
  });
  await passo("pedidos de entrada e de comunidade cancelados", async () => {
    const { comunidade } = await c.gom.get("/api/comunidade");
    const id = await pedirEntrada(c.j3, comunidade.codigoEntrada);
    await c.j3.api("DELETE", `/api/entrada/${id}`);
    const novo = { nome: "Outra", aceite: versao("GOM") };
    await c.j3.post("/api/cadastro-comunidade", novo);
    await c.j3.api("DELETE", "/api/cadastro-comunidade");
    await c.j3.post("/api/cadastro-comunidade", novo);
    const pedido = (await c.admin.get("/api/admin/comunidades")).find((p) => p.nome === "Outra");
    await c.admin.post(`/api/admin/comunidades/${pedido.id}/recusar`, { resposta: "teste" });
    const outro = await pedirEntrada(c.j3, comunidade.codigoEntrada);
    await c.gom.post(`/api/comunidade/pedidos/${outro}/recusar`);
  });
  await passo("cópia dos dados e exclusão da conta", async () => {
    await c.j5.post(`/api/conversas/${c.comunidade}/mensagens`, formulario({ texto: "tchau" }));
    exigir((await c.j5.get("/api/auth/dados")).conta?.length === 1, "a cópia veio sem a conta");
    igual((await c.j5.get("/api/auth/exclusao")).pendencias.length, 0, "pendências");
    await c.j5.post("/api/auth/excluir", { senha: "errada123" }, 400);
    const { user } = await c.j5.post("/api/auth/excluir", { senha: SENHA });
    const dias = (Date.parse(user.exclusaoEm) - Date.now()) / 86_400_000;
    exigir(dias > 29.9 && dias <= 30, `exclusão em ${dias} dias`);
    // Dentro do prazo nada é apagado, e dá para desistir
    vencerPrazo(c.j5.id, 29);
    await rodarCron();
    igual((await c.j5.get("/api/auth/me")).user.email, c.j5.email, "conta antes do prazo");
    const naLista = async () =>
      (await c.admin.get("/api/admin/usuarios")).find((u) => u.id === c.j5.id);
    exigir((await naLista()).exclusaoEm, "admin não vê o pedido");
    igual((await c.j5.api("DELETE", "/api/auth/excluir")).user.exclusaoEm, undefined, "cancelado");
    await rodarCron();
    await excluirDeVez(c.j5);
    await new Conta().post("/api/auth/login", { email: c.j5.email, password: SENHA }, 401);
    igual(await naLista(), undefined, "conta excluída na lista da admin");
    exigir(
      (await c.gom.get("/api/auth/exclusao")).pendencias.length > 0,
      "dona poderia se excluir",
    );
  });
}

async function idades() {
  await passo("GOM é avisada de quem tem 16 anos ou menos", async () => {
    const anos = (n) => `${new Date().getFullYear() - n}-01-01`;
    const { codigoEntrada: codigo } = (await c.gom.get("/api/comunidade")).comunidade;
    for (const [apelido, n, avisa] of [
      ["id11", 11, true],
      ["id16", 16, true],
      ["id17", 17, false],
    ]) {
      const x = await novaConta(apelido, { nascimento: anos(n) });
      await x.post("/api/entrada", { codigo });
      const aviso = (await c.gom.get("/api/notificacoes")).find((a) =>
        a.message.includes(x.username),
      );
      igual(aviso.message.includes(`${n} anos`), avisa, `aviso com ${n} anos`);
      const p = (await c.gom.get("/api/comunidade/pedidos")).find((q) => q.username === x.username);
      igual(p.idade, n, "idade no pedido");
      await c.gom.post(`/api/comunidade/pedidos/${p.id}/recusar`);
    }
  });
}

/** Só roda depois dos outros fluxos: mexe em papéis e equipes. */
async function variasContas() {
  await passo("login pelo @ atual, com um limite só por conta", async () => {
    const login = (email, password, esperado) =>
      new Conta().post("/api/auth/login", { email, password }, esperado);
    for (const como of ["@teste_j2", "teste_j2", "@TESTE_J2", c.j2.email.toUpperCase()]) {
      igual((await login(como, SENHA)).user.id, c.j2.id, `login como ${como}`);
    }
    await login("@teste_j3", "nova12345", 401); // @ antigo de j3
    const erro = await login("@nao_existe", "errada123", 401);
    igual((await login("@teste_j2", "errada123", 401)).message, erro.message, "mensagens");
    // Errar pelo @ e pelo e-mail gasta as mesmas tentativas
    let bloqueou = 0;
    for (let i = 0; i < 30 && !bloqueou; i++) {
      await login(i % 2 ? "@teste_j3b" : c.j3.email, "errada123", 401).catch(() => (bloqueou = i));
    }
    exigir(bloqueou, "o limite não bloqueou");
    await login("@teste_j3b", "nova12345", 429);
    await login(c.j3.email, "nova12345", 429);
  });
  await passo("várias contas no aparelho: adicionar, trocar, sair", async () => {
    const ap = new Conta();
    const login = (email, senha = "knodori123", e) =>
      ap.post("/api/auth/login", { email, password: senha }, e);
    const quem = async () => (await ap.get("/api/auth/me")).user.id;
    const bia = (await login("bia@exemplo.com")).user.id;
    const lia = (await login("lia@knodori.app")).user.id;
    await login("lia@knodori.app"); // de novo: não duplica
    let contas = await ap.get("/api/auth/contas");
    igual(contas.map((x) => x.id).join(), [lia, bia].join(), "contas conectadas");
    exigir(!JSON.stringify(contas).includes("token"), "token exposto");
    await ap.post("/api/auth/contas/trocar", { id: bia });
    igual(await quem(), bia, "conta depois da troca");
    // Aba que ficou na conta anterior: nada é gravado na conta nova
    const velha = { "x-knodori-contexto": `${lia}.com_01.GOM` };
    await ap.api("POST", "/api/entrada", { codigo: "X" }, 412, velha);
    await ap.api("PATCH", "/api/auth/perfil", { faves: "x" }, 412, velha);
    await ap.post("/api/auth/contas/trocar", { id: c.j1.id }, 404);
    for (const [e, s] of [[c.j1.email], [c.j2.email], ["ana@exemplo.com", "knodori123"]]) {
      await login(e, s ?? SENHA);
    }
    await login("sakura@exemplo.com", "knodori123", 409);
    igual((await ap.get("/api/auth/contas")).length, 5, "limite de contas");
    igual((await ap.post("/api/auth/logout")).outraConta, true, "sair passa para outra");
    contas = await ap.get("/api/auth/contas");
    igual(contas.length, 4, "contas depois de sair de uma");
    // A sessão em uso caiu no servidor: vale a próxima
    ap.pote.set("knodori_sessao", "x".repeat(43));
    exigir((await quem()) !== contas[0].id, "a sessão inválida continuou valendo");
    await ap.post("/api/auth/logout/todas");
    igual(ap.pote.size, 0, "cookies depois de sair de todas");
    await ap.get("/api/auth/me", 401);
  });
  await passo("GOM com duas comunidades: aprovação, troca e nada misturado", async () => {
    await c.gom.post("/api/cadastro-comunidade", { nome: "Segunda", aceite: versao("GOM") });
    const p = (await c.admin.get("/api/admin/comunidades")).find((x) => x.nome === "Segunda");
    await c.admin.post(`/api/admin/comunidades/${p.id}/aprovar`);
    const equipes = await c.gom.get("/api/minhas-comunidades");
    igual(equipes.map((e) => e.papel).join(), "DONA,DONA", "papéis");
    const segunda = equipes.find((e) => e.nome === "Segunda");
    igual(segunda.ativa, false, "a aprovação não troca a comunidade aberta");
    const aviso = (await c.gom.get("/api/notificacoes")).find((n) => n.comunidade);
    igual(aviso?.comunidade.id, segunda.id, "comunidade no aviso");
    const cegs = (await c.gom.get("/api/cegs")).length;
    exigir(cegs > 0, "a primeira comunidade ficou sem CEGs");

    igual(
      (await c.gom.post("/api/auth/comunidade", { id: segunda.id })).user.comunidadeId,
      segunda.id,
      "comunidade ativa",
    );
    igual((await c.gom.get("/api/cegs")).length, 0, "CEGs da comunidade nova");
    igual((await c.gom.get("/api/conversas")).length, 0, "conversas da comunidade nova");
    igual((await c.gom.get("/api/comunidade/joiners")).length, 0, "joiners da comunidade nova");
    await c.gom.api("PATCH", `/api/cegs/${f.ceg}`, { nome: "x" }, 404);
    await c.gom.get(`/api/conversas/${c.j2.id}/mensagens`, 404);
    await c.gom.post("/api/auth/comunidade", { id: "com_02" }, 404);
    // Outra sessão da mesma conta continua onde estava? Começa na última usada
    const outra = await entrar(c.gom.email, SENHA);
    igual((await outra.get("/api/auth/me")).user.comunidadeId, segunda.id, "última usada");

    // A mesma joiner nas duas comunidades da mesma pessoa: duas conversas
    const { comunidade } = await c.gom.get("/api/comunidade");
    await trancar(c.gom, true);
    await c.j2.post("/api/entrada", { codigo: comunidade.codigoEntrada });
    const [pedido] = await c.gom.get("/api/comunidade/pedidos");
    igual(
      (await c.gom.get("/api/minhas-comunidades")).find((e) => e.ativa).pendencias,
      1,
      "pendências",
    );
    await c.gom.post(`/api/comunidade/pedidos/${pedido.id}/aprovar`);
    igual((await c.j2.get("/api/minhas-comunidades")).length, 2, "comunidades da joiner");
    igual((await c.j2.get("/api/conversas")).length, 1, "só a conversa da comunidade ativa");
    const conversa = (id) => `/api/conversas/${id}/mensagens`;
    await c.j2.post(conversa(segunda.id), formulario({ texto: "na segunda" }, 0));
    await c.j2.post(conversa(c.comunidade), formulario({ texto: "na primeira" }, 0));
    const lidas = async () => (await c.gom.get(conversa(c.j2.id))).at(-1).texto;
    igual(await lidas(), "na segunda", "conversa na segunda");
    await c.gom.post("/api/auth/comunidade", { id: c.comunidade });
    igual(await lidas(), "na primeira", "conversa na primeira");
    igual((await c.gom.get("/api/cegs")).length, cegs, "CEGs de volta");
  });
  await passo("joiner em duas comunidades: troca e nada misturado", async () => {
    const minhas = () => c.j2.get("/api/minhas-comunidades");
    const eu = async () => (await c.j2.get("/api/auth/me")).user;
    const primeira = c.comunidade;
    const segunda = (await minhas()).find((x) => x.id !== primeira);
    igual((await eu()).comunidadeId, primeira, "a aprovação não troca a comunidade aberta");
    const aviso = (await c.j2.get("/api/notificacoes")).find((n) => n.comunidade);
    igual(aviso?.comunidade.id, segunda.id, "comunidade no aviso");
    const LISTAS = ["cegs", "pedidos", "repasses", "vitrine/avulsos", "novidades"];
    const ver = async () => ({
      listas: await Promise.all(LISTAS.map((l) => c.j2.get(`/api/${l}`))),
      claims: { ...(await c.j2.get("/api/claims")), agora: "", lidoEm: "" },
      extrato: await c.j2.get("/api/extrato"),
      envios: await c.j2.get("/api/envios"),
      feedbacks: await c.j2.get("/api/feedbacks"),
    });
    const antes = await ver();
    exigir(antes.listas[0].length > 0, "a primeira comunidade ficou sem CEGs");
    exigir(antes.extrato.compras.length > 0, "a primeira comunidade ficou sem compras");
    exigir(
      antes.listas[0].every((x) => x.comunidadeId === primeira),
      "CEG de outra comunidade na lista",
    );

    const velha = { "x-knodori-contexto": `${c.j2.id}.${primeira}.JOINER` };
    await c.j2.post("/api/auth/comunidade", { id: segunda.id });
    igual((await eu()).comunidadeNome, "Segunda", "nome da comunidade ativa");
    await c.j2.api("GET", "/api/cegs", undefined, 412, velha);
    const depois = await ver();
    LISTAS.forEach((l, i) => igual(depois.listas[i].length, 0, `${l} na segunda`));
    const { compras, pendencias, fretes } = depois.extrato;
    igual(compras.length + pendencias.length + fretes.length, 0, "extrato na segunda");
    igual(depois.envios.envios.length + depois.envios.prontos.length, 0, "envios na segunda");
    igual(depois.feedbacks.resumo.total, 0, "feedbacks na segunda");
    igual((await c.j2.get("/api/conversas"))[0].id, segunda.id, "conversa na segunda");
    await c.j2.get("/api/joiners/teste_j1", 404); // só da outra comunidade
    await c.j2.post("/api/auth/comunidade", { id: "com_02" }, 404);
    const outra = await entrar(c.j2.email, SENHA);
    igual((await outra.get("/api/auth/me")).user.comunidadeId, segunda.id, "última usada");

    await c.j2.post("/api/auth/comunidade", { id: primeira });
    igual(JSON.stringify(await ver()), JSON.stringify(antes), "tudo de volta na primeira");
  });
  await passo("joiner que saiu: compras continuam, e não dá para comprar mais", async () => {
    const [antiga] = await c.j3.get("/api/minhas-comunidades");
    if (!antiga) return; // sem compras nem conversa, a comunidade some da lista
    igual(antiga.participa, false, "ainda participa");
    igual((await c.j3.get("/api/auth/me")).user.comunidadeId, antiga.id, "comunidade ativa");
    igual((await c.j3.get("/api/vitrine/avulsos")).length, 0, "avulsos");
    igual((await c.j3.get("/api/feedbacks")).resumo.total, 0, "feedbacks");
  });
  await passo("um login, papéis diferentes: joiner, admin e responsável", async () => {
    const senha = "knodori123";
    const ana = await entrar("ana@exemplo.com", senha); // compra na com_01
    const sakura = await entrar("sakura@exemplo.com", senha); // dona da com_02, joiner da com_01
    const lia = await entrar("lia@knodori.app", senha); // admin das duas
    const gom = await entrar("gom@knodori.app", senha);
    for (const x of [sakura, lia]) await x.post("/api/auth/comunidade", { id: "com_02" });
    const codigoDe = async (dona) => (await dona.get("/api/comunidade")).comunidade.codigoEquipe;
    const eu = async (x) => {
      const { user: u } = await x.get("/api/auth/me");
      return `${u.role}/${u.papel ?? "-"}/${u.comunidadeId}`;
    };

    // Admin por código: só a dona vê e aprova; quem pediu continua joiner até lá
    const id = await pedirEntrada(ana, await codigoDe(sakura));
    await ana.post("/api/entrada", { codigo: await codigoDe(sakura) }, 409);
    igual((await ana.get("/api/entrada"))[0].papel, "ADMIN", "papel no pedido");
    igual(await eu(ana), "JOINER/-/com_01", "papel só com o pedido");
    const doPedido = (l) => l.filter((p) => p.id === id).length;
    igual(doPedido(await lia.get("/api/comunidade/pedidos")), 0, "pedido visto por admin");
    await lia.post(`/api/comunidade/pedidos/${id}/aprovar`, {}, 403);
    igual(doPedido(await sakura.get("/api/comunidade/pedidos")), 1, "pedido visto pela dona");
    await gom.post(`/api/comunidade/pedidos/${id}/aprovar`, {}, 404);
    await sakura.post(`/api/comunidade/pedidos/${id}/aprovar`);
    await sakura.post(`/api/comunidade/pedidos/${id}/aprovar`, {}, 409);
    igual(await eu(ana), "JOINER/-/com_01", "a aprovação não troca a comunidade aberta");
    const papeis = async (x) =>
      (await x.get("/api/minhas-comunidades"))
        .map((m) => `${m.id}:${m.papel}`)
        .sort()
        .join();
    igual(await papeis(ana), "com_01:JOINER,com_02:ADMIN", "comunidades da Ana");
    igual(await papeis(sakura), "com_01:JOINER,com_02:DONA", "comunidades da Sakura");
    const aviso = (await ana.get("/api/notificacoes")).find((n) => n.comunidade?.id === "com_02");
    igual(aviso?.title, "você entrou na equipe da Sakura CEGs", "aviso da outra comunidade");

    // O papel muda com a comunidade, e nada de uma aparece na outra
    const compras = (await ana.get("/api/pedidos")).length;
    exigir(compras > 0, "as compras sumiram");
    await ana.get("/api/devedores", 403);
    const { user } = await ana.post("/api/auth/comunidade", { id: "com_02" });
    igual(`${user.role}/${user.papel}`, "GOM/ADMIN", "papel depois da troca");
    await ana.get("/api/devedores");
    await ana.get("/api/extrato", 403);
    exigir(
      (await ana.get("/api/pedidos")).every((p) => p.joinerId !== "j2"),
      "compra na equipe",
    );
    const daUma = { "x-knodori-contexto": "j2.com_01.JOINER" };
    await ana.api("GET", "/api/cegs", undefined, 412, daUma);
    igual(await eu(await entrar("ana@exemplo.com", senha)), "GOM/ADMIN/com_02", "última usada");
    await ana.post("/api/auth/comunidade", { id: "com_01" });
    igual((await ana.get("/api/pedidos")).length, compras, "compras de volta");
    igual(await eu(await entrar("ana@exemplo.com", senha)), "JOINER/-/com_01", "última usada");

    // A dona de uma compra na outra, sem nenhum acesso de equipe lá
    await sakura.post("/api/auth/comunidade", { id: "com_01" });
    igual(await eu(sakura), "JOINER/-/com_01", "Sakura na Knodori");
    await sakura.get("/api/comunidade/joiners", 403);
    await sakura.get("/api/extrato");
    exigir(
      (await gom.get("/api/comunidade/joiners")).some((j) => j.id === "usr_gom_02"),
      "a Sakura não aparece entre joiners",
    );
    const entrada = (await gom.get("/api/comunidade")).comunidade.codigoEntrada;
    await lia.post("/api/entrada", { codigo: entrada }, 409); // já é da equipe

    await sakura.post("/api/auth/comunidade", { id: "com_02" });

    // Quem compra também pode ter a própria comunidade
    await c.j2.post("/api/cadastro-comunidade", { nome: "Da J2", aceite: versao("GOM") });
    const p = (await c.admin.get("/api/admin/comunidades")).find((x) => x.nome === "Da J2");
    await c.admin.post(`/api/admin/comunidades/${p.id}/aprovar`);
    igual((await papeis(c.j2)).split(",").length, 3, "comunidades da j2");
    igual((await c.j2.get("/api/auth/me")).user.role, "JOINER", "papel na comunidade aberta");

    // Quem entra na equipe aceita o termo de GOM antes de ver os dados dela, e só ali
    const daJ1 = await pedirEntrada(c.j1, await codigoDe(sakura));
    await sakura.post(`/api/comunidade/pedidos/${daJ1}/aprovar`);
    const naEquipe = await c.j1.post("/api/auth/comunidade", { id: "com_02" });
    igual(`${naEquipe.needsOnboarding}/${naEquipe.user.aceitesPendentes}`, "true/GOM", "termo");
    await c.j1.get("/api/devedores", 403);
    await c.j1.post("/api/auth/aceite", { versoes: { GOM: versao("GOM") } });
    await c.j1.get("/api/devedores");
    const deVolta = await c.j1.post("/api/auth/comunidade", { id: c.comunidade });
    igual(deVolta.user.role, "JOINER", "j1 de volta");

    // Joiner entra na equipe da mesma comunidade e continua com as compras
    const lara = await entrar("lara@exemplo.com", senha);
    const dela = await pedirEntrada(lara, await codigoDe(gom));
    await gom.post(`/api/comunidade/pedidos/${dela}/aprovar`);
    igual(await eu(lara), "JOINER/-/com_01", "Lara com a tela de antes");
    igual(await papeis(lara), "com_01:ADMIN,com_01:JOINER", "comunidades da Lara");
    await lara.post("/api/auth/comunidade", { id: "com_01", como: "EQUIPE" });
    igual(await eu(lara), "GOM/ADMIN/com_01", "Lara na equipe");
  });
  await passo("equipe atrela itens a si; responsável não é joiner", async () => {
    const modo = (x, como, st) => x.post("/api/auth/comunidade", { id: "com_01", como }, st);
    const gom = await entrar("gom@knodori.app", "knodori123");
    const lia = await entrar("lia@knodori.app", "knodori123");
    const bia = await entrar("bia@exemplo.com", "knodori123");
    await modo(gom, "EQUIPE");
    await modo(lia, "EQUIPE");
    await modo(gom, "JOINER", 404);
    await modo(lia, "JOINER", 404); // sem itens, admin também tem um acesso só
    const novo = async (nome, naVitrine) =>
      (await gom.post("/api/banco-itens", { nome, categoria: "photocard", valor: 30, naVitrine }))
        .id;
    const doBanco = async (id) =>
      (await gom.get("/api/claims")).itens.find((i) => i.bancoId === id && i.claimId);
    const recebido = async () => (await gom.get("/api/financeiro")).recebidoItens;
    const antes = await recebido();

    const a = await novo("Card da GOM", false);
    await bia.post(`/api/banco-itens/${a}/para-mim`, {}, 403);
    await gom.post(`/api/banco-itens/${a}/para-mim`);
    await lia.post(`/api/banco-itens/${a}/para-mim`, {}, 409);
    const itemA = await doBanco(a);
    igual(itemA.pagamento, "PAGO", "item da responsável");
    igual(await recebido(), antes, "o item dela não conta como recebido");
    const acessos = (await gom.get("/api/minhas-comunidades")).filter((x) => x.id === "com_01");
    igual(acessos.map((x) => x.papel).join(), "DONA", "acessos da responsável");
    exigir(
      !(await gom.get("/api/comunidade/joiners")).some((j) => j.id === "usr_gom_01"),
      "a responsável entrou na lista de joiners",
    );
    await lia.api("DELETE", `/api/itens/${itemA.id}/para-mim`, undefined, 404);
    await gom.api("DELETE", `/api/itens/${itemA.id}/para-mim`);
    igual(await doBanco(a), undefined, "item devolvido");
    await gom.post(`/api/banco-itens/${a}/para-mim`); // de novo, depois de devolver

    // Item de uma CEG: o mesmo, sem passar pelo banco
    const dados = await gom.get("/api/claims");
    const cegs = new Set((await gom.get("/api/cegs")).filter((x) => !x.avulsos).map((x) => x.id));
    const livre = dados.itens.find((i) => i.status === "DISPONIVEL" && cegs.has(i.cegId));
    await gom.post(`/api/itens/${livre.id}/para-mim`);
    await gom.post(`/api/itens/${livre.id}/para-mim`, {}, 409);

    // Como o nome na planilha: a equipe vê de quem é; joiners, só que o item não está livre
    const sala = `/api/cegs/${livre.cegId}/mensagens`;
    const citado = async (x) => ({
      claims: (await x.get(`/api/claims?ceg=${livre.cegId}`)).claims.filter(
        (k) => k.itemId === livre.id,
      ).length,
      naCompleta: (await x.get("/api/claims")).claims.some((k) => k.itemId === livre.id),
      chat: (await x.get(sala)).some((m) => m.texto.includes("fica comigo")),
      item: (await x.get("/api/claims")).itens.find((i) => i.id === livre.id).status,
    });
    const ver = async (x) => JSON.stringify(Object.values(await citado(x)));
    igual(await ver(gom), '[1,true,true,"CONFIRMADO"]', "item da responsável para a equipe");
    igual(await ver(lia), '[1,true,true,"CONFIRMADO"]', "item da responsável para admin");
    igual(await ver(bia), '[0,false,false,"CONFIRMADO"]', "item da responsável para joiner");

    // Frete e taxas: a parte dela entra, fica só no painel e não é dívida nem recebido
    const vence = new Date(Date.now() + 9 * 864e5).toISOString().slice(0, 10);
    const tipos = (await gom.get(`/api/cegs/${livre.cegId}/cobrancas/previa`)).find(
      (p) => p.id === "usr_gom_01",
    );
    exigir(tipos, "a responsável não entrou na prévia da cobrança");
    const valores = Object.fromEntries(
      Object.keys(tipos.itens).map((t) => [t, { frete: 7, taxa: 3 }]),
    );
    const fin = async () => {
      const x = await gom.get("/api/financeiro");
      return x.recebidoFretes + "/" + x.aReceberFretes;
    };
    const nova = async () =>
      (await gom.post(`/api/cegs/${livre.cegId}/cobrancas`, { valores, vence })).id;
    const finAntes = await fin();
    const avisosAntes = (await gom.get("/api/notificacoes")).length;
    const cob = await nova();
    const parte = async (x) =>
      (await x.get("/api/cegs"))
        .find((y) => y.id === livre.cegId)
        .cobrancas.find((y) => y.id === cob)
        ?.joiners.find((j) => j.joinerId === "usr_gom_01");
    const minha = await parte(gom);
    exigir(minha && minha.frete >= 7 && !minha.pago, "parte da responsável no painel");
    igual(await parte(bia), undefined, "parte da responsável para joiner");
    exigir(
      !(await gom.get("/api/devedores")).some((d) => d.joinerId === "usr_gom_01"),
      "a responsável virou devedora",
    );
    igual((await gom.get("/api/notificacoes")).length, avisosAntes, "aviso para si mesma");
    const pago = `/api/ceg-cobrancas/${cob}/usr_gom_01/pago`;
    await lia.post(pago, {}, 409); // só ela marca sem comprovante
    await bia.post(pago, {}, 403);
    await gom.post(pago);
    await gom.post(pago, {}, 409);
    igual((await parte(gom)).pago, true, "parte paga");
    const outras = (await gom.get("/api/cegs"))
      .find((y) => y.id === livre.cegId)
      .cobrancas.find((y) => y.id === cob).joiners.length;
    if (outras === 1) igual(await fin(), finAntes, "a parte dela contou no financeiro");
    igual((await fin()).split("/")[0], finAntes.split("/")[0], "a parte dela contou como recebida");
    // Paga só por ela, a cobrança ainda pode ser cancelada
    await gom.api("DELETE", `/api/ceg-cobrancas/${cob}`);
    igual(await fin(), finAntes, "financeiro depois de cancelar");

    await gom.api("DELETE", `/api/itens/${livre.id}/para-mim`);
    const depois = (await bia.get(sala)).at(-1);
    exigir(/está disponível/.test(depois.texto) && !depois.texto.includes("@"), "aviso com o nome");
    igual(await ver(bia), '[0,false,false,"DISPONIVEL"]', "item devolvido para joiner");

    // Com claim de joiner na fila, a equipe não passa na frente
    const b = await novo("Card disputado", true);
    await bia.post(`/api/vitrine/avulsos/${b}/claims`);
    await gom.post(`/api/banco-itens/${b}/para-mim`, {}, 409);

    // Admin paga e pede envio: o acesso de joiner aparece com o primeiro item
    const c1 = await novo("Card da Lia", true);
    await lia.post(`/api/banco-itens/${c1}/para-mim`);
    igual((await doBanco(c1)).pagamento, "PENDENTE", "item da admin");
    // Pelo lado da equipe (/meus-itens), o comprovante próprio avisa a equipe
    const c2 = await novo("Card pago pela equipe", true);
    await lia.post(`/api/banco-itens/${c2}/para-mim`);
    await lia.post(`/api/comprovantes/CEG_ITEM/${(await doBanco(c2)).id}`, formulario());
    igual((await doBanco(c2)).comprovantes?.length, 1, "comprovante da admin pela equipe");
    exigir(
      (await gom.get("/api/notificacoes")).some(
        (n) => n.type === "COMPROVANTE_ENVIADO" && n.message.includes("Card pago pela equipe"),
      ),
      "a equipe não soube do comprovante da admin",
    );
    const { user } = await modo(lia, "JOINER");
    igual(user.role, "JOINER", "acesso de joiner da admin");
    exigir(JSON.stringify(await lia.get("/api/extrato")).includes("Card da Lia"), "extrato dela");
    await lia.post("/api/conversas/com_01/mensagens", formulario({ texto: "oi, sou a Lia" }));
    const conversa = (await gom.get("/api/conversas")).find((x) => x.id === "adm_lia");
    igual(conversa?.naoLidas, 1, "mensagem da admin para a equipe");
    // Admin responde: joiner e o resto da equipe veem o @ de quem escreveu, não o da dona
    await modo(lia, "EQUIPE");
    const daBia = `/api/conversas/${bia.id}/mensagens`;
    const enviada = await lia.post(daBia, formulario({ texto: "é a Lia" }, 0));
    igual(enviada.enviadoPor, undefined, "a própria admin não se vê assinada");
    igual((await gom.get(daBia)).at(-1).enviadoPor?.id, "adm_lia", "assinatura para a equipe");
    const lida = (await bia.get("/api/conversas/com_01/mensagens")).at(-1);
    igual(lida.enviadoPor?.id, "adm_lia", "assinatura para a joiner");
    const linha = (await gom.get("/api/comunidade/joiners")).find((j) => j.id === "adm_lia");
    igual(linha.daEquipe, true, "marca de equipe entre joiners");
    const motivo = "teste de remoção de alguém da equipe";
    await gom.post("/api/moderacao", { tipo: "REMOCAO", joinerId: "adm_lia", motivo }, 409);
    await modo(lia, "EQUIPE");
    await modo(bia, "EQUIPE", 404);
  });
  await passo("perfil: itens, atividades e perfil privado", async () => {
    const perfil = (x, u) => x.get(`/api/perfis/${u.replace("@", "")}`);
    const gom = await entrar("gom@knodori.app", "knodori123");
    const bia = await entrar("bia@exemplo.com", "knodori123");
    const ana = await entrar("ana@exemplo.com", "knodori123");
    const lia = await entrar("lia@knodori.app", "knodori123");
    await ana.post("/api/auth/comunidade", { id: "com_01" });
    await lia.post("/api/auth/comunidade", { id: "com_01", como: "EQUIPE" });
    const uBia = (await bia.get("/api/auth/me")).user.username;
    const uGom = (await gom.get("/api/auth/me")).user.username;
    await bia.api("PATCH", "/api/auth/perfil", { faves: "jake" });

    const dela = await perfil(bia, uBia);
    exigir(
      dela.comunidades[0].completo && dela.comunidades[0].itens.length > 0,
      "o próprio perfil",
    );
    exigir(!dela.comunidades[0].contato, "contato no próprio perfil");
    exigir(
      JSON.stringify(dela.comunidades[0].atividades).includes("Card disputado"),
      "claim na fila",
    );

    const deJoiner = await perfil(ana, uBia);
    exigir(deJoiner.comunidades[0].itens.length > 0, "joiner não vê os itens");
    const texto = JSON.stringify(deJoiner);
    exigir(
      !/valorCents|"pago"|totalPago|contato|telefone|"idade"|comprovante|repasse|Card disputado/.test(
        texto,
      ),
      `dado restrito na visão de joiner: ${texto.slice(0, 300)}`,
    );
    igual(deJoiner.comunidades[0].atividades, undefined, "atividades para outra joiner");
    const daEquipe = await perfil(gom, uBia);
    exigir(daEquipe.comunidades[0].atividades.length > 0, "atividades para a equipe");
    exigir("telefone" in daEquipe.comunidades[0].contato, "contato para a equipe");
    exigir(
      daEquipe.comunidades[0].itens.every((i) => i.valorCents >= 0),
      "valores para a equipe",
    );
    const daDona = await perfil(ana, uGom);
    exigir(
      !JSON.stringify(daDona.comunidades[0].itens).includes("Card da GOM"),
      "joiner vê o item que a responsável pôs no próprio nome",
    );
    exigir(
      JSON.stringify((await perfil(lia, uGom)).comunidades[0].itens).includes("Card da GOM"),
      "itens da responsável para a equipe",
    );

    const { user } = await bia.api("PATCH", "/api/auth/perfil", { perfilPrivado: true });
    igual(user.perfilPrivado, true, "perfil privado na sessão");
    const fechado = await perfil(ana, uBia);
    igual(
      [fechado.restrito, fechado.faves, fechado.comunidades].join(),
      "true,,",
      "perfil privado para joiner",
    );
    for (const x of [gom, lia]) {
      const p = await perfil(x, uBia);
      exigir(
        p.privado && !p.restrito && p.comunidades[0].completo && p.faves,
        "privado para a equipe",
      );
    }
    igual((await perfil(bia, uBia)).restrito, false, "privado para a própria pessoa");
    // Outra comunidade aberta: nada da com_01
    const sakura = await entrar("sakura@exemplo.com", "knodori123");
    await sakura.post("/api/auth/comunidade", { id: "com_02" });
    await bia.api("PATCH", "/api/auth/perfil", { perfilPrivado: false });
    igual((await perfil(sakura, uBia)).comunidades.length, 0, "itens de outra comunidade");
    // No próprio perfil, todas em que a pessoa está; a aberta vem primeiro
    const uSakura = (await sakura.get("/api/auth/me")).user.username;
    const nomes = (x) => x.comunidades.map((y) => `${y.id}:${y.completo}`).join();
    igual(nomes(await perfil(sakura, uSakura)), "com_02:true,com_01:true", "próprio, responsável");
    await sakura.post("/api/auth/comunidade", { id: "com_01" });
    igual(nomes(await perfil(sakura, uSakura)), "com_01:true,com_02:true", "próprio, joiner");
    igual(nomes(await perfil(ana, uSakura)), "com_01:false", "só a comunidade em comum");
    await sakura.post("/api/auth/comunidade", { id: "com_02" });
    igual((await bia.get("/api/auth/dados")).conta[0].perfil_privado, 0, "cópia dos dados");
  });
  await passo("admin em duas equipes: sair de uma não tira a outra", async () => {
    const lia = await entrar("lia@knodori.app", "knodori123");
    const daLia = await lia.get("/api/minhas-comunidades");
    igual(daLia.filter((x) => x.papel === "ADMIN").length, 2, "equipes da Lia");
    await lia.post("/api/auth/comunidade", { id: "com_02" });
    // Admin não vê o código da equipe nem responde pedidos para ela
    const daAdmin = (await lia.get("/api/comunidade")).comunidade;
    igual(daAdmin.codigoEquipe, undefined, "código da equipe para admin");
    await lia.post("/api/comunidade/codigo", { equipe: true }, 403);
    const tirar = async (dona, senha = "knodori123") => {
      const d = await entrar(dona, senha);
      const { membros } = await d.get("/api/comunidade");
      const m = membros.find((x) => x.userId === "adm_lia");
      await d.api("DELETE", `/api/comunidade/membros/${m.id}`);
    };
    await tirar("sakura@exemplo.com");
    const { user } = await lia.get("/api/auth/me");
    igual(`${user.role}/${user.comunidadeId}`, "GOM/com_01", "depois da primeira remoção");
    await lia.post("/api/auth/comunidade", { id: "com_02" }, 404);
    await tirar("gom@knodori.app");
    const sem = (await lia.get("/api/auth/me")).user;
    // Ela comprava na com_01: a participação como joiner continua
    igual(`${sem.role}/${sem.comunidadeId}`, "JOINER/com_01", "sem equipe");
    await lia.get("/api/comunidade", 403);
  });
}

async function acesso() {
  await passo("sem sessão, com outro papel ou de outra comunidade: nada vaza", async () => {
    const [anonima, outraGom, outraJoiner] = [
      new Conta(),
      await entrar("sakura@exemplo.com", "knodori123"),
      await entrar("anak@exemplo.com", "knodori123"),
    ];
    await anonima.get("/api/cegs", 401);
    await c.j1.get("/api/admin/usuarios", 403);
    await c.j1.get("/api/devedores", 403);
    await c.gom.get("/api/admin/metricas", 403);
    await outraGom.api("PATCH", `/api/cegs/${f.ceg}`, { nome: "invadida" }, 404);
    await outraGom.post(`/api/pedidos/${f.p1}/status`, { status: "PAGO" }, 404);
    await outraGom.get(`/api/comunidade/joiners/${c.j1.id}/historico`, 404);
    await outraJoiner.get(`/api/cegs/${f.ceg}/mensagens`, 404);
    await outraGom.post(`/api/feedbacks/${f.fb}/ocultar`, {}, 404);
    for (const conta of [outraGom, outraJoiner]) {
      await conta.get(`/api/feedbacks/${f.fb}/foto`, 404);
      const visiveis = await conta.get("/api/cegs");
      exigir(!visiveis.some((x) => x.id === f.ceg), "CEG de outra comunidade apareceu na lista");
    }
  });
  await passo("cron e central de notificações", async () => {
    const r = await fetch(`${base}/cdn-cgi/handler/scheduled`);
    igual(r.status, 200, "execução do cron");
    const ids = (await c.j1.get("/api/notificacoes")).map((n) => n.id);
    exigir(ids.length > 5, "a joiner recebeu poucas notificações");
    await c.j1.post("/api/notificacoes/lidas", { ids });
    await c.j1.post("/api/notificacoes/limpar", { ids });
    igual((await c.j1.get("/api/notificacoes")).length, 0, "notificações depois de limpar");
    await c.j1.post("/api/auth/logout");
    await c.j1.get("/api/auth/me", 401);
  });
  await passo("feedbacks saem na cópia dos dados e somem com a conta", async () => {
    c.j1 = await entrar(c.j1.email, SENHA);
    const { feedbacks, anuncios } = await c.j1.get("/api/auth/dados");
    igual(anuncios.length, 1, "anúncios na cópia dos dados");
    igual(anuncios[0].itens.length, 2, "itens do anúncio na cópia");
    await c.j1.get(anuncios[0].imagens[0]);
    igual(feedbacks.length, 2, "feedbacks na cópia dos dados");
    await c.j1.get(feedbacks.find((x) => x.foto).foto);
    await excluirDeVez(c.j1);
    igual((await c.gom.get("/api/feedbacks")).resumo.total, 0, "feedbacks depois da exclusão");
    await c.gom.get(`/api/feedbacks/${f.fb}/foto`, 404);
    igual((await c.gom.get("/api/anuncios")).length, 0, "anúncios depois da exclusão");
    await c.gom.get(anuncios[0].imagens[0], 404);
  });
}

async function joinerShop() {
  const url = "/api/anuncios";
  const base = { titulo: "photocards", descricao: "", contato: "insta @a" };
  const unit = {
    ...base,
    tipo: "UNITARIO",
    itens: [
      { nome: "pc karina", valor: 20.5 },
      { nome: "pc winter", valor: 15 },
    ],
  };
  const set = {
    ...base,
    tipo: "SET",
    titulo: "set",
    valor: 50,
    itens: [{ nome: "a" }, { nome: "b" }],
  };
  const ver = async (conta, id) => (await conta.get(url)).find((a) => a.id === id);
  await passo("anúncio por unidade e em set, com as regras conferidas", async () => {
    await c.admin.post(url, unit, 403);
    for (const ruim of [
      { ...unit, titulo: " " },
      { ...unit, itens: [] },
      { ...unit, itens: [{ nome: "sem valor" }] },
      { ...set, valor: undefined },
      { ...set, itens: [{ nome: "um só" }] },
    ]) {
      await c.j1.post(url, ruim, 400);
    }
    f.anu = (await c.j1.post(url, unit, 201)).id;
    f.set = (await c.j1.post(url, { ...set, contato: "" }, 201)).id;
    const visto = await ver(c.j2, f.anu);
    igual(visto.itens.map((i) => i.valor).join(), "20.5,15", "valores por item");
    igual(visto.meu, false, "de outra pessoa");
    exigir(!visto.whatsapp && !JSON.stringify(visto).includes("98888"), "telefone sem permissão");
    const fora = await entrar("sakura@exemplo.com", "knodori123");
    for (const conta of [c.gom, c.admin, fora]) {
      exigir(!!(await ver(conta, f.anu)), "a plataforma inteira vê");
    }
    const daGom = (await c.gom.post(url, unit, 201)).id;
    exigir(!!(await ver(c.j1, daGom)), "a equipe também anuncia");
    await c.gom.api("DELETE", `${url}/${daGom}`);
  });
  await passo("telefone visível é escolha da conta, no perfil e nos anúncios", async () => {
    const perfil = `/api/perfis/${c.j1.username.slice(1)}`;
    const mostrar = (telefoneVisivel) => c.j1.api("PATCH", "/api/auth/perfil", { telefoneVisivel });
    igual((await c.j2.get(perfil)).telefone, undefined, "começa escondido");
    igual((await mostrar(true)).user.telefoneVisivel, true, "visível na sessão");
    for (const id of [f.anu, f.set]) {
      exigir(/98888/.test((await ver(c.j2, id)).whatsapp), "telefone no anúncio");
    }
    exigir(/98888/.test((await c.j2.get(perfil)).telefone), "telefone no perfil");
    await mostrar(false);
    igual((await ver(c.j2, f.anu)).whatsapp, undefined, "escondido de novo no anúncio");
    igual((await c.j2.get(perfil)).telefone, undefined, "e no perfil");
  });
  await passo("situação por item e do set inteiro; vendido sai da página", async () => {
    const { itens } = await ver(c.j1, f.anu);
    const mudar = (conta, id, corpo, esperado) =>
      conta.post(`${url}/${id}/status`, corpo, esperado);
    await mudar(c.j2, f.anu, { status: "VENDIDO", itemId: itens[0].id }, 404);
    await mudar(c.j1, f.anu, { status: "VENDIDO" }, 409);
    await mudar(c.j1, f.anu, { status: "VENDIDO", itemId: itens[0].id });
    igual((await ver(c.j2, f.anu)).itens[0].status, "VENDIDO", "um vendido, o outro à venda");
    const editado = {
      ...unit,
      itens: [
        { ...itens[0], valor: 22 },
        { nome: "novo", valor: 5 },
      ],
    };
    await c.j2.api("PUT", `${url}/${f.anu}`, editado, 404);
    await c.j1.api("PUT", `${url}/${f.anu}`, editado);
    const depois = (await ver(c.j1, f.anu)).itens;
    igual(
      depois.map((i) => `${i.nome}/${i.valor}/${i.status}`).join(),
      "pc karina/22/VENDIDO,novo/5/DISPONIVEL",
      "a edição mantém a situação",
    );
    await mudar(c.j1, f.set, { status: "VENDIDO" });
    igual(await ver(c.j2, f.set), undefined, "set vendido sai para os outros");
    igual(await ver(c.admin, f.set), undefined, "e para a administração");
    igual((await ver(c.j1, f.set)).itens.map((i) => i.status).join(), "VENDIDO,VENDIDO", "o set");
    await mudar(c.j1, f.set, { status: "DISPONIVEL" });
  });
  await passo("fotos do anúncio: sem metadados, com limite e para quem está logado", async () => {
    const enviar = (conta, n, esperado) =>
      conta.post(`${url}/${f.anu}/fotos`, formulario({}, n), esperado);
    await enviar(c.j2, 1, 404);
    await enviar(c.j1, 0, 400);
    const gps = new FormData();
    gps.append("arquivo", new Blob([JPEG_COM_GPS]), "f.jpg");
    await c.j1.post(`${url}/${f.anu}/fotos`, gps, 201);
    await enviar(c.j1, 5, 201);
    await enviar(c.j1, 5, 409);
    await enviar(c.j1, 4, 201);
    await enviar(c.j1, 1, 409);
    const { fotos } = await ver(c.j2, f.anu);
    igual(fotos.length, 10, "fotos");
    const lida = Buffer.from(await c.j2.get(fotos[0].url));
    exigir(!lida.includes("SEGREDO"), "metadados na foto");
    const fora = await entrar("sakura@exemplo.com", "knodori123");
    await fora.get(fotos[0].url);
    await fora.post(`${url}/${f.anu}/ocultar`, {}, 403);
    await c.j2.api("DELETE", fotos[1].url, undefined, 404);
    await c.j1.api("DELETE", fotos[1].url);
    await c.j1.get(fotos[1].url, 404);
  });
  await passo("interesse no anúncio avisa quem vende, com o contato só para ela", async () => {
    const { itens } = await ver(c.j2, f.anu);
    const enviar = (conta, id, corpo, esperado) =>
      conta.post(`${url}/${id}/interesse`, corpo, esperado);
    const ok = { itens: [itens[1].id], telefone: false, contato: "insta @quer" };
    await enviar(c.j1, f.anu, ok, 409);
    await enviar(c.j2, f.anu, { ...ok, itens: [] }, 400);
    await enviar(c.j2, f.anu, { ...ok, itens: [itens[0].id] }, 409);
    await enviar(c.j2, f.anu, { ...ok, contato: "" }, 400);
    const fora = await entrar("sakura@exemplo.com", "knodori123");
    await enviar(c.admin, f.anu, ok, 403);
    await enviar(fora, f.anu, { ...ok, contato: "de outra comunidade" }, 201);
    await fora.api("DELETE", `${url}/${f.anu}/interesse`);
    await enviar(c.j2, f.anu, ok, 201);
    await enviar(c.j2, f.anu, ok, 409);
    await enviar(c.gom, f.set, { itens: [], telefone: false, contato: "chat" }, 201);
    const [x, ...resto] = (await ver(c.j1, f.anu)).interesses;
    igual(resto.length, 0, "um interesse por pessoa");
    igual(
      [x.pessoa.username, x.itens.join(), x.contato].join(),
      `${c.j2.username},novo,insta @quer`,
      "o interesse",
    );
    igual(x.whatsapp, undefined, "telefone sem permissão");
    const deQuemQuer = await ver(c.j2, f.anu);
    igual(deQuemQuer.meuInteresse.itens.join(), itens[1].id, "o próprio interesse");
    for (const conta of [c.j2, c.gom]) {
      exigir(!JSON.stringify(await conta.get(url)).includes("@quer"), "contato para outra pessoa");
    }
    exigir(
      (await c.j1.get("/api/notificacoes")).some(
        (n) => n.linkUrl === "/club/shop?ver=meus" && n.message.includes("novo") && !n.comunidade,
      ),
      "quem vende não foi avisado",
    );
    igual((await c.j2.get("/api/auth/dados")).interesses_em_anuncios.length, 1, "na cópia");
    await c.j2.api("DELETE", `${url}/${f.anu}/interesse`);
    await c.j2.api("DELETE", `${url}/${f.anu}/interesse`, undefined, 404);
    igual((await ver(c.j1, f.anu)).interesses.length, 0, "interesse tirado");
    await enviar(c.j2, f.anu, ok, 201);
  });
  await passo("a administração oculta e devolve; o perfil mostra os anúncios", async () => {
    const noPerfil = async (conta) =>
      (await conta.get(`/api/perfis/${c.j1.username.slice(1)}`)).anuncios.length;
    igual(await noPerfil(c.j2), 2, "anúncios no perfil");
    const foto = (await ver(c.j2, f.anu)).fotos[0].url;
    await c.gom.post(`${url}/${f.anu}/ocultar`, {}, 403);
    await c.admin.post(`${url}/${f.anu}/ocultar`);
    await c.admin.post(`${url}/${f.anu}/ocultar`, {}, 409);
    igual(await ver(c.j2, f.anu), undefined, "oculto para os outros");
    await c.j2.get(foto, 404);
    await c.j1.get(foto);
    igual(await noPerfil(c.j2), 1, "oculto também no perfil");
    exigir((await ver(c.j1, f.anu)).oculto && (await ver(c.admin, f.anu)).oculto, "marcado");
    const avisos = await c.j1.get("/api/notificacoes");
    exigir(
      avisos.some((n) => n.type === "MODERACAO" && n.linkUrl === "/club/shop?ver=meus"),
      "quem anunciou não foi avisado",
    );
    await c.admin.post(`${url}/${f.anu}/mostrar`);
    exigir(!!(await ver(c.j2, f.anu)), "voltou");
    await c.j2.api("DELETE", `${url}/${f.set}`, undefined, 404);
    await c.j1.api("DELETE", `${url}/${f.set}`);
    await c.j1.api("DELETE", `${url}/${f.set}`, undefined, 404);
  });
  await passo(
    "repasse anunciado: só vale o que dá para repassar, e acompanha o pedido",
    async () => {
      const bia = await entrar("bia@exemplo.com", "knodori123");
      const marina = await entrar("marina@exemplo.com", "knodori123");
      const gom = await entrar("gom@knodori.app", "knodori123");
      const fora = await entrar("anak@exemplo.com", "knodori123");
      const refId = "it_av1";
      const dados = { origem: "CLAIM", refId, valor: 30, descricao: "sem uso", contato: "" };
      await marina.post(`${url}/repasse`, dados, 404); // não é dela
      await bia.post(`${url}/repasse`, { ...dados, valor: 0 }, 400);
      await bia.post(`${url}/repasse`, { ...dados, refId: "it_e42" }, 409); // já está em um envio
      const { id } = await bia.post(`${url}/repasse`, dados, 201);
      await bia.post(`${url}/repasse`, dados, 409); // um anúncio por item

      // Quem é de fora vê o item e a comunidade, sem a etapa; o interesse só vale lá dentro
      const deFora = await ver(fora, id);
      igual(deFora.titulo, "photocard avulsa winter", "o nome vem do registro");
      igual(deFora.repasse.comunidade.id, "com_01", "comunidade do item");
      igual(deFora.repasse.participo, false, "participa");
      exigir(!deFora.repasse.etapa && !deFora.repasse.refId, "dados de dentro para quem é de fora");
      const interesse = { itens: [deFora.itens[0].id], contato: "@ana.k", telefone: false };
      await fora.post(`${url}/${id}/interesse`, interesse, 409);
      igual((await fora.post("/api/club/comunidades/com_01/entrar")).entrou, true, "entrou");
      const deDentro = await ver(fora, id);
      exigir(deDentro.repasse.participo && deDentro.repasse.etapa, "etapa para quem participa");
      await fora.post(`${url}/${id}/interesse`, interesse);

      const edicao = { ...unit, titulo: "outro", itens: [{ nome: "outro", valor: 28 }] };
      await bia.api("PUT", `${url}/${id}`, edicao);
      const editado = await ver(bia, id);
      igual(
        `${editado.titulo}/${editado.itens[0].nome}/${editado.itens[0].valor}`,
        "photocard avulsa winter/photocard avulsa winter/28",
        "só o valor muda",
      );

      // A situação segue o repasse de verdade
      const situacao = async () => (await ver(bia, id)).itens[0].status;
      const pedir = () =>
        bia.post(
          "/api/repasses",
          formulario({ origem: "CLAIM", refId, destinatarioId: marina.id ?? "j3" }),
        );
      const pendente = async () =>
        (await gom.get("/api/repasses")).find((r) => r.refId === refId && r.status === "PENDENTE")
          .id;
      const eu = (await marina.get("/api/auth/me")).user.id;
      marina.id = eu;
      await pedir();
      igual(await situacao(), "RESERVADO", "com o pedido");
      await bia.post(`/api/repasses/${await pendente()}/cancelar`);
      igual(await situacao(), "DISPONIVEL", "cancelado");
      await pedir();
      await gom.post(`/api/repasses/${await pendente()}/confirmar`);
      igual(await situacao(), "VENDIDO", "confirmado");
      igual(await ver(fora, id), undefined, "vendido continua na página");
      const copia = (await bia.get("/api/auth/dados")).anuncios.find((a) => a.repasse);
      exigir(copia, "o repasse não está na cópia dos dados");
      await bia.api("DELETE", `${url}/${id}`);
    },
  );
  await passo(
    "comunidades: aberta entra na hora; trancada, só com código e aprovação",
    async () => {
      const lista = "/api/club/comunidades";
      const sakura = await entrar("sakura@exemplo.com", "knodori123");
      const lia = await entrar("lia@knodori.app", "knodori123");
      for (const x of [sakura, lia]) await x.post("/api/auth/comunidade", { id: "com_02" });
      const uma = await entrar("marina@exemplo.com", "knodori123");
      const outra = await entrar("lara@exemplo.com", "knodori123");
      const daLista = async (conta) => (await conta.get(lista)).find((m) => m.id === "com_02");
      const antes = await daLista(uma);
      igual(antes.trancada, false, "começa aberta");
      igual(antes.papel, undefined, "papel de quem é de fora");
      exigir(
        !/codigo|email|telefone|gom_id/i.test(JSON.stringify(antes)),
        "dado que não é público",
      );
      await uma.post(`${lista}/com_02/entrar`);
      await uma.post(`${lista}/com_02/entrar`, {}, 409);
      await uma.post(`${lista}/nao-existe/entrar`, {}, 404);
      const depois = await daLista(uma);
      igual(`${depois.papel}/${depois.joiners - antes.joiners}`, "JOINER/1", "depois de entrar");
      const { user } = await uma.post("/api/auth/comunidade", { id: "com_02", como: "JOINER" });
      igual(user.comunidadeId, "com_02", "comunidade aberta");
      exigir(
        (await sakura.get("/api/notificacoes")).some(
          (n) => n.title === "mais uma pessoa na comunidade",
        ),
        "a equipe não foi avisada",
      );
      await c.admin.post(`${lista}/com_02/entrar`, {}, 403);

      // Sair: a fila anda, a equipe fica sabendo, e a sessão passa para outra comunidade
      const { id: ceg } = await sakura.post("/api/cegs", {
        nome: "Para sair",
        prazo: "2099-12-31",
        status: "ABERTA",
        origem: "NACIONAL",
        itens: [{ codigo: "S1", nome: "Card de saída", valor: 10 }],
        agenda: { abreEm: new Date(Date.now() - 60_000).toISOString(), avisoMinutos: 0 },
      });
      await uma.post(`/api/cegs/${ceg}/mensagens`, { texto: "S1" });
      const noItem = async () =>
        (await sakura.get("/api/claims")).itens.find((i) => i.cegId === ceg).status;
      igual(await noItem(), "RESERVADO", "item na fila");
      await sakura.post(`${lista}/com_02/sair`, {}, 404);
      await lia.post(`${lista}/com_02/sair`, {}, 404);
      await uma.post(`${lista}/com_02/sair`);
      await uma.post(`${lista}/com_02/sair`, {}, 404);
      igual(await noItem(), "DISPONIVEL", "item depois da saída");
      igual((await daLista(uma)).papel, undefined, "papel depois de sair");
      igual(
        (await uma.get("/api/auth/me")).user.comunidadeId,
        "com_01",
        "comunidade depois de sair",
      );
      exigir(
        (await sakura.get("/api/notificacoes")).some(
          (n) => n.title === "uma pessoa saiu da comunidade",
        ),
        "a equipe não soube da saída",
      );
      igual((await uma.post(`${lista}/com_02/entrar`)).entrou, true, "volta");
      await uma.post(`${lista}/com_02/sair`);
      await sakura.api("DELETE", `/api/cegs/${ceg}?itens=EXCLUIR`);

      await trancar(lia, true, 403); // só quem é responsável
      await trancar(uma, true, 403);
      await trancar(sakura, true);
      igual((await daLista(outra)).trancada, true, "trancada");
      await outra.post(`${lista}/com_02/entrar`, {}, 409);
      const { codigoEntrada } = (await sakura.get("/api/comunidade")).comunidade;
      const pedido = await pedirEntrada(outra, codigoEntrada);
      igual((await daLista(outra)).pendente, true, "pendente");
      await sakura.post(`/api/comunidade/pedidos/${pedido}/recusar`);
      // Aberta de novo, quem teve o pedido recusado ainda passa pela equipe
      await trancar(sakura, false);
      igual((await outra.post(`${lista}/com_02/entrar`)).entrou, false, "recusada entrou direto");
      const terceira = c.j4;
      igual(
        (await terceira.post("/api/entrada", { codigo: codigoEntrada })).entrou,
        true,
        "código",
      );
    },
  );
  await passo(
    "social: perfis públicos da plataforma, com busca, sem privados nem admin",
    async () => {
      const fora = await entrar("sakura@exemplo.com", "knodori123");
      const buscar = async (texto, conta = fora) =>
        (await conta.get(`/api/social?busca=${encodeURIComponent(texto)}`)).pessoas;
      const achou = async (texto, conta) =>
        (await buscar(texto, conta)).some((p) => p.username === c.j1.username);
      exigir(await achou(c.j1.username), "gente de outra comunidade aparece");
      igual(await achou(c.j1.username, c.j1), false, "a própria pessoa");
      igual((await buscar("zzz ninguém")).length, 0, "busca sem resultado");
      await c.j1.api("PATCH", "/api/auth/perfil", { faves: "Álbum da KARINÃ" });
      exigir(await achou("karina album"), "busca sem acento, em qualquer ordem");
      const [p] = await buscar(c.j1.username);
      igual(Object.keys(p).sort().join(), "aVenda,avatarUrl,faves,nome,username", "só o público");
      await c.j1.api("PATCH", "/api/auth/perfil", { perfilPrivado: true, telefoneVisivel: true });
      igual(await achou(c.j1.username), false, "perfil privado fora da lista");
      const restrito = await fora.get(`/api/perfis/${c.j1.username.slice(1)}`);
      igual([restrito.telefone, restrito.anuncios.length].join(), ",0", "perfil restrito");
      await c.j1.api("PATCH", "/api/auth/perfil", { perfilPrivado: false, telefoneVisivel: false });
      const admin = (await c.admin.get("/api/auth/me")).user.username;
      igual((await buscar(admin)).length, 0, "administração fora da lista");
    },
  );
}

/** Toda rota GET sem parâmetro, com as contas dos mocks (dados variados). */
async function leituras(rotas) {
  const emails = ["admin@knodori.app", "gom@knodori.app", "lia@knodori.app", "bia@exemplo.com"];
  await Promise.all(
    emails.map((email) =>
      fluxo(`leituras de ${email}`, async () => {
        const conta = await entrar(email, "knodori123");
        await passo(`todas as leituras de ${email}`, async () => {
          for (const r of rotas) {
            if (!r.startsWith("GET ") || /[:]|google/.test(r)) continue;
            await conta.get(r.slice(4), [200, 403]);
          }
        });
      }),
    ),
  );
}

// ── Cobertura e integridade ─────────────────────────────────────────────────

/** Rotas declaradas em server/: rota("GET", "/api/…") e os `case "GET /api/auth/…"`. */
function rotasDeclaradas() {
  const achadas = new Set();
  for (const arquivo of readdirSync("server", { recursive: true })) {
    if (!String(arquivo).endsWith(".ts")) continue;
    const texto = readFileSync(join("server", String(arquivo)), "utf8");
    for (const m of texto.matchAll(/\brota\(\s*"([A-Z]+)",\s*"([^"]+)"/g)) {
      achadas.add(`${m[1]} ${m[2]}`);
    }
    for (const m of texto.matchAll(/(?:case|===) "([A-Z]+ \/api\/[^"]+)"/g)) achadas.add(m[1]);
  }
  return [...achadas].sort();
}
/** Falhas da auditoria de segurança de 31/12/2026: nenhuma pode voltar. */
async function seguranca() {
  const zerarLimites = () => noBanco("DELETE FROM tentativas_login");
  const login = (email, password, esperado, ip = "10.0.0.1") =>
    new Conta().api("POST", "/api/auth/login", { email, password }, esperado, {
      "cf-connecting-ip": ip,
    });
  const umDe = async (sql, ...v) => {
    const db = new DatabaseSync(arquivoDoBanco(), { readOnly: true });
    try {
      return db.prepare(sql).get(...v);
    } finally {
      db.close();
    }
  };
  const links = () => [...log.matchAll(/redefinir-senha#token=([\w-]+)/g)].map((m) => m[1]);
  const pedirLink = async (email) => {
    const antes = links().length;
    await new Conta().post("/api/auth/senha/esqueci", { email });
    for (let i = 0; i < 40 && links().length === antes; i++) {
      await new Promise((ok) => setTimeout(ok, 100));
    }
    exigir(links().length > antes, "o link de recuperação não foi gerado");
    return links().at(-1);
  };
  const comGps = (campos = {}) => {
    const form = formulario(campos, 0);
    form.append("arquivo", new Blob([JPEG_COM_GPS]), "f.jpg");
    return form;
  };
  const limpa = async (conta, url) => {
    const lida = Buffer.from(await conta.get(url));
    exigir(lida.length > 200, `${url}: a imagem voltou vazia`);
    exigir(!lida.includes("SEGREDOPHONE"), `${url}: ainda tem os metadados`);
  };

  zerarLimites();
  const v = await novaConta("seg");
  const admin = await entrar("admin@knodori.app", "knodori123");

  await passo("login: erros simultâneos não passam do limite, e o acerto não gasta", async () => {
    zerarLimites();
    for (let i = 0; i < 25; i++) await login(v.email, SENHA, 200, "10.0.0.9");
    const r = await Promise.all(
      Array.from({ length: 40 }, () => login(v.email, "errada123", [401, 429])),
    );
    const conferidas = r.filter((x) => /incorretos/.test(x.message)).length;
    igual(conferidas, 5, "senhas conferidas");
  });
  await passo("login: errar a senha de alguém não bloqueia a pessoa em outro lugar", async () => {
    await login(v.email, SENHA, 429);
    await login(v.email, SENHA, 200, "10.0.0.2");
    // Mesma rede IPv6, outro endereço: gasta as mesmas tentativas
    for (let i = 0; i < 5; i++) await login(v.email, "errada123", 401, `2001:db8:1:2::${i + 1}`);
    await login(v.email, SENHA, 429, "2001:db8:1:2:aaaa::1");
    await login(v.email, SENHA, 200, "2001:db8:1:3::1");
  });
  await passo("login: a soma dos IPs também tem limite, e a recuperação libera tudo", async () => {
    zerarLimites();
    for (let ip = 1; ip <= 10; ip++) {
      await Promise.all(
        Array.from({ length: 5 }, () => login(v.email, "errada123", 401, `10.1.0.${ip}`)),
      );
    }
    await login(v.email, SENHA, 429, "10.1.0.99");
    const token = await pedirLink(v.email);
    await new Conta().post("/api/auth/senha/redefinir", { token, novaSenha: SENHA });
    await login(v.email, SENHA, 200, "10.1.0.1");
  });
  await passo("cadastro: e-mail que já existe também gasta o limite", async () => {
    zerarLimites();
    const tentar = (e) =>
      new Conta().post("/api/auth/register", { email: v.email, password: SENHA }, e);
    for (let i = 0; i < 10; i++) await tentar(409);
    await tentar(429);
    zerarLimites();
  });
  await passo("trocar a senha derruba os links de recuperação", async () => {
    const token = await pedirLink(v.email);
    const dela = await entrar(v.email, SENHA);
    await dela.post("/api/auth/senha", { senhaAtual: SENHA, novaSenha: "outra1234" });
    const novo = { token, novaSenha: "invasor123" };
    await new Conta().post("/api/auth/senha/redefinir", novo, 400);
    await dela.post("/api/auth/senha", { senhaAtual: "outra1234", novaSenha: SENHA });
  });
  await passo("trocar o e-mail de uma conta pede a senha de admin e avisa", async () => {
    const { user } = await login(v.email, SENHA);
    const url = `/api/admin/usuarios/${user.id}`;
    const token = await pedirLink(v.email);
    const mudar = (dados, esperado) => admin.api("PATCH", url, dados, esperado);
    await mudar({ nome: "Só o nome", email: v.email });
    const novo = { nome: "Seg", email: "seg-novo@teste.invalid" };
    await mudar(novo, 400);
    await mudar({ ...novo, senha: "errada123" }, 400);
    await login(v.email, SENHA, 200);
    await mudar({ ...novo, senha: "knodori123" });
    await new Conta().post("/api/auth/senha/redefinir", { token, novaSenha: SENHA }, 400);
    exigir(log.includes(`[e-mail local] ${v.email} · o e-mail da sua conta`), "faltou o aviso");
    v.email = novo.email;
  });
  await passo("foto e capa: sem endereço de outro site e sem metadados", async () => {
    const dela = await entrar(v.email, SENHA);
    const mudar = (dados, esperado) => dela.api("PATCH", "/api/auth/perfil", dados, esperado);
    for (const url of [
      "https://rastreador.example/p.png",
      "https://evil.example/x.googleusercontent.com/a",
      "https://evil.example?.googleusercontent.com/a",
    ]) {
      await mudar({ avatarUrl: url }, 400);
      await mudar({ capaUrl: url }, 400);
    }
    await mudar({ avatarUrl: "https://lh3.googleusercontent.com/a/foto=s96-c" });
    const foto = `data:image/jpeg;base64,${JPEG_COM_GPS.toString("base64")}`;
    const { user } = await mudar({ avatarUrl: foto, capaUrl: foto });
    await limpa(dela, `/api/avatares/${user.id}`);
    const { capaUrl } = await dela.get(`/api/perfis/${user.username.slice(1)}`);
    const capa = Buffer.from(capaUrl.split(",")[1], "base64");
    exigir(capa.length > 200 && !capa.includes("SEGREDOPHONE"), "a capa ainda tem os metadados");
  });

  const gom = await entrar("gom@knodori.app", "knodori123");
  const ana = await entrar("ana@exemplo.com", "knodori123");
  await passo("chat, suporte e comprovante: imagens sem metadados", async () => {
    const chat = await ana.post("/api/conversas/com_01/mensagens", comGps({ texto: "foto" }));
    await limpa(gom, chat.imagens[0]);
    const sup = await ana.post(`/api/suporte/${ana.id}/mensagens`, comGps({ texto: "foto" }));
    await limpa(admin, sup.imagens[0]);
    const cmp = await ana.post("/api/comprovantes/PEDIDO_MERCARI/req_e2", comGps());
    await limpa(gom, `/api/comprovantes/${cmp.id}`);
  });
  await passo("mensagens, claims e pedidos em massa são freados", async () => {
    zerarLimites();
    const enviar = () =>
      ana.post("/api/conversas/com_01/mensagens", formulario({ texto: "oi" }, 0), [201, 429]);
    let aceitas = 0;
    for (let i = 0; i < 62; i++) if ((await enviar()).id) aceitas++;
    igual(aceitas, 60, "mensagens aceitas");
    // O freio de uma conta não segura as outras
    await gom.post(`/api/conversas/${ana.id}/mensagens`, formulario({ texto: "oi" }, 0));
    const cheio = (chave, n) =>
      noBanco(
        "INSERT OR REPLACE INTO tentativas_login (chave, falhas, janela_inicio) VALUES (?,?,?)",
        `${chave}:${ana.id}`,
        n,
        new Date().toISOString(),
      );
    const pedido = {
      linkMercari: "https://jp.mercari.com/item/m10000000099",
      valorJpy: 1000,
      itens: { photocard: 1 },
      formaPagamento: "pix",
      parcelas: 1,
    };
    cheio("pedido", 29);
    await ana.post("/api/pedidos", pedido, 201);
    await ana.post("/api/pedidos", pedido, 429);
    const { itens } = await ana.get("/api/vitrine/avulsos").then((r) => ({ itens: r.itens ?? r }));
    exigir(itens.length > 0, "os mocks não têm item avulso à venda");
    cheio("claim", 120);
    await ana.post(`/api/vitrine/avulsos/${itens[0].id}/claims`, {}, 429);
    zerarLimites();
  });
  await passo("cobranças das comunidades não vão para a administração", async () => {
    const cobradas = (lista) => lista.flatMap((x) => x.cobrancas ?? []).length;
    exigir(cobradas(await gom.get("/api/cegs")) > 0, "a equipe deixou de ver as cobranças");
    igual(cobradas(await admin.get("/api/cegs")), 0, "cobranças vistas pela administração");
  });
  await passo("envio com comprovante não pode ser cancelado", async () => {
    const { envios: lista } = await gom.get("/api/envios");
    const e = lista.find((x) => x.id === "env_e1");
    igual(e.status, "COTACAO_ENVIADA", "etapa do envio de exemplo");
    const dona = await umDe("SELECT joiner_id FROM envios WHERE id = 'env_e1'");
    igual(dona.joiner_id, ana.id, "de quem é o envio de exemplo");
    await ana.post("/api/comprovantes/ENVIO/env_e1", formulario());
    await gom.api("DELETE", "/api/envios/env_e1", undefined, 409);
    await gom.post("/api/envios/env_e1/pagamento");
    await gom.api("DELETE", "/api/envios/env_e1", undefined, 409);
    igual(
      (await ana.get("/api/envios")).envios.some((x) => x.id === "env_e1"),
      true,
      "o envio",
    );
  });
  await passo("remoção e banimento tiram os claims da fila", async () => {
    const sakura = await entrar("sakura@exemplo.com", "knodori123");
    const comunidade = { com_01: gom, com_02: sakura };
    const itens = {};
    for (const [com, dona] of Object.entries(comunidade)) {
      itens[com] = (await dona.post("/api/banco-itens", { nome: `Fila ${com}`, valor: 10 })).id;
    }
    const naFila = async (conta) => {
      const { n } = await umDe(
        "SELECT COUNT(*) AS n FROM claims WHERE joiner_id = ? AND status = 'PENDENTE'",
        conta.id,
      );
      return n;
    };
    const comClaims = async (apelido) => {
      const conta = await novaConta(apelido);
      for (const com of Object.keys(comunidade)) {
        await conta.post(`/api/club/comunidades/${com}/entrar`);
        await conta.post("/api/auth/comunidade", { id: com });
        await conta.post(`/api/vitrine/avulsos/${itens[com]}/claims`, {}, 201);
      }
      igual(await naFila(conta), 2, "claims na fila antes");
      return conta;
    };
    const moderar = async (tipo, conta) => {
      const motivo = "motivo de teste com mais de quinze letras";
      await gom.post("/api/moderacao", { tipo, joinerId: conta.id, motivo });
      const { id } = (await admin.get("/api/moderacao")).find(
        (x) => x.joinerId === conta.id && x.status === "PENDENTE",
      );
      await admin.post(`/api/moderacao/${id}/aprovar`);
    };
    const situacao = async (com) =>
      (await umDe("SELECT status FROM ceg_items WHERE banco_id = ?", itens[com])).status;

    const banida = await comClaims("fila1");
    const removida = await comClaims("fila2");
    await moderar("BANIMENTO", banida);
    igual(await naFila(banida), 0, "claims de quem foi banido");
    igual(await situacao("com_01"), "RESERVADO", "item que ainda tem fila");
    await moderar("REMOCAO", removida);
    igual(await naFila(removida), 1, "a remoção só vale na comunidade que pediu");
    igual(await situacao("com_01"), "DISPONIVEL", "item sem ninguém na fila");
    igual(await situacao("com_02"), "RESERVADO", "item da outra comunidade");
  });
  await passo("upload maior do que a rota aproveita é recusado antes de ler", async () => {
    const form = formulario({ sobra: "x".repeat(5 * 1024 * 1024) });
    await gom.post("/api/comunidade/logo", form, 413);
  });
  await passo("excluir a conta limpa a moderação", async () => {
    const dela = await entrar(v.email, SENHA);
    noBanco(
      `INSERT INTO moderacao_solicitacoes (id, tipo, joiner_id, comunidade_id, motivo, status,
         solicitado_por_id, resposta) VALUES ('mod_seg','REMOCAO',?,'com_01',?,'RECUSADA','usr_gom_01',?)`,
      dela.id,
      "a Fulana de Tal mora na rua X",
      "Fulana de Tal",
    );
    await excluirDeVez(dela);
    const r = await umDe("SELECT * FROM moderacao_solicitacoes WHERE id = 'mod_seg'");
    exigir(!JSON.stringify(r).includes("Fulana"), "o texto da moderação ficou");
    const { n } = await umDe(
      "SELECT COUNT(*) AS n FROM tentativas_login WHERE instr(chave, ?) > 0",
      dela.id,
    );
    igual(n, 0, "contagens com o id da conta");
  });
}

/** Dependem de serviço externo. */
const NAO_TESTAVEIS = [/google/, /\/api\/push\//];

function arquivoDoBanco() {
  const pasta = join(estado, "v3", "d1");
  const arquivo = readdirSync(pasta, { recursive: true })
    .map(String)
    .find((a) => a.endsWith(".sqlite") && !a.includes("metadata"));
  return join(pasta, arquivo);
}

/** Para o que depende de dias passados: muda a data direto no banco. */
function noBanco(sql, ...valores) {
  const db = new DatabaseSync(arquivoDoBanco());
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    db.prepare(sql).run(...valores);
  } finally {
    db.close();
  }
}

const haDias = (dias) => new Date(Date.now() - dias * 86_400_000).toISOString();
/** O prazo da exclusão é de 30 dias: põe a data do pedido no passado. */
const vencerPrazo = (id, dias) =>
  noBanco("UPDATE users SET exclusao_pedida_em = ? WHERE id = ?", haDias(dias), id);

async function rodarCron() {
  igual((await fetch(`${base}/cdn-cgi/handler/scheduled`)).status, 200, "execução do cron");
}

async function excluirDeVez(conta) {
  await conta.post("/api/auth/excluir", { senha: SENHA });
  vencerPrazo(conta.id, 31);
  await rodarCron();
  await conta.get("/api/auth/me", 401);
}

function conferirArquivo() {
  const db = new DatabaseSync(arquivoDoBanco(), { readOnly: true });
  try {
    const fk = db.prepare("PRAGMA foreign_key_check").all();
    registrar(
      "chaves estrangeiras íntegras depois dos fluxos",
      fk.length ? `${fk.length} linha(s) órfã(s), ex.: ${JSON.stringify(fk[0])}` : undefined,
    );
    const [{ integrity_check: ok }] = db.prepare("PRAGMA integrity_check").all();
    registrar("integridade do arquivo do banco", ok === "ok" ? undefined : ok);
  } finally {
    db.close();
  }
}

// ── Execução ────────────────────────────────────────────────────────────────

const rotas = rotasDeclaradas();
try {
  const pronto = await fluxo("ambiente", async () => {
    await passo("migrações aplicadas do zero", () => d1(["migrations", "apply", "knodori-db"]));
    await passo("mocks carregados", async () => {
      const sql = ["01-base", "02-contas", "03-exemplos"].map((a) =>
        readFileSync(`mocks/${a}.sql`, "utf8"),
      );
      for (const doc of ["TERMOS", "GOM"]) {
        sql.push(`INSERT OR IGNORE INTO aceites (user_id, documento, versao, maior_idade)
          SELECT id, '${doc}', '${versao(doc)}', 1 FROM users WHERE onboarding_ok = 1;`);
      }
      const arquivo = join(tmp, "mocks.sql");
      writeFileSync(arquivo, sql.join("\n"));
      await d1(["execute", "knodori-db", "--file", arquivo]);
    });
    await passo("Worker no ar", subirWorker);
  });
  if (pronto && (await fluxo("contas", contas))) {
    // Fluxos que não dependem um do outro rodam juntos
    const [a, b] = await Promise.all([
      fluxo("claims", claims),
      fluxo("mercari", mercari),
      fluxo("banco de itens", bancoDeItens),
      fluxo("mensagens", mensagens),
      fluxo("dori.club", joinerShop),
      leituras(rotas),
    ]);
    await fluxo("CEG e chat", cegEChat);
    if (a && b) await fluxo("envios", envios);
    else registrar("envios", "não rodou: depende de claims e mercari");
    await fluxo("equipe e moderação", equipeEModeracao);
    await fluxo("conta própria", contaPropria);
    await fluxo("idades", idades);
    if (a && b) await fluxo("várias contas e comunidades", variasContas);
    if (a && b) await fluxo("acesso", acesso);
    else registrar("acesso entre comunidades", "não rodou: depende de claims e mercari");
    await fluxo("segurança", seguranca);
  }
  await pararWorker();
  // O Windows pode demorar a soltar o arquivo: só o erro de E/S é tentado de novo
  for (let i = 0; pronto; i++) {
    try {
      conferirArquivo();
      break;
    } catch (e) {
      const ocupado = /disk I\/O|locked|unable to open/.test(e.message);
      if (ocupado && i < 10) await new Promise((ok) => setTimeout(ok, 500));
      else {
        registrar("integridade do arquivo do banco", e.message);
        break;
      }
    }
  }
  const erros = log.split("\n").filter((l) => /\[ERROR\]|D1_ERROR|SQLITE_/.test(l));
  registrar("nenhum erro no log do Worker", erros.slice(0, 5).join(" | ") || undefined);
} finally {
  await pararWorker();
  // Só a pasta temporária criada por este script
  // O Windows pode demorar a soltar os arquivos do Worker encerrado
  for (let i = 0; i < 20; i++) {
    try {
      rmSync(tmp, { recursive: true, force: true });
      break;
    } catch (e) {
      if (i === 19) console.log(`(não deu para apagar a pasta temporária ${tmp}: ${e.code})`);
      else await new Promise((ok) => setTimeout(ok, 500));
    }
  }
}

const padrao = (r) => new RegExp(`^${r.replace(/:[a-z]+/gi, "[^/]+")}$`);
const semTeste = rotas.filter(
  (r) => !NAO_TESTAVEIS.some((n) => n.test(r)) && ![...chamadas].some((x) => padrao(r).test(x)),
);
const falhas = resultados.filter((r) => r.erro);
for (const r of resultados)
  console.log(`${r.erro ? "FALHOU" : "ok    "} ${r.nome}${r.erro ? `\n         ${r.erro}` : ""}`);
console.log(`\nrotas declaradas: ${rotas.length}`);
console.log(
  `sem teste possível aqui (conferir no código): ${rotas.filter((r) => NAO_TESTAVEIS.some((n) => n.test(r))).join(", ")}`,
);
console.log(`sem cobertura neste script: ${semTeste.join(", ") || "nenhuma"}`);
console.log(
  `\n${falhas.length ? `${falhas.length} FALHA(S)` : "TUDO CERTO"} · ${resultados.length} verificações · ${Math.round((Date.now() - inicio) / 1000)} s`,
);
process.exitCode = falhas.length ? 1 : 0;
