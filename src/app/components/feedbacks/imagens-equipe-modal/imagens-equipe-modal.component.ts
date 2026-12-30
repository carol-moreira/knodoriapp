import { Component, inject, output, signal } from "@angular/core";

import { MAX_IMAGENS_EQUIPE } from "@/lib/feedbacks-types";
import { FeedbacksService } from "@/services/feedbacks.service";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { DialogComponent } from "@/shared/dialog.component";
import {
  EscolherImagensComponent,
  type ImagemEscolhida,
} from "@/shared/escolher-imagens/escolher-imagens.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";

/** A equipe inclui imagens na galeria (ex.: o print de um elogio), sem estrelas nem comentário. */
@Component({
  selector: "app-imagens-equipe-modal",
  imports: [DialogComponent, EscolherImagensComponent, IconeSolidoDirective],
  templateUrl: "./imagens-equipe-modal.component.html",
  styleUrl: "./imagens-equipe-modal.component.scss",
})
export class ImagensEquipeModalComponent {
  readonly closed = output<void>();
  readonly salvo = output<void>();

  private readonly feedbacks = inject(FeedbacksService);
  private readonly avisos = inject(AvisosService);
  protected readonly MAX = MAX_IMAGENS_EQUIPE;

  protected readonly imagens = signal<ImagemEscolhida[]>([]);
  protected readonly erro = signal("");
  protected readonly enviando = signal(false);

  protected onOpenChange(open: boolean): void {
    if (!open && !this.enviando()) this.closed.emit();
  }

  protected async enviar(): Promise<void> {
    if (this.enviando() || this.imagens().length === 0) return;
    this.enviando.set(true);
    const erro = await this.feedbacks.incluirImagens(this.imagens().map((i) => i.arquivo));
    this.enviando.set(false);
    this.erro.set(erro ?? "");
    if (erro) return;
    this.avisos.sucesso({ titulo: "imagens na galeria", icone: "like" });
    this.salvo.emit();
    this.closed.emit();
  }
}
