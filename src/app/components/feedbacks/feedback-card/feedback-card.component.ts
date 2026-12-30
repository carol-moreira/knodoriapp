import { Component, computed, input, output, signal } from "@angular/core";

import type { Feedback } from "@/lib/feedbacks-types";
import { AssinaturaComponent } from "@/shared/assinatura/assinatura.component";
import { AvatarComponent } from "@/shared/avatar/avatar.component";
import { EstrelasComponent } from "@/shared/estrelas/estrelas.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { LinkPerfilComponent } from "@/shared/link-perfil/link-perfil.component";

/** Comentário maior que isso abre com "ver mais". */
const TEXTO_CURTO = 220;

/** Um feedback da galeria, ou uma imagem adicionada pela equipe. */
@Component({
  selector: "app-feedback-card",
  imports: [
    AssinaturaComponent,
    AvatarComponent,
    EstrelasComponent,
    IconeSolidoDirective,
    LinkPerfilComponent,
  ],
  templateUrl: "./feedback-card.component.html",
  styleUrl: "./feedback-card.component.scss",
})
export class FeedbackCardComponent {
  readonly feedback = input.required<Feedback>();
  /** A conta logada é da equipe. */
  readonly equipe = input(false);
  readonly ampliar = output<string>();
  readonly editar = output<void>();
  readonly excluir = output<void>();
  readonly ocultar = output<void>();
  readonly mostrar = output<void>();

  protected readonly inteiro = signal(false);
  protected readonly longo = computed(() => (this.feedback().texto?.length ?? 0) > TEXTO_CURTO);
  protected readonly daEquipe = computed(() => this.feedback().tipo === "EQUIPE");
  protected readonly podeExcluir = computed(
    () => this.feedback().meu || (this.equipe() && this.daEquipe()),
  );
  protected readonly data = computed(() =>
    new Date(this.feedback().por.em).toLocaleDateString("pt-BR", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    }),
  );
}
