import { Component, computed, inject, input, linkedSignal, signal } from "@angular/core";
import { ArrowLeft, Link2, MessageCircle, Search, SquarePen } from "lucide-angular";
import type { Conversa, NovaMensagem } from "@/lib/mensagens-types";
import { ComunidadeService } from "@/services/comunidade.service";
import { MensagensService } from "@/services/mensagens.service";
import { PedidosMercariService } from "@/services/pedidos-mercari.service";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { EstadoListaComponent } from "@/shared/estado-lista/estado-lista.component";
import { AvatarComponent } from "@/shared/avatar/avatar.component";
import { IconDirective } from "@/shared/icon.directive";
import { ChatThreadComponent } from "../chat-thread/chat-thread.component";
import { LinkPerfilComponent } from "@/shared/link-perfil/link-perfil.component";

/** Rota "/mensagens" — caixa de entrada da GOM com todas as joiners. */
@Component({
  selector: "app-gom-mensagens",
  imports: [
    EstadoListaComponent,
    AvatarComponent,
    LinkPerfilComponent,
    IconDirective,
    ChatThreadComponent,
  ],
  templateUrl: "./gom-mensagens.component.html",
  styleUrl: "./gom-mensagens.component.scss",
})
export class GomMensagensComponent {
  /** Query param `?com=` — joiner da conversa (link das notificações). */
  readonly com = input<string | undefined>();

  private readonly comunidade = inject(ComunidadeService);
  private readonly pedidosService = inject(PedidosMercariService);
  private readonly avisos = inject(AvisosService);
  protected readonly mensagensService = inject(MensagensService);

  protected readonly icons = { ArrowLeft, Link2, MessageCircle, Search, SquarePen };

  protected readonly busca = signal("");
  protected readonly selecionadaId = linkedSignal<string | null>(() => this.com() ?? null);

  protected readonly conversas = computed<Conversa[]>(() => {
    const termo = this.busca().trim().toLowerCase();
    return this.mensagensService
      .conversas()
      .filter(
        (c) =>
          !termo ||
          c.nome.toLowerCase().includes(termo) ||
          c.username.toLowerCase().includes(termo),
      );
  });

  /** Joiners da comunidade que ainda não têm conversa (para iniciar uma). */
  protected readonly semConversa = computed(() => {
    const comConversa = new Set(this.mensagensService.conversas().map((c) => c.id));
    return this.comunidade.joiners().filter((j) => !comConversa.has(j.id));
  });

  /** Conversa aberta; com quem ainda não tem mensagens, ela nasce no primeiro envio. */
  protected readonly selecionada = computed<Conversa | null>(() => {
    const id = this.selecionadaId();
    if (!id) return null;
    const existente = this.mensagensService.conversas().find((c) => c.id === id);
    if (existente) return existente;
    const j = this.comunidade.joiner(id);
    return j
      ? {
          id: j.id,
          nome: j.nome,
          username: j.username,
          avatarUrl: j.avatarUrl,
          ativa: true,
          naoLidas: 0,
        }
      : null;
  });

  private readonly abertaId = computed(() => this.selecionada()?.id ?? null);
  protected readonly aberta = this.mensagensService.acompanhar(this.abertaId);

  /** Pedidos da joiner da conversa aberta (para vincular às mensagens). */
  protected readonly pedidosDaJoiner = computed(() => {
    const id = this.abertaId();
    return this.pedidosService.solicitacoes().filter((s) => s.joinerId === id);
  });

  protected readonly enviar = async (nova: NovaMensagem): Promise<boolean> => {
    const id = this.abertaId();
    return !!id && this.avisos.tentar(this.mensagensService.enviar(id, nova, this.aberta));
  };

  protected previa(c: Conversa): string {
    const m = c.ultima;
    if (!m) return "nenhuma mensagem ainda";
    return (m.minha ? "você: " : "") + (m.texto || `📷 ${m.imagens === 1 ? "imagem" : "imagens"}`);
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
