import { computed, effect, Injectable, signal } from '@angular/core';
import {
  AudioSettings,
  clampGain,
  defaultSettings,
  FLAT_GAINS,
  matchPreset,
  PresetId,
  presetGains,
  sanitizeSettings,
} from '../utils/equalizer';
import { defaultEffects, EffectName, EffectsSettings, sanitizeEffects } from '../utils/effects';

/** Clé du localStorage, préfixée comme le jeton d'authentification (gpc_token). */
export const SETTINGS_KEY = 'gpc_audio_settings';

/**
 * Réglages audio de l'utilisateur (balance, égaliseur, bypass, effets), indépendants de la piste :
 * service racine, donc conservés quand on change de morceau, et sauvegardés en localStorage.
 * Ne connaît pas la WebAudio API : AudioGraphService lit ces signals et les applique aux nœuds.
 */
@Injectable({ providedIn: 'root' })
export class AudioSettingsService {
  // Un seul signal pour tout l'état : une seule sauvegarde par changement, objet toujours cohérent.
  private readonly state = signal<AudioSettings>(load());

  readonly balance = computed(() => this.state().balance);
  readonly gains = computed(() => this.state().gains);
  readonly bypass = computed(() => this.state().bypass);
  /** Filtre, distorsion, delay et reverb. */
  readonly effects = computed(() => this.state().effects);
  /** Fond animé qui réagit à la musique. */
  readonly animatedBackground = computed(() => this.state().animatedBackground);
  /**
   * Preset correspondant aux gains, ou null (« Personnalisé »). Déduit plutôt que stocké :
   * bouger un slider après avoir choisi « Basses + » fait passer en personnalisé, sans code en plus.
   */
  readonly preset = computed(() => matchPreset(this.gains()));
  /** Gains réellement appliqués : tous à 0 dB quand l'égaliseur est contourné. */
  readonly appliedGains = computed(() => (this.bypass() ? FLAT_GAINS : this.gains()));

  constructor() {
    // Sauvegarde à chaque changement. effect() regroupe les changements rapprochés (glisser un slider) :
    // une écriture par cycle de rendu, pas une par événement.
    effect(() => save(this.state()));
  }

  setBalance(balance: number): void {
    this.state.update((s) => ({ ...s, balance: Math.min(1, Math.max(-1, balance)) }));
  }

  setGain(index: number, gain: number): void {
    // Nouveau tableau (jamais modifié sur place) : les computed voient un changement de référence.
    this.state.update((s) => ({ ...s, gains: s.gains.map((g, i) => (i === index ? clampGain(gain) : g)) }));
  }

  applyPreset(id: PresetId): void {
    this.state.update((s) => ({ ...s, gains: presetGains(id) }));
  }

  setBypass(bypass: boolean): void {
    this.state.update((s) => ({ ...s, bypass }));
  }

  /**
   * Modifie un effet : setEffect('delay', { time: 0.5 }). Le résultat passe par sanitizeEffects,
   * donc une valeur hors plage (feedback à 1, cutoff à 0 Hz) est ramenée dans les bornes.
   */
  setEffect<K extends EffectName>(name: K, patch: Partial<EffectsSettings[K]>): void {
    this.state.update((s) => ({
      ...s,
      effects: sanitizeEffects({ ...s.effects, [name]: { ...s.effects[name], ...patch } }),
    }));
  }

  setAnimatedBackground(animatedBackground: boolean): void {
    this.state.update((s) => ({ ...s, animatedBackground }));
  }

  /** Effets éteints et remis à leurs valeurs de départ ; balance et égaliseur inchangés. */
  resetEffects(): void {
    this.state.update((s) => ({ ...s, effects: defaultEffects() }));
  }

  /** Remise à zéro : balance au centre, égaliseur à plat et actif, effets éteints. */
  reset(): void {
    this.state.set(defaultSettings());
  }
}

/** Lecture tolérante : stockage indisponible (navigation privée) ou JSON invalide → réglages par défaut. */
function load(): AudioSettings {
  try {
    const json = localStorage.getItem(SETTINGS_KEY);
    return sanitizeSettings(json ? JSON.parse(json) : null);
  } catch {
    return sanitizeSettings(null);
  }
}

function save(settings: AudioSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Quota dépassé ou stockage bloqué : les réglages restent valables pour la session.
  }
}
