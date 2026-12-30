import {
  Component,
  ElementRef,
  computed,
  inject,
  input,
  linkedSignal,
  signal,
} from "@angular/core";
import {
  CHAVES,
  GRUPOS_MENSAGEM,
  MENSAGEM_MAX,
  MODELOS,
  VARIAVEIS_COMUNS,
  ehChave,
  modeloDe,
  preencher,
  variaveisDe,
  variaveisDesconhecidas,
  variaveisEmFalta,
  type ChaveMensagem,
} from "@/lib/mensagens-prontas";
import { MensagensProntasService } from "@/services/mensagens-prontas.service";
import { AssinaturaComponent } from "@/shared/assinatura/assinatura.component";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { ConfirmService } from "@/shared/confirm-dialog/confirm.service";
import { inputValue } from "@/shared/dom";
import { EstadoListaComponent } from "@/shared/estado-lista/estado-lista.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";

/** Aba "mensagens" dos ajustes: a equipe edita os textos prontos enviados a joiners. */
@Component({
  selector: "app-mensagens-ajustes",
  imports: [AssinaturaComponent, EstadoListaComponent, IconeSolidoDirective],
  templateUrl: "./mensagens-ajustes.component.html",
  styleUrl: "./mensagens-ajustes.component.scss",
})
export class MensagensAjustesComponent {
  /** Mensagem que já abre para editar (atalho "editar texto padrão" das outras telas). */
  readonly modelo = input<string | undefined>();

  protected readonly mensagens = inject(MensagensProntasService);
  private readonly avisos = inject(AvisosService);
  private readonly confirm = inject(ConfirmService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  protected readonly MAX = MENSAGEM_MAX;
  protected readonly val = inputValue;
  protected readonly modeloDe = modeloDe;
  protected readonly variaveisDe = variaveisDe;
  protected readonly grupos = GRUPOS_MENSAGEM.map((g) => ({
    ...g,
    chaves: CHAVES.filter((c) => MODELOS[c].grupo === g.value),
  }));

  protected readonly aberta = linkedSignal<ChaveMensagem | null>(() => {
    const m = this.modelo();
    return ehChave(m) ? m : null;
  });
  /** O que foi digitado e ainda não foi salvo, por mensagem. */
  protected readonly rascunhos = signal<Partial<Record<ChaveMensagem, string>>>({});
  protected readonly salvando = signal(false);

  /** Dados do editor aberto. */
  protected readonly editor = computed(() => {
    const chave = this.aberta();
    if (!chave) return null;
    const texto = this.textoAtual(chave);
    return {
      texto,
      mudou: this.mudou(chave),
      desconhecidas: variaveisDesconhecidas(chave, texto).join(", "),
      emFalta: variaveisEmFalta(chave, texto)
        .map((v) => `{${v}}`)
        .join(", "),
      previa: preencher(texto, {
        ...VARIAVEIS_COMUNS,
        ...this.mensagens.comuns(),
        ...modeloDe(chave).variaveis,
      }),
    };
  });

  protected textoAtual(chave: ChaveMensagem): string {
    return this.rascunhos()[chave] ?? this.mensagens.textoDe(chave);
  }

  protected mudou(chave: ChaveMensagem): boolean {
    const r = this.rascunhos()[chave];
    return r !== undefined && r.trim() !== this.mensagens.textoDe(chave);
  }

  protected alternar(chave: ChaveMensagem): void {
    this.aberta.update((a) => (a === chave ? null : chave));
  }

  protected digitar(chave: ChaveMensagem, texto: string | undefined): void {
    this.rascunhos.update((r) => ({ ...r, [chave]: texto }));
  }

  /** Põe a variável onde está o cursor. */
  protected inserir(chave: ChaveMensagem, variavel: string): void {
    const campo = this.host.nativeElement.querySelector<HTMLTextAreaElement>(`#msg-${chave}`);
    if (!campo) return;
    const novo = `{${variavel}}`;
    if (campo.value.length + novo.length > MENSAGEM_MAX) return;
    campo.setRangeText(novo, campo.selectionStart, campo.selectionEnd, "end");
    campo.focus();
    this.digitar(chave, campo.value);
  }

  protected async salvar(chave: ChaveMensagem): Promise<void> {
    if (this.salvando()) return;
    this.salvando.set(true);
    const ok = await this.avisos.tentar(
      this.mensagens.salvar(chave, this.textoAtual(chave).trim()),
      { titulo: "mensagem salva", mensagem: "vale a partir do próximo envio.", icone: "save" },
    );
    this.salvando.set(false);
    if (ok) this.digitar(chave, undefined);
  }

  protected async restaurar(chave: ChaveMensagem): Promise<void> {
    if (this.salvando()) return;
    const sim = await this.confirm.confirmar({
      titulo: "voltar ao texto padrão?",
      mensagem: `o texto que a equipe escreveu em “${MODELOS[chave].titulo}” será apagado.`,
      confirmar: "restaurar",
      icone: "refresh-one",
    });
    if (!sim) return;
    this.salvando.set(true);
    const ok = await this.avisos.tentar(this.mensagens.restaurar(chave));
    this.salvando.set(false);
    if (ok) this.digitar(chave, undefined);
  }
}
