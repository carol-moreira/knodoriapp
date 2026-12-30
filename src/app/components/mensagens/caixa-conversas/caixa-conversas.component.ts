import { Component, computed, inject, input, linkedSignal, signal } from "@angular/core";
import type { SolicitacaoGOM } from "@/lib/gom-types";
import type { Conversa, NovaMensagem } from "@/lib/mensagens-types";
import { CHAT_DIRETO } from "@/services/chat-direto";
import { AvatarComponent } from "@/shared/avatar/avatar.component";
import { EstadoListaComponent } from "@/shared/estado-lista/estado-lista.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { LinkPerfilComponent } from "@/shared/link-perfil/link-perfil.component";
import { ChatThreadComponent } from "../chat-thread/chat-thread.component";

/**
 * Lista de conversas + conversa aberta, para quem fala com várias pessoas: a equipe com joiners e a
 * administração com as contas. A tela que usa diz de qual chat se trata (`CHAT_DIRETO`).
 */
@Component({
  selector: "app-caixa-conversas",
  imports: [
    IconeSolidoDirective,
    EstadoListaComponent,
    AvatarComponent,
    LinkPerfilComponent,
    ChatThreadComponent,
  ],
  templateUrl: "./caixa-conversas.component.html",
  styleUrl: "./caixa-conversas.component.scss",
})
export class CaixaConversasComponent {
  readonly titulo = input.required<string>();
  readonly rotuloBusca = input.required<string>();
  /** Texto do painel vazio, antes de escolher uma conversa. */
  readonly dica = input.required<string>();
  readonly avisoEncerrada = input.required<string>();
  /** Conversa que já abre selecionada (link das notificações). */
  readonly com = input<string | undefined>();
  /** Com quem dá para falar, tenha conversa ou não. */
  readonly contatos = input<Conversa[]>([]);
  /** Pedidos que podem ser vinculados às mensagens; undefined = este chat não usa. */
  readonly pedidos = input<SolicitacaoGOM[]>();

  protected readonly chat = inject(CHAT_DIRETO);

  protected readonly busca = signal("");
  protected readonly selecionadaId = linkedSignal<string | null>(() => this.com() ?? null);

  protected readonly conversas = computed<Conversa[]>(() => {
    const termo = this.busca().trim().toLowerCase();
    return this.chat
      .conversas()
      .filter(
        (c) =>
          !termo ||
          c.nome.toLowerCase().includes(termo) ||
          c.username.toLowerCase().includes(termo),
      );
  });

  /** Contatos que ainda não têm conversa (para iniciar uma). */
  protected readonly semConversa = computed(() => {
    const comConversa = new Set(this.chat.conversas().map((c) => c.id));
    return this.contatos().filter((c) => !comConversa.has(c.id));
  });

  /** Conversa aberta; com quem ainda não tem mensagens, ela nasce no primeiro envio. */
  protected readonly selecionada = computed<Conversa | null>(() => {
    const id = this.selecionadaId();
    const daqui = (c: Conversa) => c.id === id;
    return this.chat.conversas().find(daqui) ?? this.contatos().find(daqui) ?? null;
  });

  private readonly abertaId = computed(() => this.selecionada()?.id ?? null);
  protected readonly aberta = this.chat.acompanhar(this.abertaId);

  protected readonly pedidosDaConversa = computed(() => {
    const id = this.abertaId();
    return (this.pedidos() ?? []).filter((s) => s.joinerId === id);
  });

  protected detalhe(c: Conversa): string {
    if (!this.pedidos()) return c.detalhe ?? "";
    const n = this.pedidosDaConversa().length;
    return `${n} pedido${n !== 1 ? "s" : ""}`;
  }

  protected enviar(nova: NovaMensagem): void {
    const id = this.abertaId();
    if (id) this.chat.enviar(id, nova);
  }

  protected previa(c: Conversa): string {
    const m = c.ultima;
    if (!m) return "nenhuma mensagem ainda";
    return (m.minha ? "você: " : "") + (m.texto || (m.imagens === 1 ? "imagem" : "imagens"));
  }

  protected fmtQuando(iso: string): string {
    const d = new Date(iso);
    const hoje = new Date();
    return d.toDateString() === hoje.toDateString()
      ? d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })
      : d.toLocaleDateString("pt-BR", { day: "2-digit", month: "short" });
  }

  protected itemClass(c: Conversa): string {
    return (
      "flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition " +
      (c.id === this.selecionadaId() ? "bg-primary/10" : "hover:bg-muted/60")
    );
  }
}
