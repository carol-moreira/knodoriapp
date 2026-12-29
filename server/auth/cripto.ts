/**
 * Primitivas criptográficas da autenticação (WebCrypto, sem dependências).
 *
 * Senha: PBKDF2-SHA256 com sal aleatório de 16 bytes. 100.000 iterações é o máximo que o
 * runtime dos Workers aceita; o número fica gravado no hash, então dá para subir depois sem
 * invalidar as senhas antigas.
 */

const ITERACOES = 100_000;
const PREFIXO = "pbkdf2_sha256";
const enc = new TextEncoder();

const paraB64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const deB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export const paraB64Url = (bytes: Uint8Array) =>
  paraB64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export function deB64Url(s: string): Uint8Array {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
  return deB64(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
}

/** Token aleatório com 32 bytes de entropia (base64url). */
export const tokenAleatorio = (bytes = 32) =>
  paraB64Url(crypto.getRandomValues(new Uint8Array(bytes)));

export async function sha256Hex(texto: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(texto)));
  return [...digest].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function sha256B64Url(texto: string): Promise<string> {
  return paraB64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(texto))));
}

async function derivar(senha: string, sal: Uint8Array, iteracoes: number): Promise<Uint8Array> {
  const chave = await crypto.subtle.importKey("raw", enc.encode(senha), "PBKDF2", false, [
    "deriveBits",
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: sal, iterations: iteracoes },
    chave,
    256,
  );
  return new Uint8Array(bits);
}

/** Comparação em tempo constante (não vaza em quantos bytes os valores diferem). */
function iguais(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export async function gerarHashSenha(senha: string): Promise<string> {
  const sal = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derivar(senha, sal, ITERACOES);
  return `${PREFIXO}$${ITERACOES}$${paraB64(sal)}$${paraB64(hash)}`;
}

export async function conferirSenha(senha: string, armazenado: string): Promise<boolean> {
  const [prefixo, iter, sal, hash] = armazenado.split("$");
  const iteracoes = Number(iter);
  if (prefixo !== PREFIXO || !Number.isInteger(iteracoes) || iteracoes < 1 || !sal || !hash) {
    return false;
  }
  return iguais(await derivar(senha, deB64(sal), iteracoes), deB64(hash));
}

/**
 * Hash descartável usado quando o e-mail não existe: o login gasta o mesmo tempo nos dois
 * casos, então não dá para descobrir quais e-mails têm conta medindo a resposta.
 */
let hashFicticio: string | null = null;
export async function gastarTempoDeSenha(senha: string): Promise<void> {
  hashFicticio ??= await gerarHashSenha("knodori-hash-ficticio");
  await conferirSenha(senha, hashFicticio);
}
