import { booleanAttribute, computed, Directive, input, model, signal } from '@angular/core';
import { ControlValueAccessor } from '@angular/forms';
import {
  decimalsOf,
  formatValue,
  keyToSteps,
  normalize,
  nudge,
  originRatio,
  RangeOptions,
  ratioToValue,
  Scale,
  valueToRatio,
} from '../../shared/utils/range';

/** Compteur partagé : un id unique par widget, pour relier le libellé au contrôle (aria-labelledby). */
let nextId = 0;

/**
 * Base commune de <app-knob> et <app-slider> : même API, même accessibilité, même clavier.
 * Chaque composant n'ajoute que son rendu et son geste (rotation ou glisser le long d'une piste).
 *
 * Deux façons de lier la valeur :
 * - liaison bidirectionnelle : <app-knob [(value)]="gain" /> (model()) ;
 * - formulaire réactif : <app-knob formControlName="gain" /> (ControlValueAccessor).
 *
 * @Directive() sans sélecteur : obligatoire pour qu'Angular prenne en compte les input() d'une classe héritée.
 */
@Directive()
export abstract class RangeControl implements ControlValueAccessor {
  /** Valeur courante, liable avec [(value)]. Bornée et arrondie au pas à l'affichage. */
  readonly value = model(0);
  readonly min = input(0);
  readonly max = input(100);
  readonly step = input(1);
  /** Valeur rétablie par un double-clic (min si absente). */
  readonly defaultValue = input<number | undefined>(undefined);
  /** 'log' pour les fréquences ; repli sur 'linear' si min ≤ 0. */
  readonly scale = input<Scale>('linear');
  /** Libellé, toujours exposé aux lecteurs d'écran (aria-labelledby), même masqué visuellement. */
  readonly label = input.required<string>();
  readonly labelHidden = input(false, { transform: booleanAttribute });
  readonly valueHidden = input(false, { transform: booleanAttribute });
  /** Unité de l'affichage par défaut (« dB », « Hz ») ; ignorée si `format` est fourni. */
  readonly unit = input('');
  /** Formatage personnalisé du texte affiché et lu (ex. v => v < 0 ? `L ${-v}` : `R ${v}`). */
  readonly format = input<((value: number) => string) | null>(null);
  readonly disabled = input(false, { transform: booleanAttribute });

  protected readonly id = `app-range-${++nextId}`;
  protected readonly labelId = `${this.id}-label`;

  // Désactivation demandée par un formulaire (FormControl.disable()), cumulée avec l'input disabled.
  private readonly formDisabled = signal(false);
  readonly isDisabled = computed(() => this.disabled() || this.formDisabled());

  protected readonly options = computed<RangeOptions>(() => ({
    min: this.min(),
    max: this.max(),
    step: this.step(),
    scale: this.scale(),
  }));
  /** Valeur réellement affichée : une valeur hors bornes reçue du parent est ramenée dans la plage. */
  readonly current = computed(() => normalize(this.value(), this.options()));
  /** Position 0..1 sur la course (tient compte de l'échelle log). */
  protected readonly ratio = computed(() => valueToRatio(this.current(), this.options()));
  /** Départ du remplissage : centre pour une plage bipolaire (balance), début sinon. */
  protected readonly origin = computed(() => originRatio(this.options()));
  /** Texte visible et aria-valuetext : un lecteur d'écran lit « -6 dB » et non « -6 ». */
  readonly valueText = computed(() => {
    const format = this.format();
    return format ? format(this.current()) : formatValue(this.current(), this.unit(), decimalsOf(this.step()));
  });

  private onChange: (value: number) => void = () => undefined;
  protected onTouched: () => void = () => undefined;

  /** Clavier WAI-ARIA : flèches ±1 pas, PageUp/PageDown ±10, Home/End min/max. */
  onKeydown(event: KeyboardEvent): void {
    const steps = keyToSteps(event.key);
    if (steps === null || this.isDisabled()) return;
    // Sans preventDefault, les flèches et PageUp feraient aussi défiler la page.
    event.preventDefault();
    this.nudgeBy(steps);
  }

  /** Avance de `steps` crans (clavier, molette) ; en log, un cran vaut 1 % de la course. */
  protected nudgeBy(steps: number): void {
    this.commit(nudge(this.current(), steps, this.options()));
  }

  /** Double-clic : retour à la valeur par défaut. */
  reset(): void {
    this.commit(this.defaultValue() ?? this.min());
  }

  /** Toute modification par l'utilisateur passe ici : normalisation, model(), puis formulaire. */
  protected commit(raw: number): void {
    if (this.isDisabled()) return;
    const value = normalize(raw, this.options());
    if (value === this.current()) return;
    this.value.set(value);
    this.onChange(value);
  }

  /** Position 0..1 issue d'un geste → valeur (conversion log comprise). */
  protected commitRatio(ratio: number): void {
    this.commit(ratioToValue(ratio, this.options()));
  }

  // --- ControlValueAccessor : le formulaire écrit la valeur et la désactivation, et écoute les changements.

  writeValue(value: number | null): void {
    if (typeof value === 'number') this.value.set(value);
  }

  registerOnChange(fn: (value: number) => void): void {
    this.onChange = fn;
  }

  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }

  setDisabledState(disabled: boolean): void {
    this.formDisabled.set(disabled);
  }
}
