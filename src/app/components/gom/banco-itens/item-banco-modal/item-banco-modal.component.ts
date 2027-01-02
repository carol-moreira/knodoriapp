import { CampoGrupoKpopComponent } from "@/components/gom/campo-grupo-kpop/campo-grupo-kpop.component";
import { CampoGrupoComponent } from "@/components/gom/campo-grupo/campo-grupo.component";
import type { Grupo } from "@/lib/grupos";
import { erroGrupoKpop } from "@/lib/grupos-kpop";
import { CampoTagsComponent } from "@/components/gom/campo-tags/campo-tags.component";
import {
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from "@angular/core";
import { MAX_DESCONTO, comDesconto, descontoDe } from "@/lib/desconto";
import {
  AVULSO_EM_VENDA,
  CEG_STATUS_META,
  STATUS_AVULSO,
  type AvulsoStatus,
} from "@/lib/ceg-status";
import { ITEM_META, type ItemKey } from "@/lib/gom-types";
import { ITEM_STATUS_META } from "@/lib/claims-types";
import { BancoItensService } from "@/services/banco-itens.service";
import { CegsService } from "@/services/cegs.service";
import { ClaimsService } from "@/services/claims.service";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { DialogComponent } from "@/shared/dialog.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { NumberValueDirective } from "@/shared/number-value.directive";
import { AssinaturaComponent } from "@/shared/assinatura/assinatura.component";
import { inputValue } from "@/shared/dom";
import { FotosDoItemComponent } from "@/components/gom/fotos-do-item/fotos-do-item.component";
import type { ImagemEscolhida } from "@/shared/escolher-imagens/escolher-imagens.component";
import { INPUT_CLS, brl } from "@/components/gom/gerenciamento-cegs/cegs.model";

/**
 * Edição de um item do banco. O cadastro é no NovosItensModalComponent.
 */
@Component({
  selector: "app-item-banco-modal",
  imports: [
    CampoGrupoComponent,
    CampoGrupoKpopComponent,
    CampoTagsComponent,
    DialogComponent,
    FotosDoItemComponent,
    IconeSolidoDirective,
    NumberValueDirective,
    AssinaturaComponent,
  ],
  templateUrl: "./item-banco-modal.component.html",
  styleUrl: "./item-banco-modal.component.scss",
})
export class ItemBancoModalComponent {
  readonly open = input.required<boolean>();
  readonly itemId = input.required<string>();
  readonly closed = output<void>();

  private readonly banco = inject(BancoItensService);
  private readonly claims = inject(ClaimsService);
  private readonly cegs = inject(CegsService);
  private readonly avisos = inject(AvisosService);
  protected readonly MAX_DESCONTO = MAX_DESCONTO;
  protected readonly brl = brl;
  protected readonly INPUT_CLS = INPUT_CLS;
  protected readonly ITEM_STATUS = ITEM_STATUS_META;
  protected readonly categorias = Object.entries(ITEM_META) as [
    ItemKey,
    (typeof ITEM_META)[ItemKey],
  ][];
  protected readonly val = inputValue;

  protected readonly nome = signal("");
  /** Sem o desconto. */
  protected readonly valor = signal(0);
  protected readonly desconto = signal(0);
  protected readonly valorFinal = computed(
    () => comDesconto(Math.round(this.valor() * 100), this.desconto()) / 100,
  );
  protected readonly categoria = signal<ItemKey | "">("");
  protected readonly notas = signal("");
  protected readonly tags = signal<string[]>([]);
  protected readonly grupo = signal<Grupo | null>(null);
  protected readonly grupoKpop = signal<string | null>(null);
  protected readonly naVitrine = signal(true);
  protected readonly etapa = signal<AvulsoStatus>("DISPONIVEL");
  /** Avulso pago não volta para a venda. */
  protected readonly etapas = computed(() =>
    this.pago() ? STATUS_AVULSO.filter((s) => !AVULSO_EM_VENDA.includes(s)) : STATUS_AVULSO,
  );
  protected readonly STATUS_META = CEG_STATUS_META;
  protected readonly erro = signal("");
  protected readonly salvando = signal(false);

  /** Fotos escolhidas agora, enviadas ao salvar. */
  protected readonly fotosNovas = signal<ImagemEscolhida[]>([]);
  /** Fora de CEG ou avulso: tem status próprio. Em uma CEG, vale o dela. */
  protected readonly avulso = computed(() => {
    const v = this.vinculo();
    return !v || !!v.ceg?.avulsos;
  });

  protected readonly item = computed(() => this.banco.porId(this.itemId()));

  /** Onde o item está agora (CEG + item da CEG), se atrelado. */
  protected readonly vinculo = computed(() => {
    const cegItem = this.claims.itemDoBanco(this.itemId());
    return cegItem ? { cegItem, ceg: this.cegs.porId(cegItem.cegId) } : undefined;
  });

  protected readonly pago = computed(() => this.vinculo()?.cegItem.pagamento === "PAGO");
  /** Com claim, "reservado" é automático e só acaba com o claim. */
  protected readonly comClaim = computed(() => !!this.vinculo());

  constructor() {
    effect(() => {
      if (!this.open()) return;
      const id = this.itemId();
      const item = untracked(() => this.banco.porId(id));
      this.nome.set(item?.nome ?? "");
      this.valor.set(item?.valorCheio ?? item?.valor ?? 0);
      this.desconto.set(item ? descontoDe(item.valor, item.valorCheio) : 0);
      this.categoria.set(item?.categoria ?? "");
      this.notas.set(item?.notas ?? "");
      this.tags.set(item?.tags ?? []);
      this.grupo.set(item?.grupo ?? null);
      this.grupoKpop.set(item?.grupoKpop ?? null);
      this.naVitrine.set(item?.naVitrine ?? true);
      this.etapa.set(item?.etapa ?? "DISPONIVEL");
      this.erro.set("");
      this.fotosNovas.set([]);
    });
  }

  protected onOpenChange(open: boolean): void {
    if (!open) this.closed.emit();
  }

  protected async salvar(): Promise<void> {
    if (this.salvando()) return;
    const invalido = erroGrupoKpop(this.grupoKpop());
    this.erro.set(invalido ?? "");
    if (invalido) return;
    const dados = {
      nome: this.nome(),
      valor: this.valor() || 0,
      desconto: this.desconto() || 0,
      categoria: this.categoria() || undefined,
      notas: this.notas(),
      tags: this.tags(),
      grupo: this.grupo(),
      grupoKpop: this.grupoKpop(),
      naVitrine: this.naVitrine(),
      // Só quando mudou aqui: o status também muda sozinho, com o claim e o pagamento
      ...(this.avulso() && this.etapa() !== this.item()?.etapa ? { etapa: this.etapa() } : {}),
    };
    const id = this.itemId();
    this.salvando.set(true);
    try {
      await this.banco.atualizar(id, dados);
      const fotos = this.fotosNovas().map((f) => f.arquivo);
      if (fotos.length) {
        // Fecha mesmo assim: salvar de novo repetiria as fotos que já subiram
        await this.banco
          .incluirFotos(id, fotos)
          .catch((e: Error) => this.avisos.mostrar(`faltaram fotos do item: ${e.message}`));
      }
      this.closed.emit();
    } catch (e) {
      this.erro.set((e as Error).message);
    } finally {
      this.salvando.set(false);
    }
  }
}
