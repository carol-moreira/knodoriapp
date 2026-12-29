import {
  Component,
  DestroyRef,
  ElementRef,
  computed,
  afterRenderEffect,
  inject,
  input,
  output,
  signal,
  viewChild,
} from "@angular/core";

import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";

import { StarRainComponent } from "@/shared/star-rain/star-rain.component";
import { GoogleButtonComponent } from "../google-button/google-button.component";
import { LoginFormComponent } from "../login-form/login-form.component";
import { RegisterFormComponent } from "../register-form/register-form.component";

type AuthTab = "login" | "register";

/** Tempo do nome sozinho na tela, contado a partir da imagem carregada. */
const ABERTURA_MS = 1600;
/** Movimento mínimo para o toque virar arraste. */
const INICIO_ARRASTE_PX = 8;
/** Parte da altura que precisa ser arrastada para avançar… */
const FRACAO_PARA_AVANCAR = 0.25;
/** …ou a velocidade de um gesto curto e rápido (px/ms). */
const VELOCIDADE_PARA_AVANCAR = 0.5;

/**
 * Abertura → boas-vindas → login/cadastro. As duas primeiras são uma capa preta por cima do
 * formulário: no toque sai para cima (deslizando de baixo para cima); no mouse, para a direita (seta). Cores: visual padrão (ThemeService.setNeutro).
 */
@Component({
  selector: "app-auth-screen",
  imports: [
    IconeSolidoDirective,
    StarRainComponent,
    GoogleButtonComponent,
    LoginFormComponent,
    RegisterFormComponent,
  ],
  templateUrl: "./auth-screen.component.html",
  styleUrl: "./auth-screen.component.scss",
})
export class AuthScreenComponent {
  /** True na etapa do formulário. Quem decide é a rota (o voltar do aparelho também funciona). */
  readonly formulario = input(false);
  readonly avancar = output<void>();
  readonly voltar = output<void>();
  readonly authSuccess = output<void>();

  protected readonly tab = signal<AuthTab>("login");

  /** Mais estrelas em telas maiores. */
  protected readonly estrelas = Math.round(
    Math.min(110, Math.max(40, (innerWidth * innerHeight) / 22000)),
  );

  /** Chuva de meteoros: ciclos de tamanhos diferentes, para não caírem sempre juntos. */
  protected readonly meteoros = [
    { top: 4, left: 78, cauda: 9, ciclo: 7, espera: 0.8 },
    { top: 14, left: 104, cauda: 6, ciclo: 9, espera: 2.2 },
    { top: -4, left: 52, cauda: 7, ciclo: 11, espera: 3.6 },
    { top: 34, left: 108, cauda: 10, ciclo: 13, espera: 5 },
    { top: -6, left: 96, cauda: 5, ciclo: 8, espera: 6.4 },
  ];

  private readonly aberturaFeita = signal(false);
  protected readonly boasVindas = computed(() => this.aberturaFeita() || this.formulario());

  /** A capa sai para cima no toque e para a direita no mouse. */
  private readonly paraCima = signal(matchMedia("(pointer: coarse)").matches);
  /** Quanto a capa já subiu durante o arraste (px); null = sem arraste. */
  protected readonly arraste = signal<number | null>(null);
  protected readonly posicaoCapa = computed(() => {
    if (this.formulario()) return this.paraCima() ? "translate(0, -100%)" : "translate(100%, 0)";
    return `translate(0, ${-(this.arraste() ?? 0)}px)`;
  });

  private readonly titulo = viewChild.required<ElementRef<HTMLElement>>("titulo");
  private relogio?: ReturnType<typeof setTimeout>;
  private toque: { id: number; y: number; em: number } | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.relogio));
    // A capa fica inerte ao sair: o foco vai para o título (depois do render, sem o inert)
    afterRenderEffect(() => {
      if (this.formulario()) this.titulo().nativeElement.focus({ preventScroll: true });
    });
  }

  /** O nome carregou (ou falhou): começa a contar a abertura. */
  protected iniciarAbertura(): void {
    clearTimeout(this.relogio);
    this.relogio = setTimeout(() => this.aberturaFeita.set(true), ABERTURA_MS);
  }

  protected aoTocar(e: PointerEvent): void {
    if (e.pointerType === "mouse" || !e.isPrimary || !this.boasVindas()) return;
    this.paraCima.set(true);
    this.toque = { id: e.pointerId, y: e.clientY, em: e.timeStamp };
  }

  protected aoMover(e: PointerEvent): void {
    if (e.pointerType === "mouse") this.inclinarPara(e);
    if (this.toque?.id !== e.pointerId) return;
    const subiu = this.toque.y - e.clientY;
    if (this.arraste() === null) {
      if (subiu < INICIO_ARRASTE_PX) return;
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    }
    this.arraste.set(Math.max(0, subiu));
  }

  /** Posição do cursor (de -1 a 1) para o CSS: o logo se inclina de leve para ele. */
  private inclinarPara(e: PointerEvent): void {
    const capa = e.currentTarget as HTMLElement;
    capa.style.setProperty("--cursor-x", ((e.clientX / capa.clientWidth) * 2 - 1).toFixed(3));
    capa.style.setProperty("--cursor-y", ((e.clientY / capa.clientHeight) * 2 - 1).toFixed(3));
  }

  protected aoSoltar(e: PointerEvent): void {
    if (this.toque?.id !== e.pointerId) return;
    const subiu = this.arraste() ?? 0;
    const velocidade = subiu / Math.max(1, e.timeStamp - this.toque.em);
    const altura = (e.currentTarget as HTMLElement).clientHeight;
    this.cancelarToque();
    if (subiu > altura * FRACAO_PARA_AVANCAR || velocidade > VELOCIDADE_PARA_AVANCAR) {
      this.avancar.emit();
    }
  }

  protected cancelarToque(): void {
    this.toque = null;
    this.arraste.set(null);
  }
}
