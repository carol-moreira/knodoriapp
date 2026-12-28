import { Component, computed, effect, inject, input, output, signal } from "@angular/core";
import {
  AlertCircle,
  CheckCircle2,
  PackageCheck,
  Receipt,
  Send,
  UserCheck,
  X,
} from "lucide-angular";
import type { JoinerCadastro } from "@/lib/repasse-types";
import { ComprovanteService } from "@/shared/comprovante/comprovante.service";
import { DialogComponent } from "@/shared/dialog.component";
import { IconDirective } from "@/shared/icon.directive";
import { inputValue } from "@/shared/dom";
import { EnviosService } from "@/services/envios.service";
import { RepassesService } from "@/services/repasses.service";
import {
  INPUT_CLS,
  ITEM_LABELS,
  brl,
  itensComQuantidade,
  type PedidoJoiner,
} from "../minhas-compras.model";
import { LinkPerfilComponent } from "@/shared/link-perfil/link-perfil.component";

@Component({
  selector: "app-solicitar-repasse-modal",
  imports: [LinkPerfilComponent, DialogComponent, IconDirective],
  templateUrl: "./solicitar-repasse-modal.component.html",
  styleUrl: "./solicitar-repasse-modal.component.scss",
})
export class SolicitarRepasseModalComponent {
  readonly open = input.required<boolean>();
  /** Pedidos (claims) da joiner logada. */
  readonly pedidos = input.required<PedidoJoiner[]>();
  /** Pedido pré-selecionado ao abrir pelo card. */
  readonly pedidoInicial = input<PedidoJoiner | null>(null);
  readonly closed = output<void>();

  private readonly repasses = inject(RepassesService);
  private readonly comprovantes = inject(ComprovanteService);
  private readonly envios = inject(EnviosService);

  protected readonly icons = {
    AlertCircle,
    CheckCircle2,
    PackageCheck,
    Receipt,
    Send,
    UserCheck,
    X,
  };
  protected readonly INPUT_CLS = INPUT_CLS;
  protected readonly brl = brl;
  protected readonly val = inputValue;

  protected readonly cegId = signal("");
  protected readonly pedidoId = signal("");
  protected readonly username = signal("");
  protected readonly destinatario = signal<JoinerCadastro | null>(null);
  protected readonly naoEncontrada = signal(false);
  protected readonly pagamentoOk = signal(false);
  protected readonly obs = signal("");
  protected readonly comprovante = signal<File | null>(null);
  protected readonly sending = signal(false);
  protected readonly sent = signal(false);
  protected readonly erro = signal("");

  /** CEGs em que a joiner tem claim. */
  protected readonly cegs = computed(() => {
    const map = new Map<string, string>();
    for (const p of this.pedidos()) if (p.cegId) map.set(p.cegId, p.cegNome);
    return [...map].map(([id, nome]) => ({ id, nome }));
  });

  protected readonly itensDaCeg = computed(() =>
    this.pedidos().filter((p) => p.cegId === this.cegId()),
  );

  protected readonly pedidoSelecionado = computed(
    () => this.pedidos().find((p) => p.id === this.pedidoId()) ?? null,
  );

  protected readonly podeEnviar = computed(
    () =>
      !!this.pedidoSelecionado() &&
      !!this.destinatario() &&
      this.pagamentoOk() &&
      !!this.comprovante() &&
      !this.sending() &&
      !this.sent(),
  );

  constructor() {
    // Procura a joiner um instante depois da última tecla
    effect((onCleanup) => {
      const username = this.username().trim().replace(/^@+/, "");
      this.destinatario.set(null);
      this.naoEncontrada.set(false);
      if (username.length < 3) return;
      let atual = true;
      const timer = setTimeout(async () => {
        try {
          const joiner = await this.repasses.buscarJoiner(username);
          if (!atual) return;
          this.destinatario.set(joiner);
          this.naoEncontrada.set(!joiner);
        } catch {
          if (atual) this.erro.set("não deu para procurar a joiner. tente de novo.");
        }
      }, 400);
      onCleanup(() => {
        atual = false;
        clearTimeout(timer);
      });
    });
    effect(() => {
      if (!this.open()) return;
      const inicial = this.pedidoInicial();
      this.cegId.set(inicial?.cegId ?? "");
      this.pedidoId.set(inicial && this.motivoBloqueio(inicial) === null ? inicial.id : "");
      this.username.set("");
      this.pagamentoOk.set(false);
      this.obs.set("");
      this.comprovante.set(null);
      this.erro.set("");
      this.sent.set(false);
    });
  }

  protected resumoItens(p: PedidoJoiner): string {
    return itensComQuantidade(p.itens)
      .map(([k, q]) => `${q}× ${ITEM_LABELS[k] ?? k}`)
      .join(" · ");
  }

  /** null = pode repassar; caso contrário, o motivo exibido na opção. */
  protected motivoBloqueio(p: PedidoJoiner): string | null {
    if (!p.pagamentoConfirmado) return "aguardando pagamento";
    if (this.repasses.pendentePorPedido().has(p.id)) return "repasse em análise";
    if (this.envios.envioDoItem(p.id)) return "já está em um envio";
    return null;
  }

  /** Comprovante do pix que a destinatária fez para a remetente. */
  protected async anexarComprovante(): Promise<void> {
    const r = await this.comprovantes.pedir({
      titulo: "comprovante do repasse",
      mensagem: "anexe o pix que a joiner que vai receber o item fez para você.",
      valor: this.pedidoSelecionado()?.valorBrl,
      confirmar: "anexar",
    });
    if (r?.arquivo) this.comprovante.set(r.arquivo);
  }

  protected onCegChange(e: Event): void {
    this.cegId.set(inputValue(e));
    this.pedidoId.set("");
  }

  protected onOpenChange(open: boolean): void {
    if (!open && !this.sending()) this.closed.emit();
  }

  protected async handleConfirm(): Promise<void> {
    const pedido = this.pedidoSelecionado();
    const destinatario = this.destinatario();
    const comprovante = this.comprovante();
    if (!pedido || !destinatario || !this.pagamentoOk() || !comprovante) return;
    this.sending.set(true);
    this.erro.set("");
    try {
      await this.repasses.solicitar({
        pedidoId: pedido.id,
        destinatarioId: destinatario.id,
        observacao: this.obs().trim() || undefined,
        comprovante,
      });
      this.sent.set(true);
      setTimeout(() => {
        this.sent.set(false);
        this.closed.emit();
      }, 1000);
    } catch (err) {
      this.erro.set(err instanceof Error ? err.message : "erro ao solicitar repasse.");
    } finally {
      this.sending.set(false);
    }
  }
}
