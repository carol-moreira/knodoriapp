import { Injectable, inject } from "@angular/core";
import { ROTA_COMUNIDADES, type ComunidadeNoClub, type Entrada } from "@/lib/club";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { ConfirmService } from "@/shared/confirm-dialog/confirm.service";
import { ApiService } from "./api.service";
import { AuthService } from "./auth.service";

/** Comunidades da plataforma, no dori.club. */
@Injectable({ providedIn: "root" })
export class ClubService {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  private readonly confirm = inject(ConfirmService);
  private readonly avisos = inject(AvisosService);

  readonly comunidades = this.api.recurso<ComunidadeNoClub[]>("/api/club/comunidades", [], {
    roles: ["ADMIN", "GOM", "JOINER"],
  });

  /** Entra na comunidade aberta e abre `destino` nela. */
  async entrar(c: { id: string; nome: string }, destino = "/vitrine"): Promise<void> {
    const ok = await this.confirm.confirmar({
      titulo: `entrar na ${c.nome}?`,
      mensagem:
        "você entra como joiner. a equipe passa a ver o seu perfil completo, a sua idade e o seu WhatsApp, para combinar pedidos e envios.",
      confirmar: "entrar",
      icone: "home",
      suave: true,
    });
    if (!ok) return;
    await this.avisos.tentar(
      this.api
        .post<Entrada>(`/api/club/comunidades/${encodeURIComponent(c.id)}/entrar`)
        .then((r) => this.depois(r, destino)),
    );
  }

  /** Quem entrou já abre a comunidade; quem pediu fica sabendo que falta a aprovação. */
  async depois(r: Entrada, destino = "/vitrine"): Promise<void> {
    if (r.entrou) return this.abrir(r.comunidadeId, destino);
    this.avisos.sucesso({
      titulo: "pedido enviado",
      mensagem: `agora é só esperar a equipe da ${r.comunidade} aprovar.`,
      icone: "time",
    });
  }

  /** Sai da comunidade, com confirmação; as compras continuam. */
  async sair(c: ComunidadeNoClub): Promise<void> {
    const ok = await this.confirm.confirmar({
      titulo: `sair da ${c.nome}?`,
      mensagem:
        "seus claims na fila são retirados. suas compras, pagamentos e mensagens continuam, e o que estiver em aberto ainda precisa ser resolvido com a equipe. " +
        (c.trancada
          ? "para voltar, você vai precisar do código e da aprovação da equipe."
          : "para voltar, é só entrar de novo."),
      confirmar: "sair",
      icone: "left-two",
    });
    if (ok) await this.auth.sairDaComunidade(c.id, ROTA_COMUNIDADES);
  }

  /** Abre a comunidade como joiner. */
  abrir(id: string, destino = "/vitrine"): Promise<void> {
    return this.auth.trocarComunidade(id, destino, "JOINER");
  }
}
