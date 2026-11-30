import {
  afterRenderEffect,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { AudioGraphService } from '../../shared/services/audio-graph.service';
import { EQ_BANDS, logFrequencies } from '../../shared/utils/equalizer';

/** Nombre de points de la courbe : bien plus que de pixels utiles, coût négligeable. */
const POINTS = 256;
/** Plage verticale ±15 dB : deux bandes voisines à +12 dB se cumulent un peu au-delà de 12. */
const RANGE_DB = 15;
const MIN_FREQ = 20;
const MAX_FREQ = 20_000;
const GRID_DB = [-12, -6, 0, 6, 12];

interface CurveColors {
  line: string;
  fill: string;
  grid: string;
  muted: string;
}

/**
 * Courbe de réponse globale de l'égaliseur (gain en dB selon la fréquence, échelle log).
 * Recalculée dès que les gains changent : getFrequencyResponse() via AudioGraphService.
 * Décorative pour les lecteurs d'écran : les sliders portent déjà chaque valeur.
 */
@Component({
  selector: 'app-eq-curve',
  templateUrl: './eq-curve.html',
  styleUrl: './eq-curve.css',
})
export class EqCurveComponent {
  /** Gains (dB) dans l'ordre des bandes. */
  readonly gains = input.required<readonly number[]>();
  /** Égaliseur contourné : courbe en pointillés grisés (réglage conservé mais pas appliqué). */
  readonly bypassed = input(false);

  private readonly graph = inject(AudioGraphService);
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly frequencies = logFrequencies(POINTS, MIN_FREQ, MAX_FREQ);
  private readonly size = signal({ width: 0, height: 0 });
  private colors: CurveColors | null = null;

  /** Réponse en dB pour chaque point ; null si la WebAudio API est indisponible. */
  readonly response = computed(() => this.graph.frequencyResponse(this.frequencies, this.gains()));

  constructor() {
    afterRenderEffect(() => this.draw());
    // jsdom (tests) ne fournit pas ResizeObserver : la courbe n'y est simplement pas dessinée.
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(([entry]) => this.resize(entry.contentRect.width, entry.contentRect.height));
      observer.observe(this.host.nativeElement);
      inject(DestroyRef).onDestroy(() => observer.disconnect());
    }
  }

  /** Taille physique = taille CSS × devicePixelRatio : trait net sur les écrans haute densité. */
  private resize(width: number, height: number): void {
    const canvas = this.canvas().nativeElement;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    this.colors = this.readColors();
    this.size.set({ width, height });
  }

  private draw(): void {
    // Tous les signaux lus avant le premier return : afterRenderEffect les suit tous.
    const response = this.response();
    const bypassed = this.bypassed();
    const { width, height } = this.size();
    if (!response || width <= 0 || height <= 0) return;
    const context = this.canvas().nativeElement.getContext('2d');
    if (!context) return;

    const dpr = this.canvas().nativeElement.width / width;
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, width, height);
    const colors = (this.colors ??= this.readColors());
    const y = (db: number) => height / 2 - (Math.max(-RANGE_DB, Math.min(RANGE_DB, db)) / RANGE_DB) * (height / 2);
    const x = (frequency: number) => (Math.log(frequency / MIN_FREQ) / Math.log(MAX_FREQ / MIN_FREQ)) * width;

    // Grille : niveaux en dB (0 dB plus marqué) et fréquences des bandes.
    context.lineWidth = 1;
    context.strokeStyle = colors.grid;
    context.fillStyle = colors.muted;
    context.font = '10px system-ui, sans-serif';
    for (const db of GRID_DB) {
      context.globalAlpha = db === 0 ? 1 : 0.5;
      context.beginPath();
      context.moveTo(0, Math.round(y(db)) + 0.5);
      context.lineTo(width, Math.round(y(db)) + 0.5);
      context.stroke();
    }
    for (const band of EQ_BANDS) {
      context.globalAlpha = 0.35;
      context.beginPath();
      context.moveTo(Math.round(x(band.frequency)) + 0.5, 0);
      context.lineTo(Math.round(x(band.frequency)) + 0.5, height);
      context.stroke();
    }
    context.globalAlpha = 1;
    context.fillText('+12', 2, y(12) - 2);
    context.fillText('-12', 2, y(-12) - 2);

    // Courbe : un point par fréquence mesurée, répartis régulièrement sur l'axe log.
    context.beginPath();
    for (let i = 0; i < response.length; i++) {
      const px = (i / (response.length - 1)) * width;
      if (i === 0) context.moveTo(px, y(response[i]));
      else context.lineTo(px, y(response[i]));
    }
    if (bypassed) {
      context.setLineDash([4, 4]);
      context.strokeStyle = colors.muted;
    } else {
      context.strokeStyle = colors.line;
    }
    context.lineWidth = 2;
    context.stroke();
    context.setLineDash([]);

    // Zone entre la courbe et 0 dB : on voit d'un coup d'œil ce qui est renforcé ou atténué.
    if (!bypassed) {
      context.lineTo(width, y(0));
      context.lineTo(0, y(0));
      context.closePath();
      context.fillStyle = colors.fill;
      context.fill();
    }
  }

  private readColors(): CurveColors {
    const style = getComputedStyle(this.host.nativeElement);
    const read = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
    return {
      line: read('--curve-line', '#ff4fa3'),
      fill: read('--curve-fill', '#ff4fa333'),
      grid: read('--curve-grid', '#ffffff2e'),
      muted: read('--curve-muted', '#b3b3b3'),
    };
  }
}
