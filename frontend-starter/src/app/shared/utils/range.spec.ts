import { describe, expect, it } from 'vitest';
import {
  arcPath,
  clamp,
  decimalsOf,
  formatValue,
  keyToSteps,
  normalize,
  nudge,
  originRatio,
  polar,
  ratioToAngle,
  ratioToValue,
  RangeOptions,
  snap,
  valueToRatio,
} from './range';

const percent: RangeOptions = { min: 0, max: 1, step: 0.01 };
const balance: RangeOptions = { min: -100, max: 100, step: 1 };
const frequency: RangeOptions = { min: 20, max: 20_000, step: 1, scale: 'log' };

describe('clamp / snap / normalize', () => {
  it('clamp : bornes, NaN et infinis', () => {
    expect(clamp(5, 0, 10)).toBe(5);
    expect(clamp(-1, 0, 10)).toBe(0);
    expect(clamp(11, 0, 10)).toBe(10);
    expect(clamp(Number.NaN, 0, 10)).toBe(0);
    expect(clamp(Infinity, 0, 10)).toBe(10);
  });

  it('decimalsOf : précision du pas', () => {
    expect(decimalsOf(1)).toBe(0);
    expect(decimalsOf(0.01)).toBe(2);
    expect(decimalsOf(0.25)).toBe(2);
    expect(decimalsOf(440)).toBe(0);
  });

  it('snap : pas compté depuis min, sans erreur de flottant ni -0', () => {
    expect(snap(4.2, 1, 2)).toBe(5);
    expect(snap(0.1 + 0.2, 0, 0.1)).toBe(0.3);
    expect(snap(0.304, 0, 0.01)).toBe(0.3);
    expect(Object.is(snap(-0.4, 0, 1), 0)).toBe(true);
    expect(snap(7, 0, 0)).toBe(7);
  });

  it('normalize : bornée et arrondie ; max atteignable même hors pas', () => {
    expect(normalize(0.456, percent)).toBe(0.46);
    expect(normalize(2, percent)).toBe(1);
    expect(normalize(9.9, { min: 0, max: 9.9, step: 2 })).toBe(9.9);
  });
});

describe('conversions valeur ↔ position', () => {
  it('linéaire : aller-retour', () => {
    expect(valueToRatio(0, balance)).toBe(0.5);
    expect(valueToRatio(-100, balance)).toBe(0);
    expect(ratioToValue(0.75, balance)).toBe(50);
  });

  it('logarithmique : chaque décade occupe la même part de la course', () => {
    // 20 → 20 000 Hz = 3 décades : 200 Hz au tiers, 2 kHz aux deux tiers.
    expect(valueToRatio(200, frequency)).toBeCloseTo(1 / 3);
    expect(valueToRatio(2000, frequency)).toBeCloseTo(2 / 3);
    expect(ratioToValue(0.5, frequency)).toBeCloseTo(632.46, 1);
    expect(ratioToValue(valueToRatio(440, frequency), frequency)).toBeCloseTo(440);
  });

  it('log impossible (min ≤ 0) : repli sur le linéaire', () => {
    expect(valueToRatio(50, { min: 0, max: 100, step: 1, scale: 'log' })).toBe(0.5);
  });

  it('plage vide (max = min) : position 0, sans division par zéro', () => {
    expect(valueToRatio(5, { min: 5, max: 5, step: 1 })).toBe(0);
  });
});

describe('nudge / keyToSteps', () => {
  it('touches WAI-ARIA', () => {
    expect(['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft'].map(keyToSteps)).toEqual([1, 1, -1, -1]);
    expect(['PageUp', 'PageDown', 'Home', 'End'].map(keyToSteps)).toEqual([10, -10, -Infinity, Infinity]);
    expect(keyToSteps('a')).toBeNull();
  });

  it('linéaire : ±1 pas, ±10 pas, bornes', () => {
    expect(nudge(0, 1, balance)).toBe(1);
    expect(nudge(0, -10, balance)).toBe(-10);
    expect(nudge(95, 10, balance)).toBe(100);
    expect(nudge(0, -Infinity, balance)).toBe(-100);
    expect(nudge(0, Infinity, balance)).toBe(100);
    expect(nudge(0.5, 1, percent)).toBe(0.51);
  });

  it('log : 1 % de la course par cran, en haut comme en bas de la plage', () => {
    // À 10 kHz, +1 Hz serait invisible : un cran fait ~+700 Hz ; à 100 Hz, ~+7 Hz.
    expect(nudge(10_000, 1, frequency)).toBeGreaterThan(10_600);
    expect(nudge(100, 1, frequency) - 100).toBeLessThan(10);
    expect(nudge(20_000, -Infinity, frequency)).toBe(20);
  });

  it('log avec un gros pas : une touche avance toujours d’au moins un pas', () => {
    expect(nudge(20, 1, { min: 20, max: 30, step: 5, scale: 'log' })).toBe(25);
  });
});

describe('angle et arc SVG', () => {
  it('ratioToAngle : course de -135° à +135°', () => {
    expect(ratioToAngle(0)).toBe(-135);
    expect(ratioToAngle(0.5)).toBe(0);
    expect(ratioToAngle(1)).toBe(135);
    expect(ratioToAngle(2)).toBe(135);
  });

  it('polar : 0° à midi, 90° à 3 h', () => {
    expect(polar(50, 50, 40, 0)).toEqual({ x: 50, y: 10 });
    const right = polar(50, 50, 40, 90);
    expect(right.x).toBeCloseTo(90);
    expect(right.y).toBeCloseTo(50);
  });

  it('arcPath : grand arc au-delà de 180°, arc vide si nul, ordre indifférent', () => {
    expect(arcPath(50, 50, 40, -90, 0)).toBe('M 10 50 A 40 40 0 0 1 50 10');
    expect(arcPath(50, 50, 40, -135, 135)).toContain(' 0 1 1 ');
    expect(arcPath(50, 50, 40, 0, -90)).toBe(arcPath(50, 50, 40, -90, 0));
    expect(arcPath(50, 50, 40, 30, 30)).toBe('');
  });

  it('originRatio : centre pour une plage bipolaire, début sinon', () => {
    expect(originRatio(balance)).toBe(0.5);
    expect(originRatio(percent)).toBe(0);
    expect(originRatio(frequency)).toBe(0);
  });
});

describe('formatValue', () => {
  it('unité, virgule française, décimales du pas, pas de « -0 »', () => {
    expect(formatValue(-6, 'dB')).toBe('-6 dB');
    expect(formatValue(440, 'Hz')).toBe('440 Hz');
    expect(formatValue(0.5, 's', 2)).toBe('0,50 s');
    expect(formatValue(-0.001, '', 1)).toBe('0,0');
    expect(formatValue(3)).toBe('3');
  });
});
