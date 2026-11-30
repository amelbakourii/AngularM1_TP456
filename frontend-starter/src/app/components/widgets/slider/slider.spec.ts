import { ComponentFixture, TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SliderComponent } from './slider';

function pointer(type: string, init: MouseEventInit = {}): MouseEvent {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...init });
  Object.defineProperty(event, 'pointerId', { value: 1 });
  return event;
}

describe('SliderComponent', () => {
  let fixture: ComponentFixture<SliderComponent>;
  let slider: SliderComponent;
  let track: HTMLElement;

  function create(inputs: Record<string, unknown> = {}): void {
    fixture = TestBed.createComponent(SliderComponent);
    slider = fixture.componentInstance;
    fixture.componentRef.setInput('label', 'Volume');
    for (const [name, value] of Object.entries(inputs)) fixture.componentRef.setInput(name, value);
    fixture.detectChanges();
    track = fixture.nativeElement.querySelector('[role="slider"]');
  }

  const key = (name: string) =>
    track.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));

  afterEach(() => vi.restoreAllMocks());

  it('horizontal par défaut : aria-orientation, valeurs ARIA, libellé associé', () => {
    create({ min: 0, max: 1, step: 0.01, value: 0.7, format: (v: number) => `${Math.round(v * 100)} %` });
    expect(track.getAttribute('aria-orientation')).toBe('horizontal');
    expect(track.getAttribute('aria-valuenow')).toBe('0.7');
    expect(track.getAttribute('aria-valuetext')).toBe('70 %');
    const label = fixture.nativeElement.querySelector(`#${track.getAttribute('aria-labelledby')}`);
    expect(label.textContent).toBe('Volume');
  });

  it('clic sur la piste : la valeur saute à cet endroit, puis suit le glisser jusqu’au relâchement', () => {
    create({ min: 0, max: 100, value: 0 });
    vi.spyOn(track, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 0, 200, 24));

    track.dispatchEvent(pointer('pointerdown', { clientX: 150 }));
    expect(slider.value()).toBe(25);
    track.dispatchEvent(pointer('pointermove', { clientX: 500 }));
    expect(slider.value()).toBe(100);
    track.dispatchEvent(pointer('pointerup', { clientX: 500 }));
    track.dispatchEvent(pointer('pointermove', { clientX: 100 }));
    expect(slider.value()).toBe(100);
  });

  it('vertical (égaliseur) : le bas de la piste vaut min, le haut max', () => {
    create({ min: -12, max: 12, orientation: 'vertical', unit: 'dB' });
    expect(fixture.nativeElement.classList).toContain('vertical');
    expect(track.getAttribute('aria-orientation')).toBe('vertical');
    vi.spyOn(track, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 100, 24, 160));

    track.dispatchEvent(pointer('pointerdown', { clientY: 260 }));
    expect(slider.value()).toBe(-12);
    track.dispatchEvent(pointer('pointermove', { clientY: 140 }));
    expect(slider.value()).toBe(6);
  });

  it('remplissage depuis le centre pour une plage bipolaire', () => {
    create({ min: -12, max: 12, value: -6 });
    expect(track.style.getPropertyValue('--start')).toBe('25%');
    expect(track.style.getPropertyValue('--end')).toBe('50%');
    expect(track.style.getPropertyValue('--pos')).toBe('25%');
  });

  it('clavier et double-clic : même comportement que le knob', () => {
    create({ min: 0, max: 1, step: 0.01, value: 0.5, defaultValue: 1 });
    key('ArrowRight');
    expect(slider.value()).toBe(0.51);
    key('PageDown');
    expect(slider.value()).toBe(0.41);
    track.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(slider.value()).toBe(1);
  });

  it('valueChange émis à chaque réglage (liaison [(value)])', () => {
    create({ min: 0, max: 10, value: 5 });
    const emitted: number[] = [];
    slider.value.subscribe((value) => emitted.push(value));
    key('ArrowUp');
    key('End');
    // Déjà au maximum : pas d'émission inutile.
    key('End');
    expect(emitted).toEqual([6, 10]);
  });

  it('désactivé : aucune interaction', () => {
    create({ min: 0, max: 100, value: 50, disabled: true });
    vi.spyOn(track, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 24));
    expect(track.getAttribute('aria-disabled')).toBe('true');
    expect(track.getAttribute('tabindex')).toBe('-1');
    key('Home');
    track.dispatchEvent(pointer('pointerdown', { clientX: 90 }));
    expect(slider.value()).toBe(50);
  });
});
