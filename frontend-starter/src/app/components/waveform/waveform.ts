import {
  afterRenderEffect,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { formatTime } from '../../shared/utils/format-time';

/** Largeur (px CSS) réservée à chaque barre, espace compris : fixe le nombre de barres visibles. */
const BAR_PITCH = 3;
/** Part de cette largeur occupée par la barre elle-même (le reste est l'espace entre deux barres). */
const BAR_FILL = 0.6;
/** Hauteur minimale d'une barre : les passages silencieux restent visibles. */
const MIN_BAR_HEIGHT = 2;
/** Pas des flèches gauche/droite, en secondes. */
const KEYBOARD_STEP = 5;

/** Couleurs lues dans les variables CSS de l'hôte (un canvas ne comprend pas var()). */
interface WaveColors {
  played: string;
  hover: string;
  rest: string;
}

/**
 * Forme d'onde cliquable du lecteur. Ne connaît pas l'élément <audio> :
 * elle reçoit la progression (0..1) et émet la position demandée (0..1) via seek.
 */
@Component({
  selector: 'app-waveform',
  templateUrl: './waveform.html',
  styleUrl: './waveform.css',
  host: {
    // L'hôte joue le rôle d'un curseur natif pour les lecteurs d'écran et le clavier.
    role: 'slider',
    tabindex: '0',
    'aria-label': 'Position dans le morceau',
    'aria-valuemin': '0',
    '[attr.aria-valuemax]': 'max()',
    '[attr.aria-valuenow]': 'now()',
    '[attr.aria-valuetext]': 'valueText()',
    '(keydown)': 'onKeydown($event)',
    '(pointerdown)': 'onPointerDown($event)',
    '(pointermove)': 'onPointerMove($event)',
    '(pointerup)': 'onPointerUp($event)',
    '(pointercancel)': 'onPointerUp($event)',
    '(pointerleave)': 'hoverRatio.set(null)',
  },
})
export class WaveformComponent {
  /** Pics normalisés (0..1), calculés une fois par WaveformService. */
  readonly peaks = input.required<number[]>();
  /** Part déjà jouée du morceau (0..1). */
  readonly progress = input(0);
  /** Durée en secondes : sert au texte lu par les lecteurs d'écran et au pas de 5 s. */
  readonly duration = input(0);
  /** Position demandée par un clic, un glisser ou le clavier (0..1). */
  readonly seek = output<number>();

  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');

  // Taille CSS du canvas, fournie par le ResizeObserver (0 tant qu'il n'est pas mis en page).
  private readonly size = signal({ width: 0, height: 0 });
  // Position survolée (0..1) : aperçu de l'endroit où un clic enverrait la lecture.
  readonly hoverRatio = signal<number | null>(null);
  // Glisser en cours : chaque pointermove déplace la lecture.
  private dragging = false;
  private colors: WaveColors | null = null;

  private readonly ratio = computed(() => clamp(this.progress()));
  // Valeurs ARIA en secondes entières, plus parlantes qu'un pourcentage.
  readonly max = computed(() => Math.round(this.duration()));
  readonly now = computed(() => Math.round(this.ratio() * this.duration()));
  readonly valueText = computed(
    () => `${formatTime(this.ratio() * this.duration())} sur ${formatTime(this.duration())}`,
  );

  constructor() {
    // Redessin après le rendu, relancé dès que peaks, progress, hoverRatio ou size changent.
    afterRenderEffect(() => this.draw());

    // Redimensionnement (fenêtre, passage en mobile, zoom) : nouvelle taille et redessin net.
    // jsdom (tests) ne fournit pas ResizeObserver : la forme d'onde n'y est simplement pas dessinée.
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(([entry]) => this.resize(entry.contentRect.width, entry.contentRect.height));
      observer.observe(this.host.nativeElement);
      inject(DestroyRef).onDestroy(() => observer.disconnect());
    }
  }

  /** Flèches : ±5 s ; Début/Fin : début ou fin du morceau. */
  onKeydown(event: KeyboardEvent): void {
    const duration = this.duration();
    if (!duration) return;
    const step = KEYBOARD_STEP / duration;
    let target: number;
    switch (event.key) {
      case 'ArrowLeft':
      case 'ArrowDown':
        target = this.ratio() - step;
        break;
      case 'ArrowRight':
      case 'ArrowUp':
        target = this.ratio() + step;
        break;
      case 'Home':
        target = 0;
        break;
      case 'End':
        target = 1;
        break;
      default:
        return;
    }
    // Empêche le défilement de la page par les flèches.
    event.preventDefault();
    this.seek.emit(clamp(target));
  }

  /** Clic (bouton principal) ou doigt posé : déplacement immédiat, puis suivi du glisser. */
  onPointerDown(event: PointerEvent): void {
    if (event.button !== 0) return;
    this.dragging = true;
    // Capture : le glisser continue même si le pointeur sort de la forme d'onde.
    this.host.nativeElement.setPointerCapture?.(event.pointerId);
    this.seek.emit(this.ratioAt(event));
  }

  onPointerMove(event: PointerEvent): void {
    const ratio = this.ratioAt(event);
    this.hoverRatio.set(ratio);
    if (this.dragging) this.seek.emit(ratio);
  }

  onPointerUp(event: PointerEvent): void {
    if (!this.dragging) return;
    this.dragging = false;
    this.host.nativeElement.releasePointerCapture?.(event.pointerId);
  }

  /** Abscisse du pointeur → position 0..1 dans le morceau. */
  private ratioAt(event: PointerEvent): number {
    const rect = this.host.nativeElement.getBoundingClientRect();
    return rect.width > 0 ? clamp((event.clientX - rect.left) / rect.width) : 0;
  }

  /** Taille physique du canvas = taille CSS × devicePixelRatio, pour des barres nettes (écrans Retina). */
  private resize(width: number, height: number): void {
    const canvas = this.canvas().nativeElement;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    this.colors = this.readColors();
    this.size.set({ width, height });
    // Changer canvas.width efface le dessin : redessin immédiat, sans attendre le rendu suivant.
    this.draw();
  }

  /** Barres arrondies, symétriques autour de l'axe horizontal ; jouées / survolées / restantes. */
  private draw(): void {
    // Tous les signaux sont lus avant le premier return : afterRenderEffect les suit tous.
    const peaks = this.peaks();
    const progress = this.ratio();
    const hover = this.hoverRatio();
    const { width, height } = this.size();
    const canvas = this.canvas().nativeElement;
    const context = width > 0 && height > 0 ? canvas.getContext('2d') : null;
    if (!context) return;

    // Le repère suit les px CSS ; le facteur réellement appliqué au canvas fait la conversion.
    const dpr = canvas.width / width;
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, width, height);

    const colors = (this.colors ??= this.readColors());
    const bars = resample(peaks, Math.floor(width / BAR_PITCH));
    if (bars.length === 0) return;
    const step = width / bars.length;
    const barWidth = Math.max(1, step * BAR_FILL);
    const playedX = progress * width;
    const hoverX = hover === null ? -1 : hover * width;

    for (let i = 0; i < bars.length; i++) {
      const x = i * step + (step - barWidth) / 2;
      const barHeight = Math.max(MIN_BAR_HEIGHT, bars[i] * height);
      const center = x + barWidth / 2;
      context.fillStyle = center <= playedX ? colors.played : center <= hoverX ? colors.hover : colors.rest;
      context.beginPath();
      context.roundRect(x, (height - barHeight) / 2, barWidth, barHeight, barWidth / 2);
      context.fill();
    }
  }

  private readColors(): WaveColors {
    const style = getComputedStyle(this.host.nativeElement);
    const read = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
    return {
      played: read('--wave-played', '#ff4fa3'),
      hover: read('--wave-hover', '#ffffffa6'),
      rest: read('--wave-rest', '#ffffff61'),
    };
  }
}

function clamp(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}

/**
 * Ramène les pics au nombre de barres qui tiennent dans la largeur, en gardant le max de chaque groupe
 * (un coup de caisse claire ne disparaît pas). Jamais plus de barres que de pics calculés.
 */
function resample(peaks: number[], count: number): number[] {
  if (count <= 0 || peaks.length === 0) return [];
  if (count >= peaks.length) return peaks;
  return Array.from({ length: count }, (_, i) => {
    const start = Math.floor((i * peaks.length) / count);
    const end = Math.max(start + 1, Math.floor(((i + 1) * peaks.length) / count));
    return Math.max(...peaks.slice(start, end));
  });
}
