import { describe, expect, it } from 'vitest';
import {
  aboveFloor,
  bandEnergy,
  computeEnergies,
  ENERGY_FLOOR,
  SILENT_ENERGIES,
  SILENT_REACTION,
  smoothEnergies,
  stepReaction,
} from './audio-energy';

/** Spectre de 2048 bandes à 48 kHz (~11,7 Hz par bande), valeur `byte` entre minHz et maxHz, 0 ailleurs. */
function spectrum(ranges: [number, number, number][]): Uint8Array {
  const data = new Uint8Array(2048);
  const binHz = 24_000 / 2048;
  for (const [min, max, byte] of ranges) {
    for (let i = Math.floor(min / binHz); i < Math.ceil(max / binHz); i++) data[i] = byte;
  }
  return data;
}

describe('audio-energy', () => {
  it('bandEnergy : moyenne des bandes FFT de la plage, ramenée à 0..1', () => {
    const data = spectrum([[20, 150, 255]]);
    expect(bandEnergy(data, 48_000, 20, 150)).toBeCloseTo(1, 1);
    expect(bandEnergy(data, 48_000, 2000, 12_000)).toBe(0);
  });

  it('bandEnergy : plage plus étroite qu’une bande FFT → au moins une bande ; données vides → 0', () => {
    const data = new Uint8Array(16).fill(51);
    expect(bandEnergy(data, 48_000, 100, 101)).toBeCloseTo(0.2, 5);
    expect(bandEnergy(new Uint8Array(0), 48_000, 20, 150)).toBe(0);
  });

  it('aboveFloor : 0 sous le seuil, 1 au maximum, linéaire entre les deux', () => {
    expect(aboveFloor(ENERGY_FLOOR / 2)).toBe(0);
    expect(aboveFloor(1)).toBe(1);
    expect(aboveFloor((1 + ENERGY_FLOOR) / 2)).toBeCloseTo(0.5, 10);
  });

  it('computeEnergies : chaque bande réagit à sa zone de fréquences', () => {
    const kick = computeEnergies(spectrum([[20, 150, 255]]), 48_000);
    expect(kick.bass).toBeGreaterThan(0.9);
    expect([kick.mid, kick.treble]).toEqual([0, 0]);

    const cymbal = computeEnergies(spectrum([[2000, 12_000, 255]]), 48_000);
    expect(cymbal.treble).toBeGreaterThan(0.9);
    expect(cymbal.bass).toBe(0);
    expect(cymbal.level).toBeCloseTo(cymbal.treble / 3, 10);
  });

  it('computeEnergies : bruit de fond sous le seuil → silence (le fond ne reste pas allumé)', () => {
    const hum = new Uint8Array(2048).fill(Math.floor(255 * ENERGY_FLOOR * 0.9));
    expect(computeEnergies(hum, 48_000)).toEqual(SILENT_ENERGIES);
  });

  describe('stepReaction : détection des coups', () => {
    const quiet = spectrum([[20, 150, 150]]);
    const kick = spectrum([[20, 150, 230]]);
    /** Fait avancer la réaction de `ms` millisecondes, par images de 16 ms. */
    const run = (state: typeof SILENT_REACTION, data: Uint8Array | null, ms: number) => {
      for (let t = 0; t < ms; t += 16) state = stepReaction(state, data, 48_000, 16);
      return state;
    };

    it('graves stables (morceau mixé fort) : pas de coup, même si le niveau est élevé', () => {
      const steady = run(SILENT_REACTION, kick, 4000);
      expect(steady.beat).toBeLessThan(0.05);
      expect(steady.energies.bass).toBeGreaterThan(0.6);
    });

    it('kick au-dessus de la moyenne récente : coup maximal, qui retombe en quelques centaines de ms', () => {
      const settled = run(SILENT_REACTION, quiet, 4000);
      const hit = stepReaction(settled, kick, 48_000, 16);
      expect(hit.beat).toBe(1);
      const after = run(hit, quiet, 400);
      expect(after.beat).toBeLessThan(0.15);
    });

    it('au plus un coup toutes les 350 ms (épilepsie photosensible : moins de 3 flashs/s)', () => {
      const settled = run(SILENT_REACTION, quiet, 4000);
      const first = run(stepReaction(settled, kick, 48_000, 16), quiet, 200);
      // Deuxième kick 216 ms après le premier : ignoré, le coup continue de retomber.
      const tooSoon = stepReaction(first, kick, 48_000, 16);
      expect(tooSoon.beat).toBeLessThan(first.beat);
      // Troisième kick 400 ms après le premier : accepté.
      const later = stepReaction(run(tooSoon, quiet, 200), kick, 48_000, 16);
      expect(later.beat).toBe(1);
    });

    it('un kick qui monte sur plusieurs images reste un seul coup, qui atteint son maximum', () => {
      const settled = run(SILENT_REACTION, quiet, 4000);
      const half = spectrum([[20, 150, 160]]);
      const rising = stepReaction(settled, half, 48_000, 16);
      expect(rising.beat).toBeGreaterThan(0);
      expect(rising.beat).toBeLessThan(1);
      expect(stepReaction(rising, kick, 48_000, 16).beat).toBe(1);
    });

    it('plus de morceau (null) : niveaux et coup retombent à zéro', () => {
      const playing = stepReaction(run(SILENT_REACTION, quiet, 1000), kick, 48_000, 16);
      const stopped = run(playing, null, 3000);
      expect(stopped.beat).toBeLessThan(0.01);
      expect(stopped.energies.bass).toBeLessThan(0.01);
    });
  });

  it('smoothEnergies : montée rapide, descente lente, indépendant du nombre d’images', () => {
    const loud = { bass: 1, mid: 1, treble: 1, level: 1 };
    const up = smoothEnergies(SILENT_ENERGIES, loud, 50);
    const down = smoothEnergies(loud, SILENT_ENERGIES, 50);
    // Après 50 ms : la montée a parcouru bien plus de chemin que la descente.
    expect(up.bass).toBeGreaterThan(0.6);
    expect(1 - down.bass).toBeLessThan(0.15);

    // Deux images de 16 ms ≈ une image de 32 ms.
    const twice = smoothEnergies(smoothEnergies(SILENT_ENERGIES, loud, 16), loud, 16);
    expect(twice.mid).toBeCloseTo(smoothEnergies(SILENT_ENERGIES, loud, 32).mid, 10);
    expect(smoothEnergies(loud, SILENT_ENERGIES, 0)).toEqual(loud);
  });
});
