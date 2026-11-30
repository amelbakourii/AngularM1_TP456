import { describe, expect, it } from 'vitest';
import {
  DEFAULT_EFFECTS,
  defaultEffects,
  distortionCurve,
  distortionMakeup,
  formatFrequency,
  formatMs,
  formatPercent,
  formatQ,
  formatSeconds,
  impulseResponse,
  MAX_FEEDBACK,
  mixGains,
  sanitizeEffects,
  shape,
} from './effects';

/** Énergie moyenne d'une portion de tableau. */
const energy = (data: Float32Array, from: number, to: number) => {
  let sum = 0;
  for (let i = from; i < to; i++) sum += data[i] * data[i];
  return sum / (to - from);
};

describe('effects', () => {
  describe('mixGains', () => {
    it('effet éteint : son d’origine seul, quel que soit le mix', () => {
      expect(mixGains(false, 0.7)).toEqual({ dry: 1, wet: 0 });
    });

    it('extrémités exactes : 0 % = dry seul, 100 % = wet seul', () => {
      expect(mixGains(true, 0)).toEqual({ dry: 1, wet: 0 });
      expect(mixGains(true, 1)).toEqual({ dry: 0, wet: 1 });
    });

    it('puissance constante : dry² + wet² = 1, et 50 % donne ≈ 0,707 de chaque côté', () => {
      for (const mix of [0.1, 0.35, 0.5, 0.9]) {
        const { dry, wet } = mixGains(true, mix);
        expect(dry * dry + wet * wet).toBeCloseTo(1, 10);
      }
      expect(mixGains(true, 0.5).dry).toBeCloseTo(Math.SQRT1_2, 10);
    });

    it('mix hors plage ramené entre 0 et 1', () => {
      expect(mixGains(true, 3)).toEqual({ dry: 0, wet: 1 });
    });
  });

  describe('distorsion', () => {
    it('drive 0 : courbe droite (aucune distorsion)', () => {
      const curve = distortionCurve(0, 5);
      expect(Array.from(curve)).toEqual([-1, -0.5, 0, 0.5, 1]);
    });

    it('courbe toujours entre -1 et 1, symétrique, et plus raide quand le drive monte', () => {
      const soft = distortionCurve(0.2, 101);
      const hard = distortionCurve(1, 101);
      for (const curve of [soft, hard]) {
        expect(Math.max(...curve)).toBeLessThanOrEqual(1);
        expect(Math.min(...curve)).toBeGreaterThanOrEqual(-1);
        // Impaire : f(-x) = -f(x), donc pas de composante continue ajoutée au signal.
        for (let i = 0; i < 50; i++) expect(curve[i]).toBeCloseTo(-curve[100 - i], 6);
      }
      // Même entrée faible (x = 0,1) : sortie plus forte avec plus de drive.
      expect(hard[55]).toBeGreaterThan(soft[55]);
      expect(shape(1, 50)).toBe(1);
    });

    it('compensation : le RMS d’un signal de référence est conservé, le gain baisse quand le drive monte', () => {
      expect(distortionMakeup(0)).toBeCloseTo(1, 10);
      const k = 50;
      const makeup = distortionMakeup(1);
      expect(makeup).toBeLessThan(distortionMakeup(0.3));
      // Sinusoïde de référence (0,25) : même énergie après distorsion et compensation.
      let input = 0;
      let output = 0;
      for (let i = 0; i < 256; i++) {
        const x = 0.25 * Math.sin((2 * Math.PI * i) / 256);
        input += x * x;
        output += (shape(x, k) * makeup) ** 2;
      }
      expect(output).toBeCloseTo(input, 6);
    });
  });

  describe('impulseResponse', () => {
    it('longueur = durée × fréquence d’échantillonnage, deux canaux différents (stéréo large)', () => {
      const [left, right] = impulseResponse(0.5, 8000);
      expect(left).toHaveLength(4000);
      expect(right).toHaveLength(4000);
      expect(Array.from(left)).not.toEqual(Array.from(right));
    });

    it('décroissance : la fin est bien plus faible que le début (≈ -60 dB à la durée)', () => {
      // Hasard remplacé par une valeur fixe : l'enveloppe se lit directement.
      const [data] = impulseResponse(1, 1000, 1, () => 1);
      expect(data[0]).toBe(1);
      expect(data[999]).toBeCloseTo(0.001, 3);
      const [noise] = impulseResponse(1, 4000, 1);
      expect(energy(noise, 3600, 4000)).toBeLessThan(energy(noise, 0, 400) / 1000);
    });
  });

  describe('sanitizeEffects', () => {
    it('ancienne sauvegarde (rien) ou données invalides : valeurs par défaut, effets éteints', () => {
      expect(sanitizeEffects(undefined)).toEqual(DEFAULT_EFFECTS);
      expect(sanitizeEffects('texte')).toEqual(DEFAULT_EFFECTS);
      expect(sanitizeEffects({ filter: { type: 'notch', cutoff: 'fort' }, delay: null })).toEqual(DEFAULT_EFFECTS);
    });

    it('valeurs hors plage ramenées dans les bornes (feedback < 1 : le delay finit par s’éteindre)', () => {
      const effects = sanitizeEffects({
        filter: { enabled: true, type: 'highpass', cutoff: 0, resonance: 99 },
        delay: { enabled: true, time: 5, feedback: 1.5, mix: -1 },
        reverb: { duration: 0 },
      });
      expect(effects.filter).toEqual({ enabled: true, type: 'highpass', cutoff: 20, resonance: 20 });
      expect(effects.delay).toEqual({ enabled: true, time: 1, feedback: MAX_FEEDBACK, mix: 0 });
      expect(effects.reverb.duration).toBe(0.5);
    });

    it('defaultEffects : nouvelle copie à chaque appel', () => {
      const a = defaultEffects();
      a.delay.time = 0.9;
      expect(defaultEffects().delay.time).toBe(DEFAULT_EFFECTS.delay.time);
    });
  });

  it('affichage : Hz / kHz, %, ms, s et Q avec virgule et espace insécable', () => {
    expect(formatFrequency(849.6)).toBe('850 Hz');
    expect(formatFrequency(1000)).toBe('1 kHz');
    expect(formatFrequency(12_500)).toBe('12,5 kHz');
    expect(formatPercent(0.35)).toBe('35 %');
    expect(formatMs(0.35)).toBe('350 ms');
    expect(formatSeconds(2.5)).toBe('2,5 s');
    expect(formatQ(1)).toBe('1,0');
  });
});
