import { booleanAttribute, Component, computed, forwardRef, input, model, signal } from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';

let nextId = 0;

/**
 * Interrupteur marche/arrêt : <button role="switch">. Le bouton natif gère déjà Espace, Entrée,
 * le focus et disabled ; le <label for> donne son nom accessible et rend le libellé cliquable.
 *
 *   <app-switch label="Égaliseur" [(checked)]="eqOn" />
 */
@Component({
  selector: 'app-switch',
  templateUrl: './switch.html',
  styleUrl: './switch.css',
  host: { '[class.disabled]': 'isDisabled()' },
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => SwitchComponent), multi: true }],
})
export class SwitchComponent implements ControlValueAccessor {
  /** État, liable avec [(checked)] (nom habituel pour un booléen, comme <input type="checkbox">). */
  readonly checked = model(false);
  readonly label = input.required<string>();
  readonly labelHidden = input(false, { transform: booleanAttribute });
  readonly disabled = input(false, { transform: booleanAttribute });

  protected readonly id = `app-switch-${++nextId}`;
  private readonly formDisabled = signal(false);
  readonly isDisabled = computed(() => this.disabled() || this.formDisabled());

  private onChange: (checked: boolean) => void = () => undefined;
  protected onTouched: () => void = () => undefined;

  toggle(): void {
    if (this.isDisabled()) return;
    const checked = !this.checked();
    this.checked.set(checked);
    this.onChange(checked);
    this.onTouched();
  }

  writeValue(checked: boolean | null): void {
    this.checked.set(!!checked);
  }

  registerOnChange(fn: (checked: boolean) => void): void {
    this.onChange = fn;
  }

  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }

  setDisabledState(disabled: boolean): void {
    this.formDisabled.set(disabled);
  }
}
