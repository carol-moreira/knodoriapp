import { Component, computed, inject, input, linkedSignal, signal } from "@angular/core";

import { AvisosService } from "@/shared/avisos/avisos.service";
import { COMPROVANTE_ENVIADO } from "@/lib/sucesso";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import type { EnvioNacional } from "@/lib/envios-types";
import { EnviosService } from "@/services/envios.service";
import { ComprovanteService } from "@/shared/comprovante/comprovante.service";
import { ConfirmService } from "@/shared/confirm-dialog/confirm.service";
import { EstadoListaComponent } from "@/shared/estado-lista/estado-lista.component";
import { inputValue } from "@/shared/dom";

import { EnvioCardComponent } from "../envio-card/envio-card.component";
import { SolicitarEnvioModalComponent } from "../solicitar-envio-modal/solicitar-envio-modal.component";

type Aba = "ATIVOS" | "CONCLUIDOS";

/** Rota "/envios" — itens prontos para envio + os envios nacionais da joiner. */
@Component({
  selector: "app-joiner-envios",
  imports: [
    IconeSolidoDirective,
    EstadoListaComponent,
    EnvioCardComponent,
    SolicitarEnvioModalComponent,
  ],
  templateUrl: "./joiner-envios.component.html",
  styleUrl: "./joiner-envios.component.scss",
})
export class JoinerEnviosComponent {
  /** Query param `?pedido=` — já chega com o pedido selecionado (botão de minhas compras). */
  readonly pedido = input<string | undefined>();

  protected readonly envios = inject(EnviosService);
  private readonly confirm = inject(ConfirmService);
  private readonly comprovantes = inject(ComprovanteService);
  private readonly avisos = inject(AvisosService);
  protected readonly estrelas = [1, 2, 3, 4, 5];
  protected readonly val = inputValue;

  /** refIds selecionados (por padrão: todos os prontos, ou só o pedido que veio na URL). */
  protected readonly selecionados = linkedSignal<ReadonlySet<string>>(() => {
    const pedido = this.pedido();
    const prontos = this.envios.prontos();
    if (pedido && prontos.some((i) => i.refId === pedido)) return new Set([pedido]);
    // Cada envio leva itens de uma comunidade só
    const comunidade = prontos[0]?.comunidadeId;
    return new Set(prontos.filter((i) => i.comunidadeId === comunidade).map((i) => i.refId));
  });
  protected readonly itensSelecionados = computed(() =>
    this.envios.prontos().filter((i) => this.selecionados().has(i.refId)),
  );

  protected readonly modalAberto = signal(false);
  protected readonly aba = signal<Aba>("ATIVOS");
  /** Feedback sendo escrito, por envio. */
  protected readonly notas = signal<Partial<Record<string, number>>>({});
  protected readonly textos = signal<Partial<Record<string, string>>>({});
  protected readonly agindo = signal<string | null>(null);
  protected readonly erros = signal<Partial<Record<string, string>>>({});

  protected readonly lista = computed(() =>
    this.envios
      .todos()
      // Entregue sem feedback continua "em andamento" (falta a avaliação dela)
      .filter((e) => (this.aba() === "ATIVOS") === (e.status !== "FEEDBACK_FEITO")),
  );

  protected alternar(refId: string): void {
    this.selecionados.update((prev) => {
      const next = new Set(prev);
      if (!next.delete(refId)) next.add(refId);
      return next;
    });
  }

  protected onEnviado(): void {
    this.aba.set("ATIVOS");
    this.avisos.sucesso({
      titulo: "envio solicitado",
      mensagem: "a equipe te avisa o valor do frete.",
      icone: "box",
    });
  }

  /** Paga o frete: o comprovante é obrigatório. */
  protected async pagarFrete(e: EnvioNacional): Promise<void> {
    const r = await this.comprovantes.pedir({
      titulo: "pagar frete do envio",
      mensagem:
        "faça o pix para a comunidade e anexe o comprovante — a equipe confere e posta o pacote.",
      valor: e.frete,
    });
    const arquivo = r?.arquivo;
    if (!arquivo) return;
    if (await this.agir(e.id, () => this.envios.pagarFrete(e.id, arquivo)))
      this.avisos.sucesso(COMPROVANTE_ENVIADO);
  }

  /** Espera a ação do envio e mostra o erro no card. Um clique por vez. */
  private async agir(id: string, acao: () => Promise<string | null>): Promise<boolean> {
    if (this.agindo()) return false;
    this.agindo.set(id);
    const erro = await acao();
    this.agindo.set(null);
    this.erros.update((x) => ({ ...x, [id]: erro ?? undefined }));
    return !erro;
  }

  protected async enviarFeedback(e: EnvioNacional): Promise<void> {
    const nota = this.notas()[e.id] ?? 0;
    const texto = this.textos()[e.id] ?? "";
    if (await this.agir(e.id, () => this.envios.darFeedback(e.id, nota, texto)))
      this.avisos.sucesso({ titulo: "valeu pelo feedback!", icone: "like" });
  }

  protected async recebi(id: string): Promise<void> {
    if (await this.agir(id, () => this.envios.marcarEntregue(id)))
      this.avisos.sucesso({
        titulo: "pacote recebido",
        mensagem: "conta pra gente como chegou!",
        icone: "gift",
      });
  }

  protected setNota(id: string, nota: number): void {
    this.notas.update((n) => ({ ...n, [id]: nota }));
  }

  protected setTexto(id: string, e: Event): void {
    this.textos.update((t) => ({ ...t, [id]: inputValue(e) }));
  }

  protected async cancelar(id: string): Promise<void> {
    const ok = await this.confirm.confirmar({
      titulo: "cancelar este envio?",
      mensagem: "os itens voltam para “prontos para envio”.",
      confirmar: "cancelar envio",
      icone: "forbid",
      cancelar: "voltar",
    });
    if (ok) await this.agir(id, () => this.envios.cancelar(id));
  }

  protected brl(v: number): string {
    return v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  }

  protected abaClass(a: Aba): string {
    return `shrink-0 rounded-pill px-3.5 py-1.5 text-xs font-medium transition ${
      this.aba() === a
        ? "bg-primary text-primary-foreground shadow-sm"
        : "bg-muted text-muted-foreground hover:text-foreground"
    }`;
  }
}
