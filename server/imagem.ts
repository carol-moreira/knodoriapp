/** Fotos do app: leitura do formulário e limpeza do R2. */

import { MAX_IMAGEM_BYTES } from "../src/app/lib/mensagens-types";
import { lerArquivos } from "./comprovantes";
import type { WorkerEnv } from "./http";

/** Imagens do formulário conferidas pelo conteúdo, com até 4 MB e sem metadados. */
export const lerImagens = (request: Request, max: number) =>
  lerArquivos(request, { max, soImagens: true, maxPorImagem: MAX_IMAGEM_BYTES });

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
