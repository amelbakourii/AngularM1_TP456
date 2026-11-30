import { describe, expect, it } from 'vitest';
import { DEFAULT_EFFECTS } from './effects';
import {
  combineResponses,
  EQ_BANDS,
  EQ_PRESETS,
  EQ_Q,
  formatBalance,
  formatGain,
  logFrequencies,
  matchPreset,
  MAX_GAIN,
  presetGains,
  sanitizeSettings,
} from './equalizer';

describe('bandes et presets', () => {
  it('9 bandes d’octave de 63 Hz à 16 kHz : plateau grave, cloches, plateau aigu', () => {
    expect(EQ_BANDS.map((b) => b.frequency)).toEqual([63, 125, 250, 500, 1000, 2000, 4000, 8000, 16_000]);
    expect(EQ_BANDS[0].type).toBe('lowshelf');
    expect(EQ_BANDS.at(-1)!.type).toBe('highshelf');
    expect(EQ_BANDS.slice(1, -1).every((b) => b.type === 'peaking')).toBe(true);
    // Chaque bande une octave au-dessus de la précédente (à l'arrondi normalisé près).
    for (let i = 1; i < EQ_BANDS.length; i++) {
      expect(EQ_BANDS[i].frequency / EQ_BANDS[i - 1].frequency).toBeCloseTo(2, 0);
    }
    expect(EQ_Q).toBeCloseTo(1.414, 3);
  });

  it('un gain par bande pour chaque preset, dans ±12 dB', () => {
    for (const preset of EQ_PRESETS) {
      expect(preset.gains).toHaveLength(EQ_BANDS.length);
      expect(preset.gains.every((g) => Math.abs(g) <= MAX_GAIN)).toBe(true);
    }
  });

  it('matchPreset : preset reconnu à l’identique, sinon null (personnalisé)', () => {
    expect(matchPreset(presetGains('bass'))).toBe('bass');
    expect(matchPreset([0, 0, 0, 0, 0, 0, 0, 0, 0])).toBe('flat');
    expect(matchPreset([1, 0, 0, 0, 0, 0, 0, 0, 0])).toBeNull();
    expect(matchPreset([0, 0])).toBeNull();
  });

  it('presetGains : copie (modifier le résultat ne modifie pas le preset)', () => {
    const gains = presetGains('treble');
    gains[0] = 12;
    expect(presetGains('treble')[0]).toBe(0);
  });
});

describe('combineResponses', () => {
  it('filtres en série : amplitudes multipliées, donc dB additionnés', () => {
    // ×2 ≈ +6,02 dB ; ×0,5 ≈ -6,02 dB ; 1 = 0 dB.
    const result = combineResponses([
      [2, 1, 1],
      [2, 0.5, 1],
    ]);
    expect(result[0]).toBeCloseTo(12.04, 2);
    expect(result[1]).toBeCloseTo(-6.02, 2);
    expect(result[2]).toBe(0);
  });

  it('aucun filtre : réponse vide', () => {
    expect(combineResponses([])).toHaveLength(0);
  });
});

describe('logFrequencies', () => {
  it('de 20 Hz à 20 kHz, une décade par tiers', () => {
    const f = logFrequencies(4);
    expect([...f].map(Math.round)).toEqual([20, 200, 2000, 20_000]);
  });
});

describe('formatage', () => {
  it('formatBalance : L / C / R en pourcentage', () => {
    expect(formatBalance(-0.3)).toBe('L 30');
    expect(formatBalance(0)).toBe('C');
    expect(formatBalance(0.004)).toBe('C');
    expect(formatBalance(1)).toBe('R 100');
  });

  it('formatGain : signe explicite, virgule française', () => {
    expect(formatGain(3)).toBe('+3 dB');
    expect(formatGain(0)).toBe('0 dB');
    expect(formatGain(-4.5)).toBe('-4,5 dB');
  });
});

describe('sanitizeSettings', () => {
  it('réglages valides : conservés', () => {
    const gains = presetGains('vocal');
    expect(sanitizeSettings({ balance: -0.5, gains, bypass: true })).toEqual({
      balance: -0.5,
      gains,
      bypass: true,
      effects: DEFAULT_EFFECTS,
      animatedBackground: true,
    });
  });

  it('données invalides ou d’une ancienne version : valeurs par défaut, gains bornés', () => {
    expect(sanitizeSettings(null)).toEqual({
      balance: 0,
      gains: presetGains('flat'),
      bypass: false,
      effects: DEFAULT_EFFECTS,
      animatedBackground: true,
    });
    expect(sanitizeSettings({ balance: 'x', gains: [1, 2, 3], bypass: 'oui' }).gains).toEqual(presetGains('flat'));
    const settings = sanitizeSettings({ balance: 4, gains: [40, -40, null, 0, 0, 0, 0, 0, 0] });
    expect(settings.balance).toBe(1);
    expect(settings.gains.slice(0, 3)).toEqual([12, -12, 0]);
  });

  it('fond animé : activé sauf refus explicite (false)', () => {
    expect(sanitizeSettings({ animatedBackground: false }).animatedBackground).toBe(false);
    expect(sanitizeSettings({ animatedBackground: 'non' }).animatedBackground).toBe(true);
  });
});
