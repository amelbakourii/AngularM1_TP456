import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { describe, expect, it } from 'vitest';
import { SwitchComponent } from './switch';

describe('SwitchComponent', () => {
  let fixture: ComponentFixture<SwitchComponent>;
  let button: HTMLButtonElement;

  function create(inputs: Record<string, unknown> = {}): void {
    fixture = TestBed.createComponent(SwitchComponent);
    fixture.componentRef.setInput('label', 'Égaliseur');
    for (const [name, value] of Object.entries(inputs)) fixture.componentRef.setInput(name, value);
    fixture.detectChanges();
    button = fixture.nativeElement.querySelector('button');
  }

  it('<button role="switch"> relié à son libellé par <label for>', () => {
    create();
    expect(button.getAttribute('role')).toBe('switch');
    expect(button.type).toBe('button');
    expect(button.getAttribute('aria-checked')).toBe('false');
    const label: HTMLLabelElement = fixture.nativeElement.querySelector('label');
    expect(label.htmlFor).toBe(button.id);
    expect(label.textContent).toBe('Égaliseur');
  });

  it('clic : bascule l’état, aria-checked et la liaison [(checked)]', () => {
    create();
    const emitted: boolean[] = [];
    fixture.componentInstance.checked.subscribe((checked) => emitted.push(checked));

    button.click();
    fixture.detectChanges();
    expect(button.getAttribute('aria-checked')).toBe('true');
    button.click();
    fixture.detectChanges();
    expect(button.getAttribute('aria-checked')).toBe('false');
    expect(emitted).toEqual([true, false]);
  });

  it('clic sur le libellé : bascule aussi', () => {
    create({ checked: true });
    fixture.nativeElement.querySelector('label').click();
    fixture.detectChanges();
    expect(button.getAttribute('aria-checked')).toBe('false');
  });

  it('désactivé : bouton natif disabled (hors tabulation), clic sans effet', () => {
    create({ disabled: true });
    expect(button.disabled).toBe(true);
    fixture.componentInstance.toggle();
    expect(fixture.componentInstance.checked()).toBe(false);
  });
});

@Component({
  imports: [SwitchComponent, ReactiveFormsModule],
  template: `<app-switch label="Effet" [formControl]="control" />`,
})
class FormHostComponent {
  readonly control = new FormControl(true, { nonNullable: true });
}

describe('SwitchComponent dans un formulaire réactif', () => {
  it('valeur, bascule et désactivation synchronisées avec le FormControl', () => {
    const fixture = TestBed.createComponent(FormHostComponent);
    fixture.detectChanges();
    const button: HTMLButtonElement = fixture.nativeElement.querySelector('button');
    const control = fixture.componentInstance.control;

    expect(button.getAttribute('aria-checked')).toBe('true');
    button.click();
    expect(control.value).toBe(false);
    expect(control.touched).toBe(true);

    control.disable();
    fixture.detectChanges();
    expect(button.disabled).toBe(true);
  });
});
