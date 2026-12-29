import { Component, computed, inject, input, linkedSignal, output, signal } from "@angular/core";
import { Check, Copy, ExternalLink, MessageCircle, Send, Smartphone, X } from "lucide-angular";
import {
  brl,
  mensagemCobranca,
  mensagemGrupo,
  telefoneWhatsApp,
  type Devedor,
  type ResultadoDisparo,
} from "@/lib/financeiro-types";
import { erroDe } from "@/services/api.service";
import { AuthService } from "@/services/auth.service";
import { CobrancasService } from "@/services/cobrancas.service";
import { DialogComponent } from "@/shared/dialog.component";
import { IconDirective } from "@/shared/icon.directive";

interface LinhaResultado {
  devedor: Devedor;
  resultado: ResultadoDisparo;
  link: string | null;
}

/**
 * Avisa várias joiners de uma vez que o pagamento está liberado. Todas recebem a notificação do
 * app; quem aceitou o privado recebe no WhatsApp. No fim, a GOM compartilha o aviso nos grupos.
 */
@Component({
  selector: "app-disparo-modal",
  imports: [DialogComponent, IconDirective],
  templateUrl: "./disparo-modal.component.html",
  styleUrl: "./disparo-modal.component.scss",
})
export class DisparoModalComponent {
  readonly open = input.required<boolean>();
  readonly closed = output<void>();

  private readonly cobrancas = inject(CobrancasService);
  private readonly auth = inject(AuthService);

  protected readonly icons = { Check, Copy, ExternalLink, MessageCircle, Send, Smartphone, X };
  protected readonly brl = brl;

  /** Fixa na abertura: a lista não muda enquanto a GOM escolhe ou lê o resultado. */
  protected readonly devedores = linkedSignal<boolean, Devedor[]>({
    source: this.open,
    computation: () => this.cobrancas.devedores(),
  });
  protected readonly grupos = computed(() => [
    {
      titulo: "no privado do WhatsApp + app",
      icon: MessageCircle,
      vazio: "nenhuma joiner com pagamento em aberto aceitou o privado.",
      lista: this.devedores().filter((d) => d.whatsapp),
    },
    {
      titulo: "só pelo app",
      icon: Smartphone,
      vazio: "todas aceitaram o privado.",
      lista: this.devedores().filter((d) => !d.whatsapp),
    },
  ]);

  protected readonly selecionadas = linkedSignal<Set<string>>(
    () => new Set(this.devedores().map((d) => d.joinerId)),
  );
  protected readonly total = computed(() =>
    this.devedores()
      .filter((d) => this.selecionadas().has(d.joinerId))
      .reduce((t, d) => t + d.total, 0),
  );

  protected readonly enviando = signal(false);
  protected readonly feitas = signal(0);
  protected readonly erro = signal("");
  protected readonly resultados = signal<LinhaResultado[] | null>(null);
  protected readonly abertas = signal<ReadonlySet<string>>(new Set());
  protected readonly copiado = signal(false);

  protected readonly resumo = computed(() => {
    const r = this.resultados() ?? [];
    const contar = (c: ResultadoDisparo["canal"]) =>
      r.filter((x) => x.resultado.canal === c).length;
    return {
      app: r.length - contar("PULADA"),
      whatsapp: contar("WHATSAPP"),
      manuais: r.filter((x) => x.resultado.canal === "MANUAL"),
      puladas: r.filter((x) => x.resultado.canal === "PULADA"),
    };
  });

  protected readonly textoGrupo = computed(() =>
    mensagemGrupo(
      this.auth.user()?.comunidadeNome ?? "nossa comunidade",
      `${location.origin}/extrato`,
    ),
  );
  protected readonly linkGrupo = computed(
    () => `https://wa.me/?text=${encodeURIComponent(this.textoGrupo())}`,
  );

  protected alternar(id: string): void {
    this.selecionadas.update((s) => {
      const n = new Set(s);
      if (!n.delete(id)) n.add(id);
      return n;
    });
  }

  protected async disparar(): Promise<void> {
    if (this.enviando() || this.selecionadas().size === 0) return;
    const escolhidas = this.devedores().filter((d) => this.selecionadas().has(d.joinerId));
    const porId = new Map(escolhidas.map((d) => [d.joinerId, d]));
    const recebidos: ResultadoDisparo[] = [];
    this.enviando.set(true);
    this.erro.set("");
    this.feitas.set(0);
    const erro = await erroDe(
      this.cobrancas.disparar([...porId.keys()], (parte) => {
        recebidos.push(...parte);
        this.feitas.set(recebidos.length);
      }),
    );
    this.enviando.set(false);
    if (erro) this.erro.set(erro);
    // Com erro no meio, mostra o que já saiu: repetir tudo avisaria as mesmas de novo
    if (recebidos.length === 0) return;
    this.resultados.set(
      recebidos.map((resultado) => {
        const devedor = porId.get(resultado.joinerId)!;
        return { devedor, resultado, link: this.linkDe(devedor) };
      }),
    );
  }

  private linkDe(d: Devedor): string | null {
    const tel = telefoneWhatsApp(d.telefone ?? "");
    const texto = mensagemCobranca(d, d.debitos, this.auth.user()?.username ?? "sua GOM");
    return tel ? `https://wa.me/${tel}?text=${encodeURIComponent(texto)}` : null;
  }

  protected marcarAberta(id: string): void {
    this.abertas.update((s) => new Set(s).add(id));
  }

  protected async copiar(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.textoGrupo());
      this.copiado.set(true);
    } catch {
      this.erro.set("não deu para copiar. selecione o texto e copie.");
    }
  }

  protected onOpenChange(open: boolean): void {
    if (open || this.enviando()) return;
    this.resultados.set(null);
    this.abertas.set(new Set());
    this.copiado.set(false);
    this.erro.set("");
    this.closed.emit();
  }
}
