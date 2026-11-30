import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { beforeEach, describe, expect, it } from 'vitest';
import { DRAG_DISTANCE, KnobComponent } from './knob';

/** Événement de pointeur : jsdom n'a pas toujours PointerEvent, un MouseEvent + pointerId suffit. */
function pointer(type: string, init: MouseEventInit = {}, pointerId = 1): MouseEvent {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...init });
  Object.defineProperty(event, 'pointerId', { value: pointerId });
  return event;
}

function key(target: HTMLElement, name: string): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
}

describe('KnobComponent', () => {
  let fixture: ComponentFixture<KnobComponent>;
  let knob: KnobComponent;
  let dial: HTMLElement;

  function create(inputs: Record<string, unknown> = {}): void {
    fixture = TestBed.createComponent(KnobComponent);
    knob = fixture.componentInstance;
    fixture.componentRef.setInput('label', 'Gain');
    for (const [name, value] of Object.entries(inputs)) fixture.componentRef.setInput(name, value);
    fixture.detectChanges();
    dial = fixture.nativeElement.querySelector('[role="slider"]');
  }

  const attr = (name: string) => dial.getAttribute(name);
  const render = () => fixture.detectChanges();

  describe('accessibilité', () => {
    beforeEach(() => create({ min: -12, max: 12, step: 0.5, unit: 'dB', value: -6 }));

    it('role="slider" avec min, max, valeur et texte lu (unité comprise)', () => {
      expect(attr('aria-valuemin')).toBe('-12');
      expect(attr('aria-valuemax')).toBe('12');
      expect(attr('aria-valuenow')).toBe('-6');
      expect(attr('aria-valuetext')).toBe('-6,0 dB');
      expect(attr('tabindex')).toBe('0');
      expect(attr('aria-disabled')).toBeNull();
    });

    it('libellé associé par aria-labelledby ; SVG et valeur visible masqués aux lecteurs d’écran', () => {
      const label = fixture.nativeElement.querySelector(`#${attr('aria-labelledby')}`);
      expect(label.textContent).toBe('Gain');
      expect(dial.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
      expect(fixture.nativeElement.querySelector('.value').getAttribute('aria-hidden')).toBe('true');
    });

    it('labelHidden : libellé masqué visuellement mais toujours présent', () => {
      fixture.componentRef.setInput('labelHidden', true);
      render();
      const label = fixture.nativeElement.querySelector(`#${attr('aria-labelledby')}`);
      expect(label.classList).toContain('visually-hidden');
    });

    it('format personnalisé : utilisé pour le texte visible et aria-valuetext', () => {
      fixture.componentRef.setInput('format', (v: number) => (v < 0 ? `L ${-v}` : `R ${v}`));
      render();
      expect(attr('aria-valuetext')).toBe('L 6');
      expect(fixture.nativeElement.querySelector('.value').textContent).toBe('L 6');
    });
  });

  describe('clavier', () => {
    beforeEach(() => create({ min: 0, max: 100, value: 50 }));

    it('flèches ±1 pas, PageUp/PageDown ±10, Home/End aux bornes ; défilement de la page empêché', () => {
      const up = key(dial, 'ArrowUp');
      expect(knob.value()).toBe(51);
      expect(up.defaultPrevented).toBe(true);
      key(dial, 'ArrowLeft');
      key(dial, 'ArrowDown');
      expect(knob.value()).toBe(49);
      key(dial, 'PageUp');
      expect(knob.value()).toBe(59);
      key(dial, 'PageDown');
      expect(knob.value()).toBe(49);
      key(dial, 'End');
      expect(knob.value()).toBe(100);
      key(dial, 'Home');
      expect(knob.value()).toBe(0);
      render();
      expect(attr('aria-valuenow')).toBe('0');
    });

    it('autre touche : ignorée (Tab garde son comportement)', () => {
      const tab = key(dial, 'Tab');
      expect(tab.defaultPrevented).toBe(false);
      expect(knob.value()).toBe(50);
    });
  });

  describe('glisser vertical', () => {
    beforeEach(() => create({ min: 0, max: 100, value: 0 }));

    it('vers le haut = plus ; la moitié de DRAG_DISTANCE = la moitié de la course', () => {
      dial.dispatchEvent(pointer('pointerdown', { clientY: 300 }));
      dial.dispatchEvent(pointer('pointermove', { clientY: 300 - DRAG_DISTANCE / 2 }));
      expect(knob.value()).toBe(50);
      dial.dispatchEvent(pointer('pointermove', { clientY: 300 }));
      expect(knob.value()).toBe(0);
    });

    it('Maj : réglage fin, 10 fois plus précis, sans saut de la valeur', () => {
      dial.dispatchEvent(pointer('pointerdown', { clientY: 300 }));
      dial.dispatchEvent(pointer('pointermove', { clientY: 200 }));
      dial.dispatchEvent(pointer('pointermove', { clientY: 100, shiftKey: true }));
      expect(knob.value()).toBe(55);
    });

    it('relâché : les mouvements suivants ne règlent plus rien ; autre pointeur ignoré', () => {
      dial.dispatchEvent(pointer('pointerdown', { clientY: 300 }));
      dial.dispatchEvent(pointer('pointermove', { clientY: 260 }, 2));
      expect(knob.value()).toBe(0);
      dial.dispatchEvent(pointer('pointerup', { clientY: 300 }));
      dial.dispatchEvent(pointer('pointermove', { clientY: 100 }));
      expect(knob.value()).toBe(0);
    });

    it('bouton droit : pas de glisser', () => {
      dial.dispatchEvent(pointer('pointerdown', { clientY: 300, button: 2 }));
      dial.dispatchEvent(pointer('pointermove', { clientY: 100 }));
      expect(knob.value()).toBe(0);
    });

    it('échelle log : mi-course = moyenne géométrique (20 Hz – 20 kHz → 632 Hz)', () => {
      create({ min: 20, max: 20_000, scale: 'log', unit: 'Hz', value: 20 });
      dial.dispatchEvent(pointer('pointerdown', { clientY: 300 }));
      dial.dispatchEvent(pointer('pointermove', { clientY: 300 - DRAG_DISTANCE / 2 }));
      render();
      expect(attr('aria-valuenow')).toBe('632');
      expect(attr('aria-valuetext')).toBe('632 Hz');
    });
  });

  describe('molette et double-clic', () => {
    it('molette : un cran par événement, page non défilée', () => {
      create({ min: 0, max: 10, value: 5 });
      const up = new WheelEvent('wheel', { deltaY: -120, bubbles: true, cancelable: true });
      dial.dispatchEvent(up);
      expect(knob.value()).toBe(6);
      expect(up.defaultPrevented).toBe(true);
      dial.dispatchEvent(new WheelEvent('wheel', { deltaY: 3, bubbles: true, cancelable: true }));
      expect(knob.value()).toBe(5);
    });

    it('double-clic : retour à defaultValue, ou à min sans defaultValue', () => {
      create({ min: -100, max: 100, value: 40, defaultValue: 0 });
      dial.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      expect(knob.value()).toBe(0);

      create({ min: 20, max: 100, value: 40 });
      dial.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      expect(knob.value()).toBe(20);
    });
  });

  it('arc de progression : depuis le centre pour une plage bipolaire, rien à l’origine', () => {
    create({ min: -100, max: 100, value: 0 });
    expect(dial.querySelector('.fill')).toBeNull();
    fixture.componentRef.setInput('value', 50);
    render();
    expect(dial.querySelector('.fill')?.getAttribute('d')).toMatch(/^M 50 8 A 42 42 0 0 1 /);
  });

  it('valeur hors bornes reçue du parent : affichée bornée', () => {
    create({ min: 0, max: 10, value: 42 });
    expect(attr('aria-valuenow')).toBe('10');
  });

  it('désactivé : hors tabulation, aria-disabled, aucune interaction', () => {
    create({ min: 0, max: 10, value: 5, disabled: true });
    expect(attr('tabindex')).toBe('-1');
    expect(attr('aria-disabled')).toBe('true');
    key(dial, 'ArrowUp');
    dial.dispatchEvent(new WheelEvent('wheel', { deltaY: -1, bubbles: true, cancelable: true }));
    dial.dispatchEvent(pointer('pointerdown', { clientY: 300 }));
    dial.dispatchEvent(pointer('pointermove', { clientY: 0 }));
    dial.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(knob.value()).toBe(5);
  });
});

@Component({
  imports: [KnobComponent, ReactiveFormsModule],
  template: `<app-knob label="Gain" [min]="-12" [max]="12" [formControl]="control" />`,
})
class FormHostComponent {
  readonly control = new FormControl(3, { nonNullable: true });
}

describe('KnobComponent dans un formulaire réactif (ControlValueAccessor)', () => {
  let fixture: ComponentFixture<FormHostComponent>;
  let dial: HTMLElement;

  beforeEach(() => {
    fixture = TestBed.createComponent(FormHostComponent);
    fixture.detectChanges();
    dial = fixture.nativeElement.querySelector('[role="slider"]');
  });

  it('valeur du FormControl affichée, réglage renvoyé au FormControl, touched au blur', () => {
    const control = fixture.componentInstance.control;
    expect(dial.getAttribute('aria-valuenow')).toBe('3');

    control.setValue(-4);
    fixture.detectChanges();
    expect(dial.getAttribute('aria-valuenow')).toBe('-4');

    key(dial, 'ArrowUp');
    expect(control.value).toBe(-3);
    expect(control.dirty).toBe(true);
    dial.dispatchEvent(new FocusEvent('blur'));
    expect(control.touched).toBe(true);
  });

  it('control.disable() : widget désactivé', () => {
    fixture.componentInstance.control.disable();
    fixture.detectChanges();
    expect(dial.getAttribute('aria-disabled')).toBe('true');
    key(dial, 'ArrowUp');
    expect(fixture.componentInstance.control.value).toBe(3);
  });
});
