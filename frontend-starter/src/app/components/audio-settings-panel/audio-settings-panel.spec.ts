import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioGraphService } from '../../shared/services/audio-graph.service';
import { AudioSettingsService } from '../../shared/services/audio-settings.service';
import { presetGains } from '../../shared/utils/equalizer';
import { AudioSettingsPanelComponent } from './audio-settings-panel';

describe('AudioSettingsPanelComponent', () => {
  let fixture: ComponentFixture<AudioSettingsPanelComponent>;
  let settings: AudioSettingsService;
  let host: HTMLElement;
  // Courbe : WebAudio absente de jsdom, seul l'appel est vérifié.
  const graphMock = { frequencyResponse: vi.fn<AudioGraphService['frequencyResponse']>(() => null) };

  const render = () => fixture.detectChanges();
  const sliders = () => Array.from(host.querySelectorAll<HTMLElement>('.bands [role="slider"]'));
  const balance = () => host.querySelector<HTMLElement>('.balance [role="slider"]')!;
  // Presets de l'égaliseur seulement (le filtre a aussi des boutons .chip pour son type).
  const chips = () => Array.from(host.querySelectorAll<HTMLButtonElement>('.eq .chip'));
  const effect = (title: string) =>
    Array.from(host.querySelectorAll<HTMLElement>('.effect')).find((e) => e.querySelector('h4')?.textContent === title)!;
  const knob = (block: HTMLElement, label: string) =>
    Array.from(block.querySelectorAll<HTMLElement>('[role="slider"]')).find((k) => labelOf(k) === label)!;
  const button = (text: string) =>
    Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent?.trim() === text)!;
  const labelOf = (el: HTMLElement) => host.querySelector(`#${el.getAttribute('aria-labelledby')}`)?.textContent;
  // Switch : nommé par son <label for>.
  const labelOfSwitch = (el: HTMLElement) => host.querySelector(`label[for="${el.id}"]`)?.textContent;
  const key = (target: HTMLElement, name: string) => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
    render();
  };

  beforeEach(() => {
    localStorage.clear();
    graphMock.frequencyResponse.mockClear();
    TestBed.configureTestingModule({ providers: [{ provide: AudioGraphService, useValue: graphMock }] });
    settings = TestBed.inject(AudioSettingsService);
    fixture = TestBed.createComponent(AudioSettingsPanelComponent);
    host = fixture.nativeElement;
    render();
  });

  it('région titrée « Réglages audio », focus sur le titre à l’ouverture', async () => {
    await fixture.whenStable();
    expect(host.getAttribute('role')).toBe('region');
    expect(host.querySelector(`#${host.getAttribute('aria-labelledby')}`)?.textContent).toBe('Réglages audio');
    expect(document.activeElement).toBe(host.querySelector('h2'));
  });

  it('9 sliders verticaux libellés par fréquence, gains de -12 à +12 dB', () => {
    expect(sliders()).toHaveLength(9);
    expect(sliders().map(labelOf)).toEqual(['63 Hz', '125 Hz', '250 Hz', '500 Hz', '1 kHz', '2 kHz', '4 kHz', '8 kHz', '16 kHz']);
    const first = sliders()[0];
    expect(first.getAttribute('aria-orientation')).toBe('vertical');
    expect([first.getAttribute('aria-valuemin'), first.getAttribute('aria-valuemax')]).toEqual(['-12', '12']);
    expect(first.getAttribute('aria-valuetext')).toBe('0 dB');
  });

  it('slider déplacé : gain de la bande dans le service, courbe recalculée, preset « Personnalisé »', () => {
    key(sliders()[1], 'PageUp');
    expect(settings.gains()[1]).toBe(10);
    expect(sliders()[1].getAttribute('aria-valuetext')).toBe('+10 dB');
    expect(graphMock.frequencyResponse).toHaveBeenLastCalledWith(expect.any(Float32Array), settings.gains());
    expect(host.querySelector('.custom')?.textContent).toBe('Personnalisé');
    expect(chips().every((chip) => chip.getAttribute('aria-pressed') === 'false')).toBe(true);
  });

  it('preset : gains appliqués aux sliders, bouton actif (aria-pressed)', () => {
    const vocal = chips().find((chip) => chip.textContent?.trim() === 'Voix')!;
    vocal.click();
    render();
    expect(settings.gains()).toEqual(presetGains('vocal'));
    expect(vocal.getAttribute('aria-pressed')).toBe('true');
    expect(sliders()[4].getAttribute('aria-valuenow')).toBe('4');
    expect(host.querySelector('.custom')).toBeNull();
  });

  it('balance : knob affiché « C », « L 30 », double-clic pour recentrer', () => {
    expect(labelOf(balance())).toBe('Balance');
    expect(balance().getAttribute('aria-valuetext')).toBe('C');
    for (let i = 0; i < 3; i++) key(balance(), 'PageDown');
    expect(settings.balance()).toBe(-0.3);
    expect(balance().getAttribute('aria-valuetext')).toBe('L 30');

    balance().dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    render();
    expect(settings.balance()).toBe(0);
  });

  it('interrupteur « Activé » : éteint = égaliseur contourné, réglages conservés', () => {
    settings.applyPreset('bass');
    render();
    const toggle = host.querySelector<HTMLButtonElement>('[role="switch"]')!;
    expect(toggle.getAttribute('aria-checked')).toBe('true');

    toggle.click();
    render();
    expect(settings.bypass()).toBe(true);
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(host.querySelector('.bands')?.classList).toContain('bypassed');
    expect(settings.gains()).toEqual(presetGains('bass'));
  });

  it('Réinitialiser : balance au centre, égaliseur à plat et actif', () => {
    settings.applyPreset('treble');
    settings.setBalance(0.5);
    settings.setBypass(true);
    const reset = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Réinitialiser')!;
    reset.click();
    expect([settings.balance(), settings.preset(), settings.bypass()]).toEqual([0, 'flat', false]);
  });

  it('effets : quatre blocs dans l’ordre de la chaîne, chacun avec un switch nommé, tous éteints', () => {
    const titles = Array.from(host.querySelectorAll('.effect h4')).map((h) => h.textContent);
    expect(titles).toEqual(['Filtre', 'Distorsion', 'Delay', 'Reverb']);
    const switches = Array.from(host.querySelectorAll<HTMLButtonElement>('.effect [role="switch"]'));
    expect(switches.map(labelOfSwitch)).toEqual([
      'Activer le filtre',
      'Activer la distorsion',
      'Activer le delay',
      'Activer la reverb',
    ]);
    expect(switches.every((s) => s.getAttribute('aria-checked') === 'false')).toBe(true);
    expect(host.querySelectorAll('.effect.off')).toHaveLength(4);
  });

  it('switch du delay : effet allumé dans le service, bloc plus grisé', () => {
    const block = effect('Delay');
    block.querySelector<HTMLButtonElement>('[role="switch"]')!.click();
    render();
    expect(settings.effects().delay.enabled).toBe(true);
    expect(block.classList).not.toContain('off');
  });

  it('knobs du filtre : fréquence en Hz / kHz, type au choix', () => {
    const block = effect('Filtre');
    const cutoff = knob(block, 'Fréquence');
    expect(cutoff.getAttribute('aria-valuetext')).toBe('2\u00a0kHz');
    key(cutoff, 'Home');
    expect(settings.effects().filter.cutoff).toBe(20);
    expect(cutoff.getAttribute('aria-valuetext')).toBe('20\u00a0Hz');

    const highpass = Array.from(block.querySelectorAll<HTMLButtonElement>('.chip')).find(
      (c) => c.textContent?.trim() === 'Passe-haut',
    )!;
    highpass.click();
    render();
    expect(settings.effects().filter.type).toBe('highpass');
    expect(highpass.getAttribute('aria-pressed')).toBe('true');
  });

  it('knobs du delay et de la reverb : unités ms, % et s ; feedback plafonné à 90 %', () => {
    const delay = effect('Delay');
    expect(knob(delay, 'Temps').getAttribute('aria-valuetext')).toBe('350\u00a0ms');
    key(knob(delay, 'Feedback'), 'End');
    expect(settings.effects().delay.feedback).toBe(0.9);
    expect(knob(delay, 'Feedback').getAttribute('aria-valuetext')).toBe('90\u00a0%');
    expect(knob(effect('Reverb'), 'Durée').getAttribute('aria-valuetext')).toBe('2,5\u00a0s');
  });

  it('Réinitialiser les effets : effets éteints, égaliseur conservé', () => {
    settings.applyPreset('bass');
    settings.setEffect('reverb', { enabled: true, mix: 0.8 });
    button('Réinitialiser les effets').click();
    expect(settings.effects().reverb).toEqual({ enabled: false, duration: 2.5, mix: 0.3 });
    expect(settings.preset()).toBe('bass');
  });

  it('Affichage : interrupteur « Fond animé », allumé par défaut, qui coupe le fond', () => {
    const toggle = host.querySelector<HTMLButtonElement>('.display [role="switch"]')!;
    expect(labelOfSwitch(toggle)).toBe('Fond animé');
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    toggle.click();
    render();
    expect(settings.animatedBackground()).toBe(false);
    expect(toggle.getAttribute('aria-checked')).toBe('false');
  });

  it('fermeture : bouton × et touche Échap', () => {
    const closed = vi.fn();
    fixture.componentInstance.closed.subscribe(closed);

    host.querySelector<HTMLButtonElement>('[aria-label="Fermer les réglages audio"]')!.click();
    sliders()[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(closed).toHaveBeenCalledTimes(2);
  });
});
