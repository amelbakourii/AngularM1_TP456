import { Component, DestroyRef, effect, ElementRef, inject, input, signal, untracked, viewChild } from '@angular/core';
import { AudioGraphService, SpectrumFrame } from '../../shared/services/audio-graph.service';
import { Band, computeBars, logBands, stepPeaks } from '../../shared/utils/spectrum';

/** Largeur (px CSS) réservée à chaque barre, espace compris : fixe le nombre de barres. */
const BAR_PITCH = 6;
/** Part de cette largeur occupée par la barre (le reste est l'espace entre deux barres). */
const BAR_FILL = 0.7;
/** Assez de barres pour lire le spectre, pas trop pour rester lisible et léger à dessiner. */
const MIN_BARS = 8;
const MAX_BARS = 48;
/** Hauteur minimale d'une barre : au repos, une rangée de petits traits reste visible. */
const REST_HEIGHT = 2;
/** Épaisseur du trait de pic, et seuil sous lequel il n'est pas dessiné (pas de trait au ras du sol). */
const PEAK_HEIGHT = 2;
const PEAK_MIN = 0.03;

/** Couleurs lues dans les variables CSS de l'hôte (un canvas ne comprend pas var()). */
interface SpectrumColors {
  low: string;
  high: string;
  peak: string;
}

/**
 * Visualiseur de spectre du lecteur : barres de fréquences animées en temps réel.
 * Lit le spectre dans AudioGraphService ; les calculs sont dans shared/utils/spectrum.
 * La boucle requestAnimationFrame ne tourne que si `active` est vrai (lecture en cours)
 * et que l'utilisateur n'a pas demandé à réduire les animations.
 */
@Component({
  selector: 'app-spectrum',
  templateUrl: './spectrum.html',
  styleUrl: './spectrum.css',
})
export class SpectrumComponent {
  /** Vrai pendant la lecture : démarre l'animation ; faux (pause, fin) : l'arrête. */
  readonly active = input(false);

  private readonly audioGraph = inject(AudioGraphService);
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');

  // Taille CSS du canvas, fournie par le ResizeObserver (0 tant qu'il n'est pas mis en page).
  private readonly size = signal({ width: 0, height: 0 });
  // prefers-reduced-motion: reduce → aucune animation, seulement les barres au repos.
  private readonly reducedMotion = signal(false);

  // Identifiant de la prochaine image demandée (0 = boucle arrêtée).
  private frameId = 0;
  private lastFrame = 0;
  private peaks: number[] = [];
  // Bandes FFT de chaque barre, recalculées seulement si le nombre de barres ou le contexte change.
  private bands: Band[] = [];
  private bandsKey = '';
  private colors: SpectrumColors | null = null;

  constructor() {
    // Seul endroit qui démarre ou arrête la boucle : relancé quand active ou reducedMotion change.
    // untracked : les signaux lus par start/stop ne doivent pas devenir des dépendances de l'effet.
    effect(() => {
      const run = this.active() && !this.reducedMotion();
      untracked(() => {
        if (run) {
          this.start();
        } else {
          this.stop();
          this.drawRest();
        }
      });
    });

    const destroyRef = inject(DestroyRef);
    // Nettoyage obligatoire : sinon la boucle continuerait après la disparition du lecteur.
    destroyRef.onDestroy(() => this.stop());

    // jsdom (tests) ne fournit ni matchMedia ni ResizeObserver : le composant s'en passe.
    if (typeof matchMedia === 'function') {
      const query = matchMedia('(prefers-reduced-motion: reduce)');
      this.reducedMotion.set(query.matches);
      // Réglage modifié pendant l'écoute : pris en compte sans recharger la page.
      const onChange = (event: MediaQueryListEvent) => this.reducedMotion.set(event.matches);
      query.addEventListener('change', onChange);
      destroyRef.onDestroy(() => query.removeEventListener('change', onChange));
    }
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(([entry]) => this.resize(entry.contentRect.width, entry.contentRect.height));
      observer.observe(this.host.nativeElement);
      destroyRef.onDestroy(() => observer.disconnect());
    }
  }

  private start(): void {
    if (this.frameId) return;
    this.lastFrame = 0;
    this.frameId = requestAnimationFrame(this.tick);
  }

  private stop(): void {
    if (this.frameId) cancelAnimationFrame(this.frameId);
    this.frameId = 0;
    this.peaks = [];
  }

  /** Une image : lecture du spectre, calcul des barres et des pics, dessin, puis image suivante. */
  private readonly tick = (now: number): void => {
    const frame = this.audioGraph.frequencyData();
    if (!frame) {
      // Plus de graphe (piste retirée) : rien à animer.
      this.frameId = 0;
      this.drawRest();
      return;
    }
    const dt = this.lastFrame ? now - this.lastFrame : 0;
    this.lastFrame = now;
    const bars = computeBars(frame.data, this.bandsFor(frame));
    this.peaks = stepPeaks(this.peaks, bars, dt);
    this.draw(bars, this.peaks);
    this.frameId = requestAnimationFrame(this.tick);
  };

  /** Nombre de barres selon la largeur disponible (moins de barres sur mobile). */
  private barCount(): number {
    return Math.min(MAX_BARS, Math.max(MIN_BARS, Math.floor(this.size().width / BAR_PITCH)));
  }

  private bandsFor(frame: SpectrumFrame): Band[] {
    const count = this.barCount();
    const key = `${count}:${frame.data.length}:${frame.sampleRate}`;
    if (key !== this.bandsKey) {
      this.bands = logBands(count, frame.data.length, frame.sampleRate);
      this.bandsKey = key;
    }
    return this.bands;
  }

  /** Taille physique du canvas = taille CSS × devicePixelRatio, pour des barres nettes (écrans Retina). */
  private resize(width: number, height: number): void {
    const canvas = this.canvas().nativeElement;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    this.colors = this.readColors();
    this.size.set({ width, height });
    // Changer canvas.width efface le dessin : en pause, on redessine le repos tout de suite ;
    // pendant la lecture, l'image suivante s'en charge.
    if (!this.frameId) this.drawRest();
  }

  /** Barres au repos (pause, mouvement réduit) : une seule image, pas de boucle. */
  private drawRest(): void {
    this.draw(new Array<number>(this.barCount()).fill(0), []);
  }

  /** Barres en dégradé depuis le bas, et trait de pic au-dessus de chacune. */
  private draw(bars: readonly number[], peaks: readonly number[]): void {
    // Taille vérifiée avant de lire le canvas : au premier passage de l'effet, la vue n'existe pas encore.
    const { width, height } = this.size();
    if (width <= 0 || height <= 0 || bars.length === 0) return;
    const canvas = this.canvas().nativeElement;
    const context = canvas.getContext('2d');
    if (!context) return;

    // Le repère suit les px CSS ; le facteur réellement appliqué au canvas fait la conversion.
    const dpr = canvas.width / width;
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, width, height);

    const colors = (this.colors ??= this.readColors());
    // Un seul dégradé pour toute la hauteur : une barre basse n'est que rose, une barre haute s'éclaircit.
    const gradient = context.createLinearGradient(0, height, 0, 0);
    gradient.addColorStop(0, colors.low);
    gradient.addColorStop(1, colors.high);

    const step = width / bars.length;
    const barWidth = Math.max(1, step * BAR_FILL);
    // Les pics dépassent : on réserve leur épaisseur en haut pour qu'ils ne sortent pas du canvas.
    const usable = height - PEAK_HEIGHT;

    context.fillStyle = gradient;
    for (let i = 0; i < bars.length; i++) {
      const barHeight = Math.max(REST_HEIGHT, bars[i] * usable);
      context.fillRect(i * step + (step - barWidth) / 2, height - barHeight, barWidth, barHeight);
    }

    context.fillStyle = colors.peak;
    for (let i = 0; i < peaks.length && i < bars.length; i++) {
      if (peaks[i] < PEAK_MIN) continue;
      context.fillRect(i * step + (step - barWidth) / 2, usable - peaks[i] * usable, barWidth, PEAK_HEIGHT);
    }
  }

  private readColors(): SpectrumColors {
    const style = getComputedStyle(this.host.nativeElement);
    const read = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
    return {
      low: read('--spectrum-low', '#ff4fa3'),
      high: read('--spectrum-high', '#ffc2e0'),
      peak: read('--spectrum-peak', '#ffffffcc'),
    };
  }
}
