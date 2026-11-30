import { Component, computed, ElementRef, forwardRef, input, viewChild } from '@angular/core';
import { NG_VALUE_ACCESSOR } from '@angular/forms';
import { clamp } from '../../../shared/utils/range';
import { RangeControl } from '../range-control';

export type Orientation = 'horizontal' | 'vertical';

/**
 * Curseur horizontal ou vertical (bandes d'égaliseur) : clic sur la piste puis glisser, clavier,
 * double-clic = valeur par défaut. Même API que <app-knob> (classe de base RangeControl).
 *
 *   <app-slider label="60 Hz" unit="dB" orientation="vertical" [min]="-12" [max]="12" [(value)]="band" />
 */
@Component({
  selector: 'app-slider',
  templateUrl: './slider.html',
  styleUrl: './slider.css',
  host: {
    '[class.vertical]': "orientation() === 'vertical'",
    '[class.disabled]': 'isDisabled()',
  },
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => SliderComponent), multi: true }],
})
export class SliderComponent extends RangeControl {
  readonly orientation = input<Orientation>('horizontal');

  private readonly track = viewChild.required<ElementRef<HTMLElement>>('track');

  // Remplissage de l'origine (début ou centre) jusqu'à la valeur, en % de la piste.
  protected readonly fillStart = computed(() => Math.min(this.origin(), this.ratio()) * 100);
  protected readonly fillEnd = computed(() => Math.max(this.origin(), this.ratio()) * 100);
  protected readonly thumb = computed(() => this.ratio() * 100);

  private pointerId: number | null = null;

  focus(): void {
    this.track().nativeElement.focus();
  }

  /** Clic ou doigt posé sur la piste : la valeur saute à cet endroit, puis suit le glisser. */
  onPointerDown(event: PointerEvent): void {
    if (this.isDisabled() || event.button !== 0) return;
    event.preventDefault();
    this.focus();
    this.track().nativeElement.setPointerCapture?.(event.pointerId);
    this.pointerId = event.pointerId;
    this.commitRatio(this.ratioAt(event));
  }

  onPointerMove(event: PointerEvent): void {
    if (event.pointerId !== this.pointerId) return;
    this.commitRatio(this.ratioAt(event));
  }

  onPointerUp(event: PointerEvent): void {
    if (event.pointerId !== this.pointerId) return;
    this.pointerId = null;
    this.track().nativeElement.releasePointerCapture?.(event.pointerId);
    this.onTouched();
  }

  /** Position du pointeur → 0..1 ; en vertical, le bas de la piste vaut 0 (comme une table de mixage). */
  private ratioAt(event: PointerEvent): number {
    const rect = this.track().nativeElement.getBoundingClientRect();
    if (this.orientation() === 'vertical') {
      return rect.height > 0 ? clamp((rect.bottom - event.clientY) / rect.height, 0, 1) : 0;
    }
    return rect.width > 0 ? clamp((event.clientX - rect.left) / rect.width, 0, 1) : 0;
  }
}
