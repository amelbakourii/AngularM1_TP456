import { ComponentFixture, TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SILENT_LEVELS, VuLevels } from '../../shared/utils/vu-meter';
import { VuMeterComponent } from './vu-meter';

describe('VuMeterComponent', () => {
  let fixture: ComponentFixture<VuMeterComponent>;
  let host: HTMLElement;
  let now: number;

  /** Affiche des niveaux donnés (dB) ; la crête vaut le niveau sauf précision. */
  function render(levels: VuLevels): void {
    fixture.componentRef.setInput('levels', levels);
    fixture.detectChanges();
  }

  const covers = () => Array.from(host.querySelectorAll<HTMLElement>('.cover')).map((el) => el.style.transform);
  const peaks = () => Array.from(host.querySelectorAll<HTMLElement>('.peak')).map((el) => el.style.transform);
  const clips = () => Array.from(host.querySelectorAll('.clip')).map((el) => el.classList.contains('on'));
  const announcement = () => host.querySelector('[aria-live]')?.textContent?.trim();

  beforeEach(() => {
    // Horloge contrôlée : l'annonce aria-live dépend du temps écoulé.
    now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    fixture = TestBed.createComponent(VuMeterComponent);
    host = fixture.nativeElement;
    render(SILENT_LEVELS);
  });

  afterEach(() => vi.restoreAllMocks());

  it('silence : barres entièrement éteintes, crête à gauche, voyants éteints', () => {
    expect(covers()).toEqual(['scaleX(1)', 'scaleX(1)']);
    expect(peaks()).toEqual(['translateX(0%)', 'translateX(0%)']);
    expect(clips()).toEqual([false, false]);
  });

  it('niveaux différents à gauche et à droite : -30 dB à mi-course, 0 dB au maximum', () => {
    render({
      left: { level: -30, peak: -12, clip: false },
      right: { level: 0, peak: 0, clip: true },
    });

    expect(covers()).toEqual(['scaleX(0.5)', 'scaleX(0)']);
    expect(peaks()).toEqual(['translateX(80%)', 'translateX(100%)']);
    expect(clips()).toEqual([false, true]);
  });

  it('libellés L / R et graduations -60 à 0 dB ; mètres décoratifs (aria-hidden)', () => {
    const meters = host.querySelector('.meters');
    expect(meters?.getAttribute('aria-hidden')).toBe('true');
    expect(Array.from(host.querySelectorAll('.label')).map((el) => el.textContent)).toEqual(['L', 'R']);
    expect(Array.from(host.querySelectorAll('.scale span')).map((el) => el.textContent)).toEqual([
      '-60',
      '-30',
      '-12',
      '-6',
      '-3',
      '0',
    ]);
  });

  it('annonce aria-live limitée : rien avant 5 s, puis au plus une fois toutes les 5 s', () => {
    const levels = (left: number, clip = false): VuLevels => ({
      left: { level: left, peak: left, clip },
      right: { level: -14.4, peak: -14.4, clip: false },
    });

    now = 1000;
    render(levels(-12.2));
    expect(announcement()).toBe('');

    now = 5000;
    render(levels(-12.2));
    expect(announcement()).toBe('Niveau gauche : -12 dB, niveau droit : -14 dB');

    // Moins de 5 s après : pas de nouvelle annonce, même si le niveau change.
    now = 9000;
    render(levels(-3, true));
    expect(announcement()).toBe('Niveau gauche : -12 dB, niveau droit : -14 dB');

    now = 10_000;
    render(levels(-3, true));
    expect(announcement()).toBe('Niveau gauche : -3 dB, saturation, niveau droit : -14 dB');
  });

  it('annonce « silence » sous -60 dB', () => {
    now = 6000;
    render({ left: { level: -60, peak: -60, clip: false }, right: { level: -60, peak: -60, clip: false } });
    expect(announcement()).toBe('Niveau gauche : silence, niveau droit : silence');
  });
});
