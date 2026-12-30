import { Injectable, inject } from "@angular/core";
import type {
  AcaoEmMassa,
  ItemBanco,
  NovoItemBanco,
  ResultadoEmMassa,
} from "@/lib/banco-itens-types";
import { ApiService } from "./api.service";

/**
 * Banco de itens da comunidade da GOM logada: cadastro, edição e exclusão.
 * Atrelar a uma CEG é com o ClaimsService (`atrelarDoBanco`), que é quem cria os CegItems; o
 * vínculo é lido de lá (`itemDoBanco`). Este service não injeta o ClaimsService.
 */
@Injectable({ providedIn: "root" })
export class BancoItensService {
  private readonly api = inject(ApiService);

  /** Itens da comunidade, mais recentes primeiro. */
  readonly recurso = this.api.recurso<ItemBanco[]>("/api/banco-itens", [], { roles: ["GOM"] });
  readonly itens = this.recurso.valor;

  porId(id: string): ItemBanco | undefined {
    return this.itens().find((i) => i.id === id);
  }

  /** Cadastra um ou mais, todos ou nenhum, e devolve na mesma ordem, com o código ("ITM-0006"). */
  adicionar(itens: NovoItemBanco[]): Promise<Pick<ItemBanco, "id" | "codigo" | "nome">[]> {
    return this.api.post("/api/banco-itens/em-lote", itens);
  }

  /** Edita os dados do banco. Não mexe nos CegItems já criados (cada CEG tem o seu valor). */
  atualizar(id: string, dados: NovoItemBanco): Promise<void> {
    return this.api.patch(`/api/banco-itens/${id}`, dados);
  }

  /** Inclui fotos no item, sem limite. */
  incluirFotos(id: string, fotos: File[]): Promise<void> {
    return this.api.enviarImagens(`/api/banco-itens/${id}/fotos`, fotos);
  }

  excluirFoto(fotoId: string): Promise<void> {
    return this.api.delete(`/api/item-fotos/${fotoId}`);
  }

  /** Uma ação em vários itens (ids do banco). Os que não podem mudar voltam em `ignorados`. */
  emMassa(ids: string[], acao: AcaoEmMassa, cegId?: string): Promise<ResultadoEmMassa> {
    return this.api.post("/api/banco-itens/em-massa", { ...acao, ids, cegId });
  }

  /** Exclui do banco. O servidor recusa se o item estiver em uma CEG. */
  remover(id: string): Promise<void> {
    return this.api.delete(`/api/banco-itens/${id}`);
  }
}
