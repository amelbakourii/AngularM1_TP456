import { describe, expect, it } from 'vitest';
import {
  CLIP_HOLD_MS,
  dbToRatio,
  MIN_DB,
  PEAK_HOLD_MS,
  rms,
  samplePeak,
  SILENT_METER,
  smoothLevel,
  stepMeter,
  toChannelLevel,
  toDb,
} from './vu-meter';

/** Signal constant (valeur exacte en Float32) : RMS et pic valent |value|. */
const constant = (value: number, length = 64) => new Float32Array(length).fill(value);

describe('vu-meter (fonctions pures)', () => {
  describe('rms et samplePeak', () => {
    it('signal constant : RMS = pic = amplitude', () => {
      expect(rms(constant(-0.5))).toBe(0.5);
      expect(samplePeak(constant(-0.5))).toBe(0.5);
    });

    it('carré ±1 : RMS 1 ; un seul pic isolé pèse peu dans le RMS', () => {
      expect(rms(Float32Array.from([1, -1, 1, -1]))).toBe(1);
      const spike = Float32Array.from([1, 0, 0, 0]);
      expect(rms(spike)).toBe(0.5);
      expect(samplePeak(spike)).toBe(1);
    });

    it('tableau vide : 0', () => {
      expect(rms(new Float32Array(0))).toBe(0);
    });
  });

  describe('toDb (RMS → dBFS)', () => {
    it('20·log10 : 1 → 0 dB, 0.5 → -6 dB, 0.1 → -20 dB', () => {
      expect(toDb(1)).toBe(0);
      expect(toDb(0.5)).toBeCloseTo(-6.02, 2);
      expect(toDb(0.1)).toBeCloseTo(-20);
    });

    it('borné entre -60 et 0 dB ; silence ou valeur invalide → -60 dB', () => {
      expect(toDb(0.0001)).toBe(MIN_DB);
      expect(toDb(0)).toBe(MIN_DB);
      expect(toDb(Number.NaN)).toBe(MIN_DB);
      expect(toDb(2)).toBe(0);
    });
  });

  describe('smoothLevel (attack / release)', () => {
    it('monte vite : à 16 ms (une image) plus de la moitié de l’écart est parcourue', () => {
      const level = smoothLevel(-60, 0, 16);
      expect(level).toBeGreaterThan(-30);
      expect(level).toBeLessThan(0);
    });

    it('descend lentement : à 16 ms, moins de 10 % de l’écart', () => {
      const level = smoothLevel(0, -60, 16);
      expect(level).toBeLessThan(0);
      expect(level).toBeGreaterThan(-6);
    });

    it('converge vers la cible ; dt nul → aucun changement', () => {
      expect(smoothLevel(-60, -12, 5000)).toBeCloseTo(-12);
      expect(smoothLevel(-20, -12, 0)).toBe(-20);
    });
  });

  describe('stepMeter (crête et saturation)', () => {
    it('la crête suit le niveau qui monte, puis reste figée environ 1 s', () => {
      let state = stepMeter(SILENT_METER, constant(1), 1000, 0);
      expect(state.peak).toBeCloseTo(0);

      // Silence : le niveau descend, la crête reste en place pendant PEAK_HOLD_MS.
      state = stepMeter(state, constant(0), 100, PEAK_HOLD_MS - 1);
      expect(state.level).toBeLessThan(state.peak);
      expect(state.peak).toBeCloseTo(0);

      // Délai écoulé : la crête redescend (20 dB/s → -2 dB en 100 ms), sans passer sous le niveau.
      const falling = stepMeter(state, constant(0), 100, PEAK_HOLD_MS + 100);
      expect(falling.peak).toBeCloseTo(-2);
      expect(falling.peak).toBeGreaterThanOrEqual(falling.level);
    });

    it('voyant de saturation : allumé à partir de -0,5 dBFS (pic), maintenu 1,5 s', () => {
      // 0.96 ≈ -0,35 dBFS : saturation. 0.9 ≈ -0,9 dBFS : non.
      const clipped = stepMeter(SILENT_METER, constant(0.96), 16, 1000);
      expect(toChannelLevel(clipped, 1000).clip).toBe(true);
      expect(toChannelLevel(clipped, 1000 + CLIP_HOLD_MS - 1).clip).toBe(true);
      expect(toChannelLevel(clipped, 1000 + CLIP_HOLD_MS).clip).toBe(false);

      expect(toChannelLevel(stepMeter(SILENT_METER, constant(0.9), 16, 1000), 1000).clip).toBe(false);
    });
  });

  it('dbToRatio : échelle linéaire en dB, bornée', () => {
    expect(dbToRatio(-60)).toBe(0);
    expect(dbToRatio(-30)).toBe(0.5);
    expect(dbToRatio(-12)).toBe(0.8);
    expect(dbToRatio(0)).toBe(1);
    expect(dbToRatio(-90)).toBe(0);
    expect(dbToRatio(6)).toBe(1);
  });
});
