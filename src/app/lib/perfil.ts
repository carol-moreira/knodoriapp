/** Perfil público: resposta de GET /api/perfis/:username. Nunca inclui e-mail, telefone ou role. */
export interface PerfilPublico {
  nome: string;
  username: string; // com @
  avatarUrl: string | null;
  capaUrl: string | null;
  faves: string | null;
  wishlistUrl: string | null;
  desde: string; // ISO
  /** É o perfil de quem está logada. */
  meu: boolean;
}

/** O servidor aceita imagens de até ~700 KB (guardadas no banco). */
const MAX_IMAGEM_BYTES = 700 * 1024;

/** Lê uma imagem escolhida pela pessoa como data URL; rejeita com a mensagem para a tela. */
export function lerImagem(file: File): Promise<string> {
  if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) {
    return Promise.reject(new Error("selecione uma imagem (JPG, PNG, WebP ou GIF)."));
  }
  if (file.size > MAX_IMAGEM_BYTES) {
    return Promise.reject(new Error("imagem muito grande. máximo 700 KB."));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error("não foi possível ler a imagem."));
    reader.readAsDataURL(file);
  });
}

/** Link http(s) válido (mesma regra do servidor). */
export function linkHttp(valor: string): boolean {
  try {
    const url = new URL(valor);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

/** "@ana.k" → ["/perfil", "ana.k"], para routerLink. */
export const rotaPerfil = (username: string) => ["/perfil", username.replace(/^@/, "")];
