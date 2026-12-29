import { Component, DestroyRef, inject, output, signal } from "@angular/core";

import { MAX_IMAGENS_EQUIPE } from "@/lib/feedbacks-types";
import { prepararImagem } from "@/lib/imagem";
import { TIPOS_IMAGEM } from "@/lib/mensagens-types";
import { FeedbacksService } from "@/services/feedbacks.service";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { ConfirmService } from "@/shared/confirm-dialog/confirm.service";
import { DialogComponent } from "@/shared/dialog.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";

/** A equipe inclui imagens na galeria (ex.: o print de um elogio), sem estrelas nem comentário. */
@Component({
  selector: "app-imagens-equipe-modal",
  imports: [DialogComponent, IconeSolidoDirective],
  templateUrl: "./imagens-equipe-modal.component.html",
  styleUrl: "./imagens-equipe-modal.component.scss",
})
export class ImagensEquipeModalComponent {
  readonly closed = output<void>();
  readonly salvo = output<void>();

  private readonly feedbacks = inject(FeedbacksService);
  private readonly avisos = inject(AvisosService);
  private readonly confirm = inject(ConfirmService);
  protected readonly ACEITA = TIPOS_IMAGEM.join(",");
  protected readonly MAX = MAX_IMAGENS_EQUIPE;

  protected readonly imagens = signal<{ arquivo: File; url: string }[]>([]);
  protected readonly erro = signal("");
  protected readonly enviando = signal(false);

  constructor() {
    inject(DestroyRef).onDestroy(() => this.imagens().forEach((i) => URL.revokeObjectURL(i.url)));
  }

  protected onOpenChange(open: boolean): void {
    if (!open && !this.enviando()) this.closed.emit();
  }

  protected async escolher(e: Event): Promise<void> {
    const campo = e.target as HTMLInputElement;
    const arquivos = [...(campo.files ?? [])];
    campo.value = "";
    this.erro.set("");
    for (const original of arquivos) {
      try {
        const arquivo = await prepararImagem(original);
        if (this.imagens().length >= this.MAX) {
          this.erro.set(`máximo de ${this.MAX} imagens por vez.`);
          return;
        }
        this.imagens.update((l) => [...l, { arquivo, url: URL.createObjectURL(arquivo) }]);
      } catch (err) {
        this.erro.set((err as Error).message);
      }
    }
  }

  protected async tirar(url: string): Promise<void> {
    if (!(await this.confirm.confirmar({ titulo: "excluir esta imagem?" }))) return;
    this.imagens.update((l) => l.filter((i) => i.url !== url));
    URL.revokeObjectURL(url);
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
