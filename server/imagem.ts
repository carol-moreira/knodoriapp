/**
 * Tira os metadados de uma imagem (localização, aparelho, data, comentários, miniatura) sem mexer
 * nos pixels. É por lista do que fica: bloco desconhecido sai. Do EXIF sobra só a orientação do
 * JPEG, senão a foto do celular apareceria deitada.
 */

import type { ComprovanteTipo } from "../src/app/lib/comprovante";
import { MAX_IMAGEM_BYTES } from "../src/app/lib/mensagens-types";
import { lerArquivos } from "./comprovantes";
import { ErroHttp, type WorkerEnv } from "./http";

/** Imagens do formulário conferidas pelo conteúdo, com até 4 MB e sem metadados. */
export async function lerImagens(request: Request, max: number) {
  const { arquivos, campos } = await lerArquivos(request, { max, soImagens: true });
  if (arquivos.some((a) => a.bytes.byteLength > MAX_IMAGEM_BYTES)) {
    throw new ErroHttp(413, "imagem muito grande. máximo 4 MB por imagem.");
  }
  const limpas = arquivos.map((a) => ({ ...a, bytes: semMetadados(a.bytes, a.tipo) }));
  return { arquivos: limpas, campos };
}

/** Apaga do R2 fotos que o banco já não usa. Uma falha fica no log, para apagar à mão. */
export const apagarFotos = async (env: WorkerEnv, chaves: string[]) => {
  // O R2 apaga até 1000 por chamada
  for (let i = 0; i < chaves.length; i += 1000) {
    const parte = chaves.slice(i, i + 1000);
    await env.ARQUIVOS.delete(parte).catch((e) =>
      console.error("imagem: fotos que sobraram no R2", parte, e),
    );
  }
};

const ilegivel = () => new ErroHttp(400, "não deu para ler a imagem. tente outra.");

const ascii = (b: Uint8Array, de: number, n: number) =>
  String.fromCharCode(...b.subarray(de, de + n));

function juntar(partes: Uint8Array[]): ArrayBuffer {
  const saida = new Uint8Array(partes.reduce((t, p) => t + p.length, 0));
  let i = 0;
  for (const p of partes) {
    saida.set(p, i);
    i += p.length;
  }
  return saida.buffer;
}

export function semMetadados(bytes: ArrayBuffer, tipo: ComprovanteTipo): ArrayBuffer {
  const b = new Uint8Array(bytes);
  if (tipo === "image/jpeg") return jpeg(b);
  if (tipo === "image/png") return png(b);
  if (tipo === "image/webp") return webp(b);
  throw ilegivel();
}

// ── JPEG ────────────────────────────────────────────────────────────────────

/** Orientação (2 a 8) do bloco Exif; 1 se não houver ou se ele estiver quebrado. */
function orientacao(seg: Uint8Array): number {
  const tiff = 10; // FF E1, tamanho (2), "Exif\0\0"
  if (seg.length < tiff + 8) return 1;
  const v = new DataView(seg.buffer, seg.byteOffset, seg.length);
  const le = v.getUint16(tiff) === 0x4949;
  const ifd = tiff + v.getUint32(tiff + 4, le);
  if (ifd + 2 > seg.length) return 1;
  const n = v.getUint16(ifd, le);
  for (let i = 0; i < n; i++) {
    const p = ifd + 2 + i * 12;
    if (p + 12 > seg.length) return 1;
    if (v.getUint16(p, le) !== 0x0112) continue;
    const o = v.getUint16(p + 8, le);
    return o >= 1 && o <= 8 ? o : 1;
  }
  return 1;
}

/** Bloco Exif só com a orientação. */
// prettier-ignore
const exifDe = (o: number) => new Uint8Array([
  0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, // "Exif"
  0x4d, 0x4d, 0, 42, 0, 0, 0, 8, // cabeçalho TIFF
  0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, o, 0, 0, // uma entrada: orientação
  0, 0, 0, 0,
]);

function jpeg(b: Uint8Array): ArrayBuffer {
  const partes = [b.subarray(0, 2)];
  let giro = 1;
  let temImagem = false;
  let i = 2;
  while (i < b.length) {
    if (b[i] !== 0xff) throw ilegivel();
    const marca = b[i + 1];
    if (marca === 0xff) {
      i++; // preenchimento
      continue;
    }
    if (marca === 0xd9) break; // fim: o que vier depois (outra imagem, dados do aparelho) sai
    if (i + 4 > b.length) throw ilegivel();
    const fim = i + 2 + ((b[i + 2] << 8) | b[i + 3]);
    if (fim < i + 4 || fim > b.length) throw ilegivel();
    const seg = b.subarray(i, fim);
    if (marca === 0xe1 && ascii(seg, 4, 4) === "Exif") giro = orientacao(seg);
    const app = marca >= 0xe0 && marca <= 0xef;
    const fica =
      // JFIF, perfil de cor e o marcador de cores da Adobe
      (marca === 0xe0 && ascii(seg, 4, 4) === "JFIF") ||
      (marca === 0xe2 && ascii(seg, 4, 11) === "ICC_PROFILE") ||
      (marca === 0xee && ascii(seg, 4, 5) === "Adobe") ||
      (!app && marca !== 0xfe); // 0xfe = comentário
    if (fica) partes.push(seg);
    i = fim;
    if (marca !== 0xda) continue;
    // Dados da imagem: vão até o próximo marcador que não seja FF00 nem reinício (D0 a D7)
    temImagem = true;
    const inicio = i;
    for (;;) {
      i = b.indexOf(0xff, i);
      if (i < 0 || i + 1 >= b.length) i = b.length;
      else if (b[i + 1] === 0 || (b[i + 1] & 0xf8) === 0xd0) {
        i += 2;
        continue;
      }
      break;
    }
    partes.push(b.subarray(inicio, i));
  }
  if (!temImagem) throw ilegivel();
  if (giro > 1) partes.splice(1, 0, exifDe(giro));
  partes.push(new Uint8Array([0xff, 0xd9]));
  return juntar(partes);
}

// ── PNG ─────────────────────────────────────────────────────────────────────

const PNG_FICA = new Set(
  // prettier-ignore
  ["IHDR", "PLTE", "IDAT", "IEND", "tRNS", "gAMA", "cHRM", "sRGB", "iCCP", "cICP", "sBIT", "bKGD",
   "pHYs", "acTL", "fcTL", "fdAT"],
);

function png(b: Uint8Array): ArrayBuffer {
  const v = new DataView(b.buffer, b.byteOffset, b.length);
  const partes = [b.subarray(0, 8)];
  for (let i = 8; i + 12 <= b.length;) {
    const tipo = ascii(b, i + 4, 4);
    const fim = i + 12 + v.getUint32(i);
    if (fim > b.length) break;
    if (PNG_FICA.has(tipo)) partes.push(b.subarray(i, fim));
    if (tipo === "IEND") return juntar(partes);
    i = fim;
  }
  throw ilegivel();
}

// ── WebP ────────────────────────────────────────────────────────────────────

const WEBP_FICA = new Set(["VP8 ", "VP8L", "VP8X", "ALPH", "ANIM", "ANMF", "ICCP"]);
/** Bits do VP8X que anunciam EXIF e XMP. */
const EXIF_E_XMP = 0x08 | 0x04;

function webp(b: Uint8Array): ArrayBuffer {
  const v = new DataView(b.buffer, b.byteOffset, b.length);
  const partes = [b.slice(0, 12)];
  let temImagem = false;
  for (let i = 12; i + 8 <= b.length;) {
    const tipo = ascii(b, i, 4);
    const tamanho = v.getUint32(i + 4, true);
    const fim = i + 8 + tamanho + (tamanho % 2);
    if (i + 8 + tamanho > b.length) throw ilegivel();
    if (WEBP_FICA.has(tipo)) {
      const bloco = b.slice(i, fim);
      if (tipo === "VP8X") bloco[8] &= ~EXIF_E_XMP;
      partes.push(bloco);
      temImagem ||= tipo === "VP8 " || tipo === "VP8L" || tipo === "ANMF";
    }
    i = fim;
  }
  if (!temImagem) throw ilegivel();
  const total = partes.reduce((t, p) => t + p.length, 0);
  new DataView(partes[0].buffer).setUint32(4, total - 8, true);
  return juntar(partes);
}
