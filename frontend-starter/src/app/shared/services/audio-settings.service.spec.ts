import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_EFFECTS } from '../utils/effects';
import { presetGains } from '../utils/equalizer';
import { AudioSettingsService, SETTINGS_KEY } from './audio-settings.service';

describe('AudioSettingsService', () => {
  const create = () => TestBed.inject(AudioSettingsService);
  const stored = () => JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null');

  beforeEach(() => localStorage.clear());

  it('par défaut : balance au centre, égaliseur à plat et actif, preset « Plat »', () => {
    const settings = create();
    expect(settings.balance()).toBe(0);
    expect(settings.gains()).toEqual(presetGains('flat'));
    expect(settings.bypass()).toBe(false);
    expect(settings.preset()).toBe('flat');
  });

  it('setGain / setBalance : bornés (±12 dB, -1..1) ; le preset devient personnalisé', () => {
    const settings = create();
    settings.setGain(2, 20);
    settings.setBalance(-3);
    expect(settings.gains()[2]).toBe(12);
    expect(settings.balance()).toBe(-1);
    expect(settings.preset()).toBeNull();
  });

  it('applyPreset : gains du preset, reconnu ensuite', () => {
    const settings = create();
    settings.applyPreset('vocal');
    expect(settings.gains()).toEqual(presetGains('vocal'));
    expect(settings.preset()).toBe('vocal');
  });

  it('bypass : gains appliqués à 0 dB, réglages conservés pour la réactivation', () => {
    const settings = create();
    settings.applyPreset('bass');
    settings.setBypass(true);
    expect(settings.appliedGains()).toEqual(presetGains('flat'));
    expect(settings.gains()).toEqual(presetGains('bass'));
    settings.setBypass(false);
    expect(settings.appliedGains()).toEqual(presetGains('bass'));
  });

  it('reset : tout revient aux valeurs par défaut', () => {
    const settings = create();
    settings.applyPreset('treble');
    settings.setBalance(0.4);
    settings.setBypass(true);
    settings.reset();
    expect([settings.balance(), settings.preset(), settings.bypass()]).toEqual([0, 'flat', false]);
  });

  it('persistance : sauvegardé en localStorage, relu par une nouvelle instance', () => {
    const settings = create();
    settings.applyPreset('loudness');
    settings.setBalance(0.25);
    TestBed.tick();
    expect(stored()).toEqual({
      balance: 0.25,
      gains: presetGains('loudness'),
      bypass: false,
      effects: DEFAULT_EFFECTS,
      animatedBackground: true,
    });

    // Nouvelle instance (rechargement de la page) : réglages retrouvés.
    TestBed.resetTestingModule();
    const reloaded = create();
    expect(reloaded.balance()).toBe(0.25);
    expect(reloaded.preset()).toBe('loudness');
  });

  it('effets : éteints par défaut ; setEffect modifie un seul réglage et le borne', () => {
    const settings = create();
    expect(settings.effects()).toEqual(DEFAULT_EFFECTS);

    settings.setEffect('delay', { enabled: true, feedback: 1 });
    settings.setEffect('filter', { cutoff: 5 });
    expect(settings.effects().delay).toEqual({ ...DEFAULT_EFFECTS.delay, enabled: true, feedback: 0.9 });
    expect(settings.effects().filter.cutoff).toBe(20);
    // Les autres effets ne bougent pas.
    expect(settings.effects().reverb).toEqual(DEFAULT_EFFECTS.reverb);
  });

  it('effets sauvegardés et relus ; resetEffects ne touche pas à l’égaliseur', () => {
    const settings = create();
    settings.applyPreset('bass');
    settings.setEffect('reverb', { enabled: true, duration: 4 });
    TestBed.tick();

    TestBed.resetTestingModule();
    const reloaded = create();
    expect(reloaded.effects().reverb).toEqual({ enabled: true, duration: 4, mix: DEFAULT_EFFECTS.reverb.mix });

    reloaded.resetEffects();
    expect(reloaded.effects()).toEqual(DEFAULT_EFFECTS);
    expect(reloaded.preset()).toBe('bass');
  });

  it('sauvegarde d’avant les effets : égaliseur conservé, effets par défaut', () => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ balance: 0.5, gains: presetGains('vocal'), bypass: false }));
    const settings = create();
    expect(settings.preset()).toBe('vocal');
    expect(settings.effects()).toEqual(DEFAULT_EFFECTS);
  });

  it('fond animé : activé par défaut, désactivable, sauvegardé, rétabli par reset', () => {
    const settings = create();
    expect(settings.animatedBackground()).toBe(true);
    settings.setAnimatedBackground(false);
    TestBed.tick();
    expect(stored().animatedBackground).toBe(false);

    TestBed.resetTestingModule();
    const reloaded = create();
    expect(reloaded.animatedBackground()).toBe(false);
    reloaded.reset();
    expect(reloaded.animatedBackground()).toBe(true);
  });

  it('reset : les effets sont aussi éteints', () => {
    const settings = create();
    settings.setEffect('distortion', { enabled: true });
    settings.reset();
    expect(settings.effects()).toEqual(DEFAULT_EFFECTS);
  });

  it('localStorage corrompu : réglages par défaut, pas de plantage', () => {
    localStorage.setItem(SETTINGS_KEY, '{pas du json');
    expect(create().gains()).toEqual(presetGains('flat'));
  });
});
