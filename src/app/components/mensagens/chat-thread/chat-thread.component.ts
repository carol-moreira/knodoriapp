import {
  Component,
  DestroyRef,
  ElementRef,
  afterRenderEffect,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  untracked,
  viewChild,
} from "@angular/core";

import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { ImageLightboxComponent } from "@/components/joiner/minhas-compras/image-lightbox/image-lightbox.component";
import { MERCARI_STATUS_META, type SolicitacaoGOM } from "@/lib/gom-types";
import {
  MAX_IMAGENS_MENSAGEM,
  MAX_IMAGEM_BYTES,
  MAX_TEXTO_MENSAGEM,
  TIPOS_IMAGEM,
  resumoItens,
  type MensagemNaTela,
  type NovaMensagem,
} from "@/lib/mensagens-types";

import { ConfirmService } from "@/shared/confirm-dialog/confirm.service";
import { EstadoEnvioComponent } from "@/shared/estado-envio/estado-envio.component";
import { EstadoEntregaComponent } from "@/shared/estado-entrega/estado-entrega.component";
import { AssinaturaComponent } from "@/shared/assinatura/assinatura.component";

interface LinhaMensagem {
  mensagem: MensagemNaTela;
  minha: boolean;
  /** Mensagem própria que o outro lado já leu. */
  lida: boolean;
  /** A última própria já entregue: é a que escreve o estado. */
  ultimaMinha: boolean;
  pedido: SolicitacaoGOM | undefined;
  /** Rótulo do dia, só na primeira mensagem de cada dia. */
  dia: string | null;
}

/** Thread de mensagens + campo de envio (com vínculo opcional a um pedido). */
@Component({
  selector: "app-chat-thread",
  imports: [
    IconeSolidoDirective,
    ImageLightboxComponent,
    AssinaturaComponent,
    EstadoEnvioComponent,
    EstadoEntregaComponent,
  ],
  templateUrl: "./chat-thread.component.html",
  styleUrl: "./chat-thread.component.scss",
})
export class ChatThreadComponent {
  private readonly confirm = inject(ConfirmService);

  /** Trocar de conversa limpa o rascunho e o pedido vinculado. */
  readonly conversaId = input.required<string>();
  /** null = carregando. */
  readonly mensagens = input.required<MensagemNaTela[] | null>();
  readonly falhou = input(false);
  /** Conversa encerrada (ex.: a joiner saiu da comunidade): sem campo de envio. */
  readonly soLeitura = input(false);
  readonly avisoEncerrada = input(
    "esta conversa está encerrada: vocês não estão mais na mesma comunidade.",
  );
  /** Pedidos da joiner da conversa — podem ser vinculados às mensagens. */
  readonly pedidos = input<SolicitacaoGOM[]>([]);
  /** Pedido já selecionado ao abrir (ex.: vindo do card em minhas compras). */
  readonly pedidoInicial = input<string | null>(null);
  readonly placeholder = input("escreva uma mensagem…");

  /** A mensagem vai para a conversa na hora e o campo fica livre para a próxima. */
  readonly enviar = output<NovaMensagem>();
  /** Id do envio que falhou (`MensagemNaTela.envio`). */
  readonly reenviar = output<string>();
  readonly descartar = output<string>();
  readonly tentarDeNovo = output<void>();
  protected readonly STATUS_META = MERCARI_STATUS_META;
  protected readonly resumoItens = resumoItens;
  protected readonly MAX_IMAGENS = MAX_IMAGENS_MENSAGEM;
  protected readonly MAX_TEXTO = MAX_TEXTO_MENSAGEM;
  protected readonly ACEITA = TIPOS_IMAGEM.join(",");

  protected readonly texto = linkedSignal(() => {
    this.conversaId();
    return "";
  });
  protected readonly pedidoId = linkedSignal<string | null>(() => {
    this.conversaId();
    return this.pedidoInicial();
  });
  /** Imagens anexadas ao rascunho, com o endereço local da prévia. */
  protected readonly anexos = linkedSignal<{ arquivo: File; url: string }[]>(() => {
    this.conversaId();
    return [];
  });
  protected readonly erro = linkedSignal(() => {
    this.conversaId();
    return "";
  });

  /** Imagens abertas no lightbox (as da mensagem clicada). */
  protected readonly lightbox = signal<{ imagens: string[]; index: number } | null>(null);

  protected readonly podeEnviar = computed(
    () => this.texto().trim().length > 0 || this.anexos().length > 0,
  );

  private readonly scroller = viewChild<ElementRef<HTMLElement>>("scroller");

  private readonly pedidosPorId = computed(
    () => new Map(this.pedidos().map((p) => [p.id, p] as const)),
  );

  protected readonly pedidoSelecionado = computed(() => {
    const id = this.pedidoId();
    return id ? this.pedidosPorId().get(id) : undefined;
  });

  protected readonly linhas = computed<LinhaMensagem[]>(() => {
    let diaAnterior = "";
    const mensagens = this.mensagens() ?? [];
    // Ler uma mensagem é ler as anteriores: o servidor só repete a última lida
    const lidaAte = mensagens.filter((m) => m.minha && m.lida).at(-1)?.data ?? "";
    const ultimaMinha = mensagens.filter((m) => m.minha && !m.envio).at(-1)?.id;
    return mensagens.map((m) => {
      const dia = fmtDia(m.data);
      const novoDia = dia !== diaAnterior;
      diaAnterior = dia;
      return {
        mensagem: m,
        minha: m.minha,
        lida: m.minha && m.data <= lidaAte,
        ultimaMinha: m.id === ultimaMinha,
        pedido: m.pedidoId ? this.pedidosPorId().get(m.pedidoId) : undefined,
        dia: novoDia ? dia : null,
      };
    });
  });

  /** A pessoa está no fim da conversa? Se subiu para ler, mensagem nova não puxa a tela. */
  private noFim = true;

  constructor() {
    const ultima = computed(() => this.mensagens()?.at(-1));
    // A bolha cresce quando o envio falha: também é motivo para rolar
    const ultimaId = computed(() => `${ultima()?.id} ${ultima()?.envio?.estado}`);
    afterRenderEffect(() => {
      this.conversaId();
      this.noFim = true;
    });
    afterRenderEffect(() => {
      ultimaId();
      if (this.noFim || untracked(ultima)?.minha) this.rolarParaOFim();
    });
    // Libera as prévias trocadas ou removidas, e as que sobraram ao sair da tela
    effect((onCleanup) => {
      const urls = this.anexos().map((a) => a.url);
      onCleanup(() => {
        const atuais = new Set(this.destruido ? [] : untracked(this.anexos).map((a) => a.url));
        for (const u of urls) if (!atuais.has(u)) URL.revokeObjectURL(u);
      });
    });
    inject(DestroyRef).onDestroy(() => (this.destruido = true));
  }

  private destruido = false;

  protected onScroll(el: HTMLElement): void {
    this.noFim = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  }

  /** A imagem cresce depois de carregar: acompanha se a pessoa estava no fim. */
  protected onImagemCarregada(): void {
    if (this.noFim) this.rolarParaOFim();
  }

  private rolarParaOFim(): void {
    const el = this.scroller()?.nativeElement;
    if (el) el.scrollTop = el.scrollHeight;
  }

  protected onKeydown(event: KeyboardEvent): void {
    // Enter envia; Shift+Enter quebra a linha
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      this.submit();
    }
  }

  protected submit(): void {
    if (!this.podeEnviar()) return;
    this.enviar.emit({
      texto: this.texto().trim(),
      pedidoId: this.pedidoId() ?? undefined,
      imagens: this.anexos().map((a) => a.arquivo),
    });
    this.texto.set("");
    this.pedidoId.set(null);
    this.anexos.set([]);
    this.erro.set("");
  }

  protected handleFiles(e: Event): void {
    const input = e.target as HTMLInputElement;
    const files = [...(input.files ?? [])];
    input.value = "";
    this.erro.set("");

    const vagas = this.MAX_IMAGENS - this.anexos().length;
    if (files.length > vagas) {
      this.erro.set(`máximo de ${this.MAX_IMAGENS} imagens por mensagem.`);
    }
    for (const file of files.slice(0, Math.max(vagas, 0))) {
      if (!TIPOS_IMAGEM.includes(file.type)) {
        this.erro.set("selecione apenas imagens (JPG, PNG, WebP).");
        continue;
      }
      if (file.size > MAX_IMAGEM_BYTES) {
        this.erro.set(`${file.name} é muito grande. máximo 4 MB por imagem.`);
        continue;
      }
      const url = URL.createObjectURL(file);
      this.anexos.update((a) => [...a, { arquivo: file, url }]);
    }
  }

  protected async removerAnexo(i: number): Promise<void> {
    const ok = await this.confirm.confirmar({ titulo: `excluir a imagem ${i + 1}?` });
    if (ok) this.anexos.update((a) => a.filter((_, idx) => idx !== i));
  }

  protected gradeImagens(qtd: number): string {
    return `grid gap-1 ${qtd === 1 ? "grid-cols-1" : "grid-cols-2"}`;
  }

  protected selecionarPedido(id: string): void {
    this.pedidoId.set(id || null);
  }

  protected fmtHora(iso: string): string {
    return new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  }

  protected bolhaClass(minha: boolean): string {
    return minha
      ? "rounded-2xl rounded-br-md bg-primary text-primary-foreground"
      : "rounded-2xl rounded-bl-md border border-border/60 bg-muted/60 text-foreground";
  }
}

function fmtDia(iso: string): string {
  return new Date(iso).toLocaleDateString("pt-BR", {
    weekday: "short",
    day: "2-digit",
    month: "short",
  });
}
