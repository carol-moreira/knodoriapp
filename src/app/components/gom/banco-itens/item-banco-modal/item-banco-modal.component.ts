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
import { prepararImagem } from "@/lib/imagem";
import { TIPOS_IMAGEM } from "@/lib/mensagens-types";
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
import { ConfirmService } from "@/shared/confirm-dialog/confirm.service";
import { DialogComponent } from "@/shared/dialog.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { NumberValueDirective } from "@/shared/number-value.directive";
import { AssinaturaComponent } from "@/shared/assinatura/assinatura.component";
import { inputValue } from "@/shared/dom";
import { INPUT_CLS } from "@/components/gom/gerenciamento-cegs/cegs.model";

/**
 * Cadastro (um item por vez) e edição de um item do banco. No cadastro dá para seguir
 * cadastrando o próximo sem fechar o modal.
 */
@Component({
  selector: "app-item-banco-modal",
  imports: [
    CampoTagsComponent,
    DialogComponent,
    IconeSolidoDirective,
    NumberValueDirective,
    AssinaturaComponent,
  ],
  templateUrl: "./item-banco-modal.component.html",
  styleUrl: "./item-banco-modal.component.scss",
})
export class ItemBancoModalComponent {
  readonly open = input.required<boolean>();
  /** null = novo item. */
  readonly itemId = input<string | null>(null);
  readonly closed = output<void>();

  private readonly banco = inject(BancoItensService);
  private readonly claims = inject(ClaimsService);
  private readonly cegs = inject(CegsService);
  private readonly confirm = inject(ConfirmService);
  protected readonly ACEITA = TIPOS_IMAGEM.join(",");
  protected readonly INPUT_CLS = INPUT_CLS;
  protected readonly ITEM_STATUS = ITEM_STATUS_META;
  protected readonly categorias = Object.entries(ITEM_META) as [
    ItemKey,
    (typeof ITEM_META)[ItemKey],
  ][];
  protected readonly val = inputValue;

  protected readonly nome = signal("");
  protected readonly valor = signal(0);
  protected readonly categoria = signal<ItemKey | "">("");
  protected readonly notas = signal("");
  protected readonly tags = signal<string[]>([]);
  protected readonly naVitrine = signal(true);
  protected readonly etapa = signal<AvulsoStatus>("DISPONIVEL");
  /** Avulso pago não volta para a venda. */
  protected readonly etapas = computed(() =>
    this.pago() ? STATUS_AVULSO.filter((s) => !AVULSO_EM_VENDA.includes(s)) : STATUS_AVULSO,
  );
  protected readonly STATUS_META = CEG_STATUS_META;
  protected readonly continuar = signal(false);
  protected readonly erro = signal("");
  protected readonly salvando = signal(false);
  /** Código do último item cadastrado com "cadastrar outro" ligado. */
  protected readonly cadastrado = signal("");

  /** Foto escolhida agora, ainda não enviada. */
  private readonly foto = signal<File | null>(null);
  private readonly fotoRemovida = signal(false);
  /** Item já cadastrado cuja foto falhou: salvar de novo não repete o cadastro. */
  private readonly criado = signal<{ id: string; codigo: string; nome: string } | null>(null);
  private readonly previa = computed(() => {
    const foto = this.foto();
    return foto ? URL.createObjectURL(foto) : null;
  });
  protected readonly imagem = computed(
    () => this.previa() ?? (this.fotoRemovida() ? null : (this.item()?.foto ?? null)),
  );
  /** Livre ou avulso: tem foto e status próprios. Em uma CEG, valem os dela. */
  protected readonly avulso = computed(() => {
    const v = this.vinculo();
    return !v || !!v.ceg?.avulsos;
  });

  protected readonly item = computed(() => {
    const id = this.itemId();
    return id ? this.banco.porId(id) : undefined;
  });

  /** Onde o item está agora (CEG + item da CEG), se atrelado. */
  protected readonly vinculo = computed(() => {
    const id = this.itemId();
    const cegItem = id ? this.claims.itemDoBanco(id) : undefined;
    return cegItem ? { cegItem, ceg: this.cegs.porId(cegItem.cegId) } : undefined;
  });

  protected readonly pago = computed(() => this.vinculo()?.cegItem.pagamento === "PAGO");
  /** Com claim, "reservado" é automático e só acaba com o claim. */
  protected readonly comClaim = computed(() => !!this.vinculo());

  constructor() {
    effect((onCleanup) => {
      const url = this.previa();
      if (url) onCleanup(() => URL.revokeObjectURL(url));
    });
    effect(() => {
      if (!this.open()) return;
      const id = this.itemId();
      const item = untracked(() => (id ? this.banco.porId(id) : undefined));
      this.nome.set(item?.nome ?? "");
      this.valor.set(item?.valor ?? 0);
      this.categoria.set(item?.categoria ?? "");
      this.notas.set(item?.notas ?? "");
      this.tags.set(item?.tags ?? []);
      this.naVitrine.set(item?.naVitrine ?? true);
      this.etapa.set(item?.etapa ?? "DISPONIVEL");
      this.erro.set("");
      this.cadastrado.set("");
      this.limparFoto();
    });
  }

  protected onOpenChange(open: boolean): void {
    if (!open) this.closed.emit();
  }

  private limparFoto(): void {
    this.foto.set(null);
    this.fotoRemovida.set(false);
    this.criado.set(null);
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

  private async salvarFoto(id: string): Promise<void> {
    const foto = this.foto();
    if (foto) await this.banco.enviarFoto(id, foto);
    else if (this.fotoRemovida() && this.item()?.foto) await this.banco.removerFoto(id);
  }

  protected async salvar(): Promise<void> {
    if (this.salvando()) return;
    const dados = {
      nome: this.nome(),
      valor: this.valor() || 0,
      categoria: this.categoria() || undefined,
      notas: this.notas(),
      tags: this.tags(),
      naVitrine: this.naVitrine(),
      // Só quando mudou aqui: o status também muda sozinho, com o claim e o pagamento
      ...(this.avulso() && this.etapa() !== this.item()?.etapa ? { etapa: this.etapa() } : {}),
    };
    const id = this.itemId();
    this.salvando.set(true);
    let novo = this.criado();
    try {
      const existente = id ?? novo?.id;
      if (existente) await this.banco.atualizar(existente, dados);
      else this.criado.set((novo = await this.banco.adicionar(dados)));
      await this.salvarFoto(existente ?? novo!.id);
    } catch (e) {
      const motivo = (e as Error).message;
      this.erro.set(
        !id && this.criado() ? `o item foi cadastrado, mas a foto não: ${motivo}` : motivo,
      );
      return;
    } finally {
      this.salvando.set(false);
    }
    this.erro.set("");
    if (!novo || !this.continuar()) {
      this.closed.emit();
      return;
    }
    // Próximo item: mantém a categoria e as tags (costuma ser um lote do mesmo tipo)
    this.cadastrado.set(`${novo.codigo} · ${novo.nome}`);
    this.nome.set("");
    this.valor.set(0);
    this.notas.set("");
    this.limparFoto();
  }
}
