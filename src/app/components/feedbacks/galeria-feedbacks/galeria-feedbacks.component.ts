import { Component, computed, inject, linkedSignal, signal } from "@angular/core";

import { ImageLightboxComponent } from "@/components/joiner/minhas-compras/image-lightbox/image-lightbox.component";
import {
  ESTRELAS,
  type Feedback,
  type FiltroFeedbacks,
  type ItemParaAvaliar,
} from "@/lib/feedbacks-types";
import { AuthService } from "@/services/auth.service";
import { ComunidadeService } from "@/services/comunidade.service";
import { EnviosService } from "@/services/envios.service";
import { FeedbacksService } from "@/services/feedbacks.service";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { ConfirmService } from "@/shared/confirm-dialog/confirm.service";
import { inputValue } from "@/shared/dom";
import { EstadoListaComponent } from "@/shared/estado-lista/estado-lista.component";
import { EstrelasComponent } from "@/shared/estrelas/estrelas.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { VisivelDirective } from "@/shared/visivel.directive";
import { FeedbackCardComponent } from "../feedback-card/feedback-card.component";
import { FeedbackModalComponent } from "../feedback-modal/feedback-modal.component";
import { ImagensEquipeModalComponent } from "../imagens-equipe-modal/imagens-equipe-modal.component";

const SEM_FILTRO: FiltroFeedbacks = { estrelas: null, comFoto: false, ocultos: false };
/** Itens "esperando seu feedback" mostrados antes do "ver todos". */
const PRIMEIROS = 3;

/** Rota "/feedbacks" (GOM e joiner) — galeria de feedbacks da comunidade. */
@Component({
  selector: "app-galeria-feedbacks",
  imports: [
    EstadoListaComponent,
    EstrelasComponent,
    FeedbackCardComponent,
    FeedbackModalComponent,
    IconeSolidoDirective,
    ImageLightboxComponent,
    ImagensEquipeModalComponent,
    VisivelDirective,
  ],
  templateUrl: "./galeria-feedbacks.component.html",
  styleUrl: "./galeria-feedbacks.component.scss",
})
export class GaleriaFeedbacksComponent {
  private readonly auth = inject(AuthService);
  private readonly comunidades = inject(ComunidadeService);
  private readonly envios = inject(EnviosService);
  private readonly service = inject(FeedbacksService);
  private readonly confirm = inject(ConfirmService);
  private readonly avisos = inject(AvisosService);
  protected readonly ESTRELAS = ESTRELAS;
  protected readonly val = inputValue;

  protected readonly equipe = computed(() => this.auth.user()?.role === "GOM");
  /** Comunidades de que a joiner participa. */
  protected readonly minhas = this.comunidades.minhas;
  protected readonly recursoMinhas = this.comunidades.recursoMinhas;
  protected readonly semComunidade = computed(() => !this.equipe() && this.minhas().length === 0);

  /** Continua na mesma comunidade enquanto a joiner participar dela. */
  protected readonly comunidadeId = linkedSignal<string[], string | null>({
    source: () => {
      const user = this.auth.user();
      if (user?.role === "GOM") return user.comunidadeId ? [user.comunidadeId] : [];
      return this.minhas().map((c) => c.id);
    },
    computation: (ids, antes) =>
      antes?.value && ids.includes(antes.value) ? antes.value : (ids[0] ?? null),
  });

  protected readonly filtro = signal<FiltroFeedbacks>(SEM_FILTRO);
  protected readonly filtrado = computed(() => {
    const f = this.filtro();
    return !!f.estrelas || f.comFoto || f.ocultos;
  });
  protected readonly galeria = this.service.galeria(this.comunidadeId, this.filtro);
  protected readonly media = computed(() =>
    this.galeria
      .resumo()
      ?.media?.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
  );

  protected readonly mediaEstrelas = computed(() => Math.round(this.galeria.resumo()?.media ?? 0));

  /** Itens entregues da joiner, na comunidade escolhida, ainda sem feedback. */
  protected readonly esperando = computed(() =>
    // A lista de envios da equipe traz os itens de todo mundo: só a joiner avalia.
    this.equipe()
      ? []
      : this.envios.esperandoFeedback().filter((i) => i.comunidadeId === this.comunidadeId()),
  );
  protected readonly verTodos = signal(false);
  protected readonly esperandoNaTela = computed(() =>
    this.verTodos() ? this.esperando() : this.esperando().slice(0, PRIMEIROS),
  );

  protected readonly avaliando = signal<ItemParaAvaliar[] | null>(null);
  protected readonly editando = signal<Feedback | null>(null);
  protected readonly incluindo = signal(false);
  protected readonly ampliada = signal<string[] | null>(null);

  protected escolherEstrelas(n: number): void {
    this.filtro.update((f) => ({ ...f, estrelas: f.estrelas === n ? null : n }));
  }

  protected alternar(qual: "comFoto" | "ocultos"): void {
    this.filtro.update((f) => ({ ...f, [qual]: !f[qual] }));
  }

  protected limparFiltro(): void {
    this.filtro.set(SEM_FILTRO);
  }

  protected fecharModal(): void {
    this.avaliando.set(null);
    this.editando.set(null);
  }

  protected async excluir(f: Feedback): Promise<void> {
    const ok = await this.confirm.confirmar(
      f.tipo === "EQUIPE"
        ? { titulo: "excluir esta imagem?", mensagem: "ela sai da galeria para todo mundo." }
        : { titulo: "excluir seu feedback?", mensagem: "as estrelas, a foto e o texto somem." },
    );
    if (ok) await this.agir(this.service.excluir(f.id));
  }

  protected async ocultar(f: Feedback): Promise<void> {
    const ok = await this.confirm.confirmar({
      titulo: `ocultar o feedback de ${f.por.username}?`,
      mensagem:
        "ele sai da galeria e da média. quem escreveu continua vendo, com um aviso. dá para desfazer em “ocultos”.",
      confirmar: "ocultar",
      icone: "preview-off",
    });
    if (ok) await this.agir(this.service.ocultar(f.id));
  }

  protected mostrar(f: Feedback): Promise<void> {
    return this.agir(this.service.mostrar(f.id));
  }

  private async agir(acao: Promise<void>): Promise<void> {
    await this.avisos.tentar(acao);
    await this.galeria.recarregar();
  }

  protected chipClass(ativo: boolean): string {
    return `flex h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded-pill px-3.5 text-xs font-medium transition ${
      ativo
        ? "bg-primary text-primary-foreground shadow-sm"
        : "bg-muted text-muted-foreground hover:text-foreground"
    }`;
  }
}
