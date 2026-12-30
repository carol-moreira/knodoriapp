import { MAX_IMAGEM_BYTES, TIPOS_IMAGEM } from "./mensagens-types";

const LADO_MAX = 2048;

/** Imagem escolhida para envio. Foto acima de 4 MB é reduzida; lança Error com o texto da tela. */
export async function prepararImagem(arquivo: File): Promise<File> {
  if (!TIPOS_IMAGEM.includes(arquivo.type)) {
    throw new Error("selecione apenas imagens (JPG, PNG, WebP).");
  }
  if (arquivo.size <= MAX_IMAGEM_BYTES) return arquivo;
  const menor = await reduzir(arquivo).catch(() => null);
  if (!menor || menor.size > MAX_IMAGEM_BYTES) {
    throw new Error(`${arquivo.name} é muito grande. máximo 4 MB por imagem.`);
  }
  return menor;
}

const LADO_LOGO = 256;

/** Logo quadrada em PNG: a imagem inteira, centralizada, sem corte. */
export async function prepararLogo(arquivo: File): Promise<File> {
  if (!TIPOS_IMAGEM.includes(arquivo.type)) {
    throw new Error("selecione apenas imagens (JPG, PNG, WebP).");
  }
  const imagem = await createImageBitmap(arquivo).catch(() => null);
  if (!imagem) throw new Error("não deu para ler a imagem. tente outra.");
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = LADO_LOGO;
  const escala = LADO_LOGO / Math.max(imagem.width, imagem.height);
  const [w, h] = [imagem.width * escala, imagem.height * escala];
  const ctx = canvas.getContext("2d");
  if (ctx) ctx.imageSmoothingQuality = "high";
  ctx?.drawImage(imagem, (LADO_LOGO - w) / 2, (LADO_LOGO - h) / 2, w, h);
  imagem.close();
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/png"));
  if (!blob) throw new Error("não deu para ler a imagem. tente outra.");
  return new File([blob], "logo.png", { type: "image/png" });
}

async function reduzir(arquivo: File): Promise<File | null> {
  const imagem = await createImageBitmap(arquivo);
  try {
    const escala = Math.min(1, LADO_MAX / Math.max(imagem.width, imagem.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(imagem.width * escala);
    canvas.height = Math.round(imagem.height * escala);
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    // JPEG não tem transparência
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(imagem, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", 0.85));
    return blob && new File([blob], "foto.jpg", { type: "image/jpeg" });
  } finally {
    imagem.close();
  }
}
