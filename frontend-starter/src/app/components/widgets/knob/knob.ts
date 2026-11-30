import { Component, computed, ElementRef, forwardRef, viewChild } from '@angular/core';
import { NG_VALUE_ACCESSOR } from '@angular/forms';
import { arcPath, clamp, KNOB_START_ANGLE, KNOB_SWEEP, ratioToAngle } from '../../../shared/utils/range';
import { RangeControl } from '../range-control';

/** Distance verticale (px) pour parcourir toute la course : assez pour être précis, pas trop au doigt. */
export const DRAG_DISTANCE = 200;
/** Maj enfoncée pendant le glisser : réglage fin, 10 fois plus précis. */
export const FINE_FACTOR = 0.1;

/** Géométrie du SVG (viewBox 0 0 100 100). */
const CENTER = 50;
const RADIUS = 42;

/**
 * Bouton rotatif : glisser vertical (haut = plus), molette, clavier, double-clic = valeur par défaut.
 * Rendu SVG : piste grise sur 270°, arc de progression depuis l'origine, repère vers la valeur.
 *
 *   <app-knob label="Fréquence" unit="Hz" scale="log" [min]="20" [max]="20000" [(value)]="freq" />
 */
@Component({
  selector: 'app-knob',
  templateUrl: './knob.html',
  styleUrl: './knob.css',
  host: { '[class.disabled]': 'isDisabled()' },
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => KnobComponent), multi: true }],
})
export class KnobComponent extends RangeControl {
  private readonly dial = viewChild.required<ElementRef<HTMLElement>>('dial');

  protected readonly center = CENTER;
  protected readonly radius = RADIUS;
  protected readonly trackPath = arcPath(CENTER, CENTER, RADIUS, KNOB_START_ANGLE, KNOB_START_ANGLE + KNOB_SWEEP);
  protected readonly valuePath = computed(() =>
    arcPath(CENTER, CENTER, RADIUS, ratioToAngle(this.origin()), ratioToAngle(this.ratio())),
  );
  protected readonly angle = computed(() => ratioToAngle(this.ratio()));

  // Glisser en cours : pointeur suivi, dernière ordonnée et position accumulée (non arrondie au pas).
  private drag: { pointerId: number; lastY: number; ratio: number } | null = null;

  /** Libellé cliqué : focus sur le bouton (un <label for> ne fonctionne pas sur un div role="slider"). */
  focus(): void {
    this.dial().nativeElement.focus();
  }

  onPointerDown(event: PointerEvent): void {
    if (this.isDisabled() || event.button !== 0) return;
    // Pas de sélection de texte ni de geste natif ; preventDefault empêche aussi le focus : on le donne.
    event.preventDefault();
    this.focus();
    // Capture : le glisser continue même si le doigt ou la souris sort du bouton.
    this.dial().nativeElement.setPointerCapture?.(event.pointerId);
    this.drag = { pointerId: event.pointerId, lastY: event.clientY, ratio: this.ratio() };
  }

  /**
   * Mouvement relatif : chaque déplacement s'ajoute à la position accumulée.
   * Ainsi, appuyer sur Maj en cours de route ne fait pas sauter la valeur, et un pas grossier
   * (ex. 1 dB) avance quand même après plusieurs petits mouvements.
   */
  onPointerMove(event: PointerEvent): void {
    const drag = this.drag;
    if (!drag || event.pointerId !== drag.pointerId) return;
    const distance = DRAG_DISTANCE / (event.shiftKey ? FINE_FACTOR : 1);
    // Vers le haut = clientY qui diminue = valeur qui augmente.
    drag.ratio = clamp(drag.ratio + (drag.lastY - event.clientY) / distance, 0, 1);
    drag.lastY = event.clientY;
    this.commitRatio(drag.ratio);
  }

  onPointerUp(event: PointerEvent): void {
    if (!this.drag || event.pointerId !== this.drag.pointerId) return;
    this.drag = null;
    this.dial().nativeElement.releasePointerCapture?.(event.pointerId);
    this.onTouched();
  }

  /** Molette : un cran par événement (pas de la valeur de deltaY, très variable d'une souris à l'autre). */
  onWheel(event: WheelEvent): void {
    if (this.isDisabled() || event.deltaY === 0) return;
    // La page ne défile pas pendant qu'on règle le bouton.
    event.preventDefault();
    this.nudgeBy(event.deltaY < 0 ? 1 : -1);
  }
}
