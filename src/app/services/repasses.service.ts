import { Injectable, computed, inject } from "@angular/core";
import type { OrigemItem } from "@/lib/envios-types";
import type { JoinerCadastro, SolicitacaoRepasse } from "@/lib/repasse-types";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { ConfirmService } from "@/shared/confirm-dialog/confirm.service";
import { ApiService, ErroApi } from "./api.service";

export interface NovaSolicitacaoRepasse {
  origem: OrigemItem;
  refId: string;
  destinatarioId: string;
  observacao?: string;
  comprovante: File;
}

/** Repasses de item pago (joiner → joiner). GOM: os da comunidade; joiner: os que ela pediu. */
@Injectable({ providedIn: "root" })
export class RepassesService {
  private readonly api = inject(ApiService);
  private readonly avisos = inject(AvisosService);
  private readonly confirm = inject(ConfirmService);

  readonly recurso = this.api.recurso<SolicitacaoRepasse[]>("/api/repasses", [], {
    roles: ["GOM", "JOINER"],
  });
  readonly solicitacoes = this.recurso.valor;

  readonly pendentes = computed(() => this.solicitacoes().filter((s) => s.status === "PENDENTE"));

  /** Pedido mercari ou item de CEG → repasse pendente (bloqueia outro para o mesmo item). */
  readonly pendentePorItem = computed(
    () =>
      new Map(
        this.pendentes()
          .filter((s) => s.refId)
          .map((s) => [s.refId as string, s]),
      ),
  );

  pendentesDaCeg(cegId: string): number {
    return this.pendentes().filter((s) => s.cegId === cegId).length;
  }

  /** Joiner da mesma comunidade com esse @ exato, ou null. */
  async buscarJoiner(username: string): Promise<JoinerCadastro | null> {
    try {
      return await this.api.get<JoinerCadastro>(
        `/api/joiners/${encodeURIComponent(username.trim().replace(/^@+/, ""))}`,
      );
    } catch (e) {
      if (e instanceof ErroApi && e.status === 404) return null;
      throw e;
    }
  }

  async solicitar(nova: NovaSolicitacaoRepasse): Promise<void> {
    await this.api.enviarArquivo("/api/repasses", nova.comprovante, {
      origem: nova.origem,
      refId: nova.refId,
      destinatarioId: nova.destinatarioId,
      observacao: nova.observacao ?? "",
    });
  }

  /** GOM confirma: o item passa para a destinatária. */
  confirmar(id: string): Promise<void> {
    return this.api.post(`/api/repasses/${id}/confirmar`);
  }

  /** GOM recusa, com motivo: o item continua com quem pediu. */
  recusar(id: string, motivo: string): Promise<void> {
    return this.api.post(`/api/repasses/${id}/recusar`, { motivo });
  }

  /** Quem pediu desiste. Pergunta antes; devolve false se a pessoa voltou atrás ou se falhou. */
  async cancelar(r: SolicitacaoRepasse): Promise<boolean> {
    const ok = await this.confirm.confirmar({
      titulo: "cancelar este repasse?",
      mensagem: `${r.itemDescricao} continua com você. se já recebeu o pix de ${r.destinatario.username}, combinem a devolução entre vocês.`,
      confirmar: "cancelar repasse",
      icone: "forbid",
      cancelar: "voltar",
    });
    return (
      ok &&
      this.avisos.tentar(this.api.post(`/api/repasses/${r.id}/cancelar`), {
        titulo: "repasse cancelado",
        mensagem: "o item continua com você.",
        icone: "transfer",
      })
    );
  }
}
