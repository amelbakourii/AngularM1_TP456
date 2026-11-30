import { describe, expect, it } from 'vitest';
import { computeBars, logBands, MAX_FREQ, MIN_FREQ, PEAK_FALL_PER_S, stepPeaks } from './spectrum';

// Réglages réels du lecteur : fftSize 4096 → 2048 bandes de ~10,8 Hz à 44,1 kHz.
const BIN_COUNT = 2048;
const SAMPLE_RATE = 44_100;
const BIN_HZ = SAMPLE_RATE / 2 / BIN_COUNT;

describe('logBands', () => {
  const bands = logBands(32, BIN_COUNT, SAMPLE_RATE);

  it('une bande par barre, contiguës, sans chevauchement ni barre vide', () => {
    expect(bands).toHaveLength(32);
    for (let i = 0; i < bands.length; i++) {
      expect(bands[i].end).toBeGreaterThan(bands[i].start);
      if (i > 0) expect(bands[i].start).toBeGreaterThanOrEqual(bands[i - 1].end);
    }
  });

  it('couvre 20 Hz → 16 kHz', () => {
    expect(bands[0].start).toBe(Math.floor(MIN_FREQ / BIN_HZ));
    expect(bands.at(-1)!.end).toBe(Math.round(MAX_FREQ / BIN_HZ));
  });

  it('échelle logarithmique : graves non écrasés, aigus regroupés', () => {
    // Sous 250 Hz (basse, grosse caisse) : plus d'un tiers des barres. En linéaire, aucune.
    const bassBars = bands.filter((band) => band.end * BIN_HZ <= 250).length;
    expect(bassBars).toBeGreaterThanOrEqual(10);
    // Les barres s'élargissent vers les aigus : la dernière regroupe bien plus de bandes que la première.
    const width = (band: { start: number; end: number }) => band.end - band.start;
    expect(width(bands.at(-1)!)).toBeGreaterThan(100 * width(bands[0]));
  });

  it('fréquence d’échantillonnage basse : jamais au-delà de Nyquist ni du tableau', () => {
    const low = logBands(32, 1024, 16_000);
    expect(low).toHaveLength(32);
    expect(low.at(-1)!.end).toBeLessThanOrEqual(1024);
  });

  it('paramètres invalides : aucune barre', () => {
    expect(logBands(0, BIN_COUNT, SAMPLE_RATE)).toEqual([]);
    expect(logBands(32, 0, SAMPLE_RATE)).toEqual([]);
    expect(logBands(32, BIN_COUNT, 0)).toEqual([]);
  });
});

describe('computeBars', () => {
  it('maximum de chaque groupe de bandes, ramené à 0..1', () => {
    const data = new Uint8Array([0, 255, 51, 102, 0, 0]);
    const bars = computeBars(data, [
      { start: 0, end: 2 },
      { start: 2, end: 4 },
      { start: 4, end: 6 },
    ]);
    expect(bars).toEqual([1, 0.4, 0]);
  });

  it('bande hors du tableau : ignorée, sans erreur', () => {
    expect(computeBars(new Uint8Array([255]), [{ start: 0, end: 10 }, { start: 5, end: 8 }])).toEqual([1, 0]);
  });
});

describe('stepPeaks', () => {
  it('pic qui monte instantanément avec la barre', () => {
    expect(stepPeaks([0.2, 0.5], [0.8, 0.5], 16)).toEqual([0.8, 0.5]);
  });

  it('retombée proportionnelle au temps écoulé, jamais sous la barre', () => {
    const [falling, held] = stepPeaks([1, 0.5], [0, 0.49], 100);
    expect(falling).toBeCloseTo(1 - PEAK_FALL_PER_S * 0.1);
    expect(held).toBe(0.49);
  });

  it('écart plafonné à 100 ms (onglet en arrière-plan) ; premier appel sans état précédent', () => {
    expect(stepPeaks([1], [0], 5000)[0]).toBeCloseTo(1 - PEAK_FALL_PER_S * 0.1);
    expect(stepPeaks([], [0.3, 0.7], 16)).toEqual([0.3, 0.7]);
  });
});
