import { CdkTrapFocus } from "@angular/cdk/a11y";
import { DOCUMENT } from "@angular/common";
import { Component, ElementRef, effect, inject, signal, untracked, viewChild } from "@angular/core";
import { TutorialService } from "@/services/tutorial.service";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";

interface Retangulo {
  top: number;
  left: number;
  width: number;
  height: number;
}

/** Tempo para a tela carregar antes de aceitar um alvo de reserva. */
const ESPERA_ALVO = 1500;
const MARGEM = 12;
const FOLGA = 6;
/** Faixas cobertas pelo header e pela barra inferior. */
const TOPO = 72;
const RODAPE = 88;

const igual = (a: Retangulo | null, b: Retangulo | null) =>
  a === b ||
  (!!a &&
    !!b &&
    a.top === b.top &&
    a.left === b.left &&
    a.width === b.width &&
    a.height === b.height);

/** Alvos presos à tela (header e navegação) não rolam com a página. */
const fixo = (nome: string) => nome.startsWith("nav:") || nome.startsWith("topo:");

/**
 * Tutorial guiado sobre as telas reais (TutorialService): destaca o elemento do passo e mostra o
 * texto ao lado. O alvo é medido a cada quadro, porque as listas carregam e mudam o layout.
 */
@Component({
  selector: "app-tutorial",
  imports: [CdkTrapFocus, IconeSolidoDirective],
  templateUrl: "./tutorial.component.html",
  styleUrl: "./tutorial.component.scss",
})
export class TutorialComponent {
  protected readonly tutorial = inject(TutorialService);
  private readonly document = inject(DOCUMENT);
  private readonly cartao = viewChild<ElementRef<HTMLElement>>("cartao");

  protected readonly foco = signal<Retangulo | null>(null, { equal: igual });
  protected readonly posicao = signal(
    { top: 0, left: 0 },
    {
      equal: (a, b) => a.top === b.top && a.left === b.left,
    },
  );

  private inicioPasso = 0;
  private ultimaRolagem = 0;

  constructor() {
    effect(() => {
      if (!this.tutorial.passo()) return;
      this.inicioPasso = performance.now();
      this.ultimaRolagem = 0;
    });

    // Aberto: acompanha o alvo, prende a rolagem e devolve o foco no fim
    effect((onCleanup) => {
      const cartao = this.cartao()?.nativeElement;
      if (!cartao) return;
      const { body } = this.document;
      const focoAnterior = this.document.activeElement as HTMLElement | null;
      const rolagem = body.style.overflow;
      body.style.overflow = "hidden";
      let quadro = 0;
      const acompanhar = () => {
        untracked(() => this.medir(cartao));
        quadro = requestAnimationFrame(acompanhar);
      };
      acompanhar();
      onCleanup(() => {
        cancelAnimationFrame(quadro);
        body.style.overflow = rolagem;
        this.foco.set(null);
        if (focoAnterior?.isConnected) focoAnterior.focus({ preventScroll: true });
      });
    });
  }

  protected tecla(e: KeyboardEvent): void {
    if (e.key === "Escape") this.tutorial.parar();
    else if (e.key === "ArrowRight") void this.tutorial.proximo();
    else if (e.key === "ArrowLeft") void this.tutorial.voltar();
    else return;
    e.preventDefault();
  }

  private medir(cartao: HTMLElement): void {
    // A tela que abriu por baixo pode ter pedido o foco
    if (!cartao.contains(this.document.activeElement)) cartao.focus({ preventScroll: true });

    const vw = this.document.documentElement.clientWidth;
    const vh = window.innerHeight;
    const alvo = this.acharAlvo();
    const r = alvo?.el.getBoundingClientRect();

    if (alvo && r && !alvo.fixo) this.rolar(alvo.el, r, vh);

    let foco: Retangulo | null = null;
    if (r) {
      const top = Math.max(r.top - FOLGA, 4);
      const left = Math.max(r.left - FOLGA, 4);
      const bottom = Math.min(r.bottom + FOLGA, vh - 4);
      const right = Math.min(r.right + FOLGA, vw - 4);
      if (bottom > top && right > left)
        foco = { top, left, width: right - left, height: bottom - top };
    }
    this.foco.set(foco);

    const { offsetWidth: w, offsetHeight: h } = cartao;
    if (!foco) {
      this.posicao.set({ top: Math.max(MARGEM, (vh - h) / 2), left: (vw - w) / 2 });
      return;
    }
    const base = foco.top + foco.height;
    const abaixo = base + MARGEM;
    const acima = foco.top - MARGEM - h;
    const livre = vh - MARGEM - h;
    const top =
      abaixo <= livre
        ? abaixo
        : acima >= MARGEM
          ? acima
          : // Alvo alto demais: o cartão fica na ponta oposta ao começo dele
            Math.max(MARGEM, foco.top < vh / 2 ? livre : MARGEM);
    const centro = foco.left + foco.width / 2 - w / 2;
    this.posicao.set({ top, left: Math.min(Math.max(centro, MARGEM), vw - w - MARGEM) });
  }

  private acharAlvo(): { el: HTMLElement; fixo: boolean } | null {
    const passo = this.tutorial.passo();
    if (!passo) return null;
    const [primeiro, ...outros] = [...(passo.alvo ?? []), `nav:${passo.rota}`, "nav:mais"];
    const esperando = performance.now() - this.inicioPasso < ESPERA_ALVO;
    // Um alvo preso à tela não depende de carregamento
    const nomes = esperando && !fixo(primeiro) ? [primeiro] : [primeiro, ...outros];
    for (const nome of nomes) {
      const el = [...this.document.querySelectorAll<HTMLElement>(`[data-tutorial="${nome}"]`)].find(
        (e) => e.offsetWidth > 0 && e.offsetHeight > 0,
      );
      if (el) return { el, fixo: fixo(nome) };
    }
    return null;
  }

  /** Traz o alvo para a área livre entre o header e a barra inferior. */
  private rolar(el: HTMLElement, r: DOMRect, vh: number): void {
    const agora = performance.now();
    const cabe = r.height < vh - TOPO - RODAPE;
    const visivel = r.top >= TOPO - FOLGA * 2 && (cabe ? r.bottom <= vh - RODAPE : r.top < vh / 2);
    if (visivel || agora - this.ultimaRolagem < 300) return;
    this.ultimaRolagem = agora;
    const doc = this.document.documentElement;
    doc.scrollTo({ top: doc.scrollTop + r.top - TOPO - MARGEM, behavior: "instant" });
  }
}
