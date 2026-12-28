/** Web Push sem dependências: criptografia do conteúdo (RFC 8291) e assinatura VAPID (RFC 8292). */

import { deB64Url, paraB64Url } from "./auth/cripto";

const enc = new TextEncoder();
const EC = { name: "ECDH", namedCurve: "P-256" } as const;

const juntar = (...partes: Uint8Array[]): Uint8Array => {
  const r = new Uint8Array(partes.reduce((t, p) => t + p.length, 0));
  let i = 0;
  for (const p of partes) {
    r.set(p, i);
    i += p.length;
  }
  return r;
};

async function hkdf(sal: Uint8Array, ikm: Uint8Array, info: Uint8Array, bytes: number) {
  const chave = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "HKDF", hash: "SHA-256", salt: sal, info },
      chave,
      bytes * 8,
    ),
  );
}

export interface Inscricao {
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** Corpo `aes128gcm`. `fixo` existe só para conferir com os valores de exemplo da RFC. */
export async function criptografar(
  alvo: Pick<Inscricao, "p256dh" | "auth">,
  texto: string,
  fixo?: { par: CryptoKeyPair; sal: Uint8Array },
): Promise<Uint8Array> {
  const publicaDela = deB64Url(alvo.p256dh);
  const par =
    fixo?.par ?? ((await crypto.subtle.generateKey(EC, true, ["deriveBits"])) as CryptoKeyPair);
  const sal = fixo?.sal ?? crypto.getRandomValues(new Uint8Array(16));
  const minha = new Uint8Array(
    (await crypto.subtle.exportKey("raw", par.publicKey)) as ArrayBuffer,
  );
  const segredo = new Uint8Array(
    await crypto.subtle.deriveBits(
      {
        name: "ECDH",
        public: await crypto.subtle.importKey("raw", publicaDela, EC, false, []),
      } as unknown as SubtleCryptoDeriveKeyAlgorithm,
      par.privateKey,
      256,
    ),
  );
  const ikm = await hkdf(
    deB64Url(alvo.auth),
    segredo,
    juntar(enc.encode("WebPush: info\0"), publicaDela, minha),
    32,
  );
  const [cek, nonce] = await Promise.all([
    hkdf(sal, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16),
    hkdf(sal, ikm, enc.encode("Content-Encoding: nonce\0"), 12),
  ]);
  const chave = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const cifrado = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: nonce },
      chave,
      // 0x02 marca o último (e único) bloco
      juntar(enc.encode(texto), new Uint8Array([2])),
    ),
  );
  // sal · tamanho do bloco (4096) · tamanho da chave · chave pública do servidor · conteúdo
  return juntar(sal, new Uint8Array([0, 0, 16, 0, minha.length]), minha, cifrado);
}

export interface Vapid {
  publica: string;
  privada: string;
  contato: string;
}

/** Cabeçalho Authorization: prova ao serviço de push que o envio é deste servidor. */
export async function assinarVapid(v: Vapid, endpoint: string): Promise<string> {
  const pub = deB64Url(v.publica);
  const chave = await crypto.subtle.importKey(
    "jwk",
    {
      kty: "EC",
      crv: "P-256",
      x: paraB64Url(pub.slice(1, 33)),
      y: paraB64Url(pub.slice(33, 65)),
      d: v.privada,
    },
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  const b64 = (o: unknown) => paraB64Url(enc.encode(JSON.stringify(o)));
  const corpo =
    b64({ typ: "JWT", alg: "ES256" }) +
    "." +
    b64({
      aud: new URL(endpoint).origin,
      exp: Math.floor(Date.now() / 1000) + 12 * 3600,
      sub: v.contato,
    });
  const assinatura = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    chave,
    enc.encode(corpo),
  );
  return `vapid t=${corpo}.${paraB64Url(new Uint8Array(assinatura))}, k=${v.publica}`;
}
