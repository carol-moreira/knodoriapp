import { Component, computed, inject, input, linkedSignal, output, signal } from "@angular/core";
import { RouterLink } from "@angular/router";
import { CobrancasService } from "@/services/cobrancas.service";
import {
  TIPO_DEBITO_META,
  brl,
  telefoneWhatsApp,
  textoTotal,
  valoresDaCobranca,
  type Debito,
  type Devedor,
} from "@/lib/financeiro-types";
import { erroDe } from "@/services/api.service";
import { MensagensProntasService } from "@/services/mensagens-prontas.service";
import { DialogComponent } from "@/shared/dialog.component";
import { inputValue } from "@/shared/dom";
import { LinkPerfilComponent } from "@/shared/link-perfil/link-perfil.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";

/**
 * GOM escolhe o que cobrar (itens / frete / taxas). A cobrança é registrada e a joiner é avisada
 * no app; a mensagem abre pronta no WhatsApp da própria GOM.
 */
@Component({
  selector: "app-cobranca-whatsapp-modal",
  imports: [RouterLink, LinkPerfilComponent, DialogComponent, IconeSolidoDirective],
  templateUrl: "./cobranca-whatsapp-modal.component.html",
  styleUrl: "./cobranca-whatsapp-modal.component.scss",
})
export class CobrancaWhatsappModalComponent {
  readonly open = input.required<boolean>();
  readonly devedor = input.required<Devedor | null>();
  readonly closed = output<void>();

  private readonly prontas = inject(MensagensProntasService);
  private readonly cobrancas = inject(CobrancasService);
  protected readonly TIPO_META = TIPO_DEBITO_META;
  protected readonly brl = brl;
  protected readonly val = inputValue;

  /** Ao abrir, todos os débitos vêm marcados. */
  protected readonly selecionados = linkedSignal<Set<string>>(() => {
    this.open();
    return new Set(this.devedor()?.debitos.map((d) => d.id) ?? []);
  });

  protected readonly debitosSelecionados = computed<Debito[]>(() => {
    const sel = this.selecionados();
    return this.devedor()?.debitos.filter((d) => sel.has(d.id)) ?? [];
  });

  protected readonly total = computed(() => textoTotal(this.debitosSelecionados()));

  private readonly textoPronto = computed(() => {
    const devedor = this.devedor();
    const debitos = this.debitosSelecionados();
    if (!devedor || debitos.length === 0) return "";
    return this.prontas.montar("cobranca", valoresDaCobranca(devedor, debitos));
  });
  /** Gerada a partir da seleção; a GOM pode editar (mudar a seleção regenera o texto). */
  protected readonly mensagem = linkedSignal(() => {
    this.open();
    return this.textoPronto();
  });

  protected readonly telefone = computed(() => {
    // Só no privado de quem aceitou
    const d = this.devedor();
    return d?.whatsapp ? telefoneWhatsApp(d.telefone ?? "") : null;
  });

  /** Abre o WhatsApp da própria GOM com a mensagem pronta. */
  protected readonly linkWhatsApp = computed(() => {
    const tel = this.telefone();
    return tel ? `https://wa.me/${tel}?text=${encodeURIComponent(this.mensagem())}` : null;
  });

  protected readonly podeEnviar = computed(
    () => this.debitosSelecionados().length > 0 && !!this.mensagem().trim(),
  );

  protected readonly sending = signal(false);
  protected readonly sent = signal(false);
  protected readonly erro = signal("");

  protected toggle(id: string): void {
    this.selecionados.update((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  protected onOpenChange(open: boolean): void {
    if (!open && !this.sending()) {
      this.erro.set("");
      this.sent.set(false);
      this.closed.emit();
    }
  }

  protected async registrar(): Promise<void> {
    const devedor = this.devedor();
    if (!devedor || !this.podeEnviar() || this.sending() || this.sent()) return;
    this.sending.set(true);
    const ids = this.debitosSelecionados().map((d) => d.id);
    const erro = await erroDe(
      this.cobrancas.registrar(devedor.joinerId, ids, this.mensagem().trim()),
    );
    this.sending.set(false);
    this.erro.set(erro ?? "");
    if (erro) return;
    this.sent.set(true);
    setTimeout(() => this.onOpenChange(false), 1100);
  }

  /** Depois do clique: o link precisa continuar no DOM para o navegador abrir o WhatsApp. */
  protected registrarComWhatsApp(): void {
    setTimeout(() => void this.registrar());
  }

  protected fmtDate(iso: string): string {
    return new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "short" });
  }
}
