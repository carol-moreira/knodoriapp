import {
  Component,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  output,
  signal,
} from "@angular/core";

import {
  ESTRELAS,
  MAX_TEXTO_FEEDBACK,
  type DadosFeedback,
  type Feedback,
  type ItemParaAvaliar,
} from "@/lib/feedbacks-types";
import { prepararImagem } from "@/lib/imagem";
import { TIPOS_IMAGEM } from "@/lib/mensagens-types";
import { FeedbacksService } from "@/services/feedbacks.service";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { ConfirmService } from "@/shared/confirm-dialog/confirm.service";
import { DialogComponent } from "@/shared/dialog.component";
import { inputValue } from "@/shared/dom";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";

/**
 * Feedback de um item entregue: estrelas, foto e comentário. Com vários `itens` (os de um pacote),
 * avalia um por vez até acabar ou a pessoa fechar. Com `editar`, muda um feedback que já existe.
 */
@Component({
  selector: "app-feedback-modal",
  imports: [DialogComponent, IconeSolidoDirective],
  templateUrl: "./feedback-modal.component.html",
  styleUrl: "./feedback-modal.component.scss",
})
export class FeedbackModalComponent {
  readonly itens = input<ItemParaAvaliar[]>([]);
  readonly editar = input<Feedback | null>(null);
  readonly closed = output<void>();
  /** Um feedback foi gravado (o modal pode continuar aberto, com o próximo item). */
  readonly salvo = output<void>();

  private readonly feedbacks = inject(FeedbacksService);
  private readonly avisos = inject(AvisosService);
  private readonly confirm = inject(ConfirmService);
  protected readonly ESTRELAS = ESTRELAS;
  protected readonly ACEITA = TIPOS_IMAGEM.join(",");
  protected readonly MAX_TEXTO = MAX_TEXTO_FEEDBACK;
  protected readonly val = inputValue;

  /** Itens do pacote que ainda faltam. */
  protected readonly restantes = linkedSignal(() => this.itens());
  protected readonly item = linkedSignal<ItemParaAvaliar | undefined>(() => this.restantes()[0]);

  protected readonly nota = linkedSignal(() => this.editar()?.nota ?? 0);
  protected readonly texto = linkedSignal(() => this.editar()?.texto ?? "");
  protected readonly foto = signal<File | null>(null);
  protected readonly fotoRemovida = signal(false);
  protected readonly erro = signal("");
  protected readonly enviando = signal(false);

  private readonly previa = computed(() => {
    const foto = this.foto();
    return foto ? URL.createObjectURL(foto) : null;
  });
  protected readonly imagem = computed(
    () => this.previa() ?? (this.fotoRemovida() ? null : (this.editar()?.foto ?? null)),
  );

  constructor() {
    effect((onCleanup) => {
      const url = this.previa();
      if (url) onCleanup(() => URL.revokeObjectURL(url));
    });
  }

  protected onOpenChange(open: boolean): void {
    if (!open && !this.enviando()) this.closed.emit();
  }

  protected async escolherFoto(e: Event): Promise<void> {
    const campo = e.target as HTMLInputElement;
    const arquivo = campo.files?.[0];
    campo.value = "";
    if (!arquivo) return;
    this.erro.set("");
    try {
      this.foto.set(await prepararImagem(arquivo));
    } catch (err) {
      this.erro.set((err as Error).message);
    }
  }

  protected async tirarFoto(): Promise<void> {
    if (!(await this.confirm.confirmar({ titulo: "excluir a foto?" }))) return;
    this.foto.set(null);
    this.fotoRemovida.set(true);
  }

  protected async enviar(): Promise<void> {
    if (this.enviando() || !this.nota()) return;
    const editado = this.editar();
    const item = this.item();
    const dados: DadosFeedback = {
      nota: this.nota(),
      texto: this.texto().trim(),
      foto: this.foto() ?? undefined,
      removerFoto: this.fotoRemovida(),
    };
    this.enviando.set(true);
    const erro = editado
      ? await this.feedbacks.editar(editado.id, dados)
      : item
        ? await this.feedbacks.criar(item, dados)
        : "escolha um item.";
    this.enviando.set(false);
    this.erro.set(erro ?? "");
    if (erro) return;

    this.avisos.sucesso(
      editado
        ? { titulo: "feedback atualizado", icone: "like" }
        : { titulo: "valeu pelo feedback!", icone: "like" },
    );
    this.salvo.emit();
    const faltam = this.restantes().filter((i) => i !== item);
    if (editado || faltam.length === 0) {
      this.closed.emit();
      return;
    }
    this.restantes.set(faltam);
    this.nota.set(0);
    this.texto.set("");
    this.foto.set(null);
    this.fotoRemovida.set(false);
  }
}
