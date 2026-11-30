import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { By } from '@angular/platform-browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Track } from '../../shared/models/track.model';
import { AudioGraphService } from '../../shared/services/audio-graph.service';
import { AudioSettingsService } from '../../shared/services/audio-settings.service';
import { AuthService } from '../../shared/services/auth.service';
import { PlayerService } from '../../shared/services/player.service';
import { WaveformService } from '../../shared/services/waveform.service';
import { SILENT_LEVELS } from '../../shared/utils/vu-meter';
import { SpectrumComponent } from '../spectrum/spectrum';
import { VuMeterComponent } from '../vu-meter/vu-meter';
import { WaveformComponent } from '../waveform/waveform';
import { PlayerBarComponent } from './player-bar';

/*
 * Tests du lecteur global (mission 17). Ils viennent de tracks-page.spec.ts : le lecteur
 * vivait dans la page des pistes avant d'être extrait dans PlayerService + <app-player-bar>.
 * Les scénarios sont les mêmes ; seuls les appels passent par le service.
 */

const trackA: Track = {
  id: 'a1',
  title: 'Blues en La',
  originalName: 'blues.mp3',
  mimeType: 'audio/mpeg',
  size: 2048,
  visibility: 'private',
  createdAt: '2026-10-01T10:00:00.000Z',
};

const trackB: Track = {
  id: 'b2',
  title: 'Funk en Mi',
  originalName: 'funk.wav',
  mimeType: 'audio/wav',
  size: 4096,
  visibility: 'public',
  createdAt: '2026-10-02T10:00:00.000Z',
};

describe('PlayerBarComponent', () => {
  let fixture: ComponentFixture<PlayerBarComponent>;
  let player: PlayerService;
  let httpMock: HttpTestingController;
  // Session ouverte : le lecteur s'arrête quand le token disparaît (déconnexion).
  const token = signal<string | null>('jeton-de-test');
  // WaveformService remplacé : jsdom n'a pas la WebAudio API, et le service a son propre spec.
  const waveformMock = { computePeaks: vi.fn<WaveformService['computePeaks']>() };
  // AudioGraphService remplacé : le graphe WebAudio a son propre spec.
  const audioGraphMock = {
    levels: signal(SILENT_LEVELS),
    available: signal(false),
    connect: vi.fn<AudioGraphService['connect']>(() => true),
    resume: vi.fn<AudioGraphService['resume']>(),
    update: vi.fn<AudioGraphService['update']>(),
    reset: vi.fn<AudioGraphService['reset']>(),
    disconnect: vi.fn<AudioGraphService['disconnect']>(),
    frequencyData: vi.fn<AudioGraphService['frequencyData']>(() => null),
    frequencyResponse: vi.fn<AudioGraphService['frequencyResponse']>(() => null),
  };

  beforeEach(() => {
    token.set('jeton-de-test');
    waveformMock.computePeaks.mockReset();
    audioGraphMock.available.set(false);
    for (const method of ['connect', 'resume', 'update', 'reset', 'disconnect'] as const) {
      audioGraphMock[method].mockClear();
    }
    TestBed.configureTestingModule({
      imports: [PlayerBarComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { token } },
        { provide: WaveformService, useValue: waveformMock },
        { provide: AudioGraphService, useValue: audioGraphMock },
      ],
    });
    httpMock = TestBed.inject(HttpTestingController);
    player = TestBed.inject(PlayerService);
    vi.spyOn(console, 'debug').mockImplementation(() => undefined);
    fixture = TestBed.createComponent(PlayerBarComponent);
    fixture.detectChanges();
  });

  afterEach(() => {
    httpMock.verify();
    vi.restoreAllMocks();
  });

describe('lecteur et forme d’onde', () => {
  const blobA = new Blob(['audio-a'], { type: 'audio/mpeg' });
  const blobB = new Blob(['audio-b'], { type: 'audio/wav' });
  const peaks = [0.2, 1, 0.5];

  /** Promesse résolue ou rejetée par le test, pour observer l'état « loading ». */
  function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((res) => (resolve = res));
    return { promise, resolve };
  }

  /** Laisse s'exécuter les callbacks .then() des promesses déjà réglées. */
  const settle = () => new Promise<void>((resolve) => setTimeout(resolve));

  /** Lecture d'une piste : un seul GET audio, auquel on répond avec le Blob donné. */
  function playTrack(track: Track, blob: Blob): void {
    player.play(track);
    httpMock.expectOne({ method: 'GET', url: `/api/tracks/${track.id}/audio` }).flush(blob);
    fixture.detectChanges();
  }

  const query = (selector: string) => fixture.nativeElement.querySelector(selector);

  const { createObjectURL, revokeObjectURL } = URL;

  beforeEach(() => {
    // jsdom n'implémente pas les ObjectURL.
    let count = 0;
    URL.createObjectURL = vi.fn(() => `blob:piste-${++count}`);
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;
  });

  it('décode le Blob déjà téléchargé (pas de 2e requête) : chargement puis forme d’onde', async () => {
    const decoding = deferred<number[]>();
    waveformMock.computePeaks.mockReturnValue(decoding.promise);

    playTrack(trackA, blobA);

    expect(waveformMock.computePeaks).toHaveBeenCalledWith(blobA, 300);
    expect(player.waveformState()).toBe('loading');
    expect(query('.wave-loading')?.textContent).toContain('Analyse de la forme d');
    expect(query('app-waveform')).toBeNull();

    decoding.resolve(peaks);
    await settle();
    fixture.detectChanges();

    expect(player.waveformState()).toBe('ready');
    const waveform = fixture.debugElement.query(By.directive(WaveformComponent));
    expect(waveform.componentInstance.peaks()).toEqual(peaks);
    expect(query('.wave-loading')).toBeNull();
    // La forme d'onde remplace la barre de progression.
    expect(query('.timeline input[type="range"]')).toBeNull();
    // afterEach → httpMock.verify() : aucune autre requête HTTP.
  });

  it('décodage impossible : repli sur l’ancienne barre de progression', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    waveformMock.computePeaks.mockRejectedValue(new DOMException('Unable to decode', 'EncodingError'));

    playTrack(trackA, blobA);
    await settle();
    fixture.detectChanges();

    expect(player.waveformState()).toBe('error');
    expect(query('app-waveform')).toBeNull();
    expect(query('.timeline input[type="range"]')?.getAttribute('aria-label')).toBe('Position dans le morceau');
    // Le lecteur reste utilisable : pas de message d'erreur de lecture.
    expect(player.audioError()).toBeNull();
  });

  it('morceau changé pendant le décodage : l’ancien résultat est ignoré', async () => {
    const decodingA = deferred<number[]>();
    const decodingB = deferred<number[]>();
    waveformMock.computePeaks.mockReturnValueOnce(decodingA.promise).mockReturnValueOnce(decodingB.promise);

    playTrack(trackA, blobA);
    playTrack(trackB, blobB);
    decodingB.resolve([0.4, 0.6]);
    decodingA.resolve(peaks);
    await settle();

    expect(player.currentTrack()).toBe(trackB);
    expect(player.peaks()).toEqual([0.4, 0.6]);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:piste-1');
  });

  it('seek émis par la forme d’onde : déplace audio.currentTime', async () => {
    waveformMock.computePeaks.mockResolvedValue(peaks);
    playTrack(trackA, blobA);
    await settle();
    player.duration.set(200);
    fixture.detectChanges();

    fixture.debugElement.query(By.directive(WaveformComponent)).triggerEventHandler('seek', 0.25);

    const audio: HTMLAudioElement = query('audio');
    expect(audio.currentTime).toBe(50);
    expect(player.currentTime()).toBe(50);
    expect(player.progress()).toBe(0.25);
  });

  it('progression rafraîchie par requestAnimationFrame pendant la lecture seulement', () => {
    // File d'images simulée : Angular y planifie aussi son rendu, on vérifie donc le comportement
    // (la position suit ou non l'élément <audio>) plutôt que le nombre d'appels.
    const frames = new Map<number, FrameRequestCallback>();
    let nextId = 0;
    vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((callback) => {
      frames.set(++nextId, callback);
      return nextId;
    });
    vi.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation((id) => frames.delete(id));
    const runFrame = () => {
      const pending = [...frames.values()];
      frames.clear();
      pending.forEach((callback) => callback(performance.now()));
    };
    waveformMock.computePeaks.mockReturnValue(new Promise(() => undefined));
    playTrack(trackA, blobA);
    const audio: HTMLAudioElement = query('audio');

    // Lecture : chaque image relit audio.currentTime (sans attendre timeupdate).
    audio.dispatchEvent(new Event('play'));
    expect(player.playing()).toBe(true);
    audio.currentTime = 12;
    runFrame();
    expect(player.currentTime()).toBe(12);
    audio.currentTime = 13;
    runFrame();
    expect(player.currentTime()).toBe(13);

    // Pause : boucle annulée, la position n'est plus relue.
    audio.dispatchEvent(new Event('pause'));
    expect(player.playing()).toBe(false);
    audio.currentTime = 30;
    runFrame();
    expect(player.currentTime()).toBe(13);

    // Arrêt du lecteur (déconnexion, piste supprimée) pendant la lecture : la boucle est aussi annulée.
    audio.dispatchEvent(new Event('play'));
    player.stop();
    audio.currentTime = 40;
    runFrame();
    expect(player.currentTime()).toBe(13);
  });

  it('volume (<app-slider>) : appliqué à <audio>, muet affiché à 0, un réglage > 0 réactive le son', () => {
    waveformMock.computePeaks.mockReturnValue(new Promise(() => undefined));
    playTrack(trackA, blobA);
    const audio: HTMLAudioElement = query('audio');
    const slider: HTMLElement = query('.volume [role="slider"]');
    const key = (name: string) => {
      slider.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
      fixture.detectChanges();
    };

    expect(query(`#${slider.getAttribute('aria-labelledby')}`).textContent).toBe('Volume');
    expect(slider.getAttribute('aria-valuetext')).toBe('100 %');

    key('PageDown');
    key('PageDown');
    key('PageDown');
    expect(audio.volume).toBeCloseTo(0.7);
    expect(slider.getAttribute('aria-valuetext')).toBe('70 %');

    query('.volume button[aria-label="Couper le son"]').click();
    fixture.detectChanges();
    expect(audio.muted).toBe(true);
    expect(slider.getAttribute('aria-valuenow')).toBe('0');

    key('ArrowUp');
    expect(audio.muted).toBe(false);
    expect(audio.volume).toBeCloseTo(0.01);
  });

  it('réglages audio : bouton d’ouverture (aria-expanded), Échap ferme et rend le focus, conservés entre pistes', () => {
    waveformMock.computePeaks.mockReturnValue(new Promise(() => undefined));
    playTrack(trackA, blobA);
    const toggle: HTMLButtonElement = query('.settings-toggle');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(query('app-audio-settings-panel')).toBeNull();

    toggle.click();
    fixture.detectChanges();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(query('#audio-settings-panel')).not.toBeNull();
    // Le panneau s'ajoute au lecteur : la forme d'onde (ou son repli) reste en place.
    expect(query('.player-bar .timeline')).not.toBeNull();

    // Preset choisi, puis changement de piste : panneau toujours ouvert, réglage conservé.
    const settings = TestBed.inject(AudioSettingsService);
    settings.applyPreset('bass');
    playTrack(trackB, blobB);
    expect(query('#audio-settings-panel')).not.toBeNull();
    expect(settings.preset()).toBe('bass');

    query('#audio-settings-panel').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(query('app-audio-settings-panel')).toBeNull();
    expect(document.activeElement).toBe(toggle);
  });

  describe('VU-mètres', () => {
    // Décodage jamais terminé : ces tests ne portent que sur les VU-mètres.
    beforeEach(() => {
      waveformMock.computePeaks.mockReturnValue(new Promise(() => undefined));
    });

    it('clic sur Play : AudioContext repris pendant le geste de l’utilisateur (autoplay)', () => {
      player.playOrToggle(trackA);

      expect(audioGraphMock.resume).toHaveBeenCalledTimes(1);
      httpMock.expectOne(`/api/tracks/${trackA.id}/audio`).flush(blobA);
    });

    it('(play) : branche l’élément <audio> sur le graphe, chaque image met à jour les niveaux', () => {
      const frames: FrameRequestCallback[] = [];
      vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((callback) => frames.push(callback));
      playTrack(trackA, blobA);
      const audio: HTMLAudioElement = query('audio');

      audio.dispatchEvent(new Event('play'));
      expect(audioGraphMock.connect).toHaveBeenCalledWith(audio);

      // Toutes les images en attente (lecteur et rendu Angular) : le lecteur mesure les niveaux.
      frames.splice(0).forEach((callback) => callback(1234));
      expect(audioGraphMock.update).toHaveBeenCalledWith(1234);
    });

    it('(pause) et (ended) : mètres remis au silence', () => {
      playTrack(trackA, blobA);
      const audio: HTMLAudioElement = query('audio');

      audio.dispatchEvent(new Event('pause'));
      audio.dispatchEvent(new Event('ended'));

      expect(audioGraphMock.reset).toHaveBeenCalledTimes(2);
    });

    it('affichés seulement si le graphe est branché, avec les niveaux du service', () => {
      playTrack(trackA, blobA);
      expect(query('app-vu-meter')).toBeNull();

      const levels = { left: { level: -12, peak: -6, clip: false }, right: { level: -3, peak: -3, clip: true } };
      audioGraphMock.levels.set(levels);
      audioGraphMock.available.set(true);
      fixture.detectChanges();

      const meter = fixture.debugElement.query(By.directive(VuMeterComponent));
      expect(meter.componentInstance.levels()).toEqual(levels);
      expect(query('.side app-vu-meter + .volume')).not.toBeNull();
    });

    it('spectre : présent seulement si le graphe est branché, animé pendant la lecture seulement', () => {
      playTrack(trackA, blobA);
      expect(query('app-spectrum')).toBeNull();

      audioGraphMock.available.set(true);
      fixture.detectChanges();
      const spectrum = fixture.debugElement.query(By.directive(SpectrumComponent));
      expect(spectrum.componentInstance.active()).toBe(player.playing());

      const audio: HTMLAudioElement = query('audio');
      audio.dispatchEvent(new Event('play'));
      fixture.detectChanges();
      expect(spectrum.componentInstance.active()).toBe(true);

      audio.dispatchEvent(new Event('pause'));
      fixture.detectChanges();
      expect(spectrum.componentInstance.active()).toBe(false);
    });

    it('application fermée : graphe déconnecté', () => {
      fixture.destroy();
      expect(audioGraphMock.disconnect).toHaveBeenCalled();
    });
  });
});


  describe('nouveautés du lecteur global', () => {
    const { createObjectURL, revokeObjectURL } = URL;
    const query = (selector: string) => fixture.nativeElement.querySelector(selector);

    beforeEach(() => {
      URL.createObjectURL = vi.fn(() => 'blob:piste');
      URL.revokeObjectURL = vi.fn();
      waveformMock.computePeaks.mockReturnValue(new Promise(() => undefined));
    });

    afterEach(() => {
      URL.createObjectURL = createObjectURL;
      URL.revokeObjectURL = revokeObjectURL;
    });

    it('aucun morceau : rien n’est affiché', () => {
      expect(query('.player-bar')).toBeNull();
      expect(query('.player-status')).toBeNull();
    });

    it('téléchargement en cours puis erreur : message visible (même sans lecteur), refermable', () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      player.play(trackB);
      fixture.detectChanges();
      expect(query('.player-status [role="status"]')?.textContent).toContain('Téléchargement du morceau');

      httpMock
        .expectOne(`/api/tracks/${trackB.id}/audio`)
        .flush(new Blob(), { status: 404, statusText: 'Not Found' });
      fixture.detectChanges();
      expect(query('.player-status [role="alert"]')?.textContent).toContain('n’est plus accessible');

      query('.player-status button[aria-label="Fermer le message"]').click();
      fixture.detectChanges();
      expect(query('.player-status')).toBeNull();
    });

    it('déconnexion : lecteur arrêté, ObjectURL libérée, téléchargement en cours annulé', () => {
      player.play(trackA);
      httpMock.expectOne(`/api/tracks/${trackA.id}/audio`).flush(new Blob(['a']));
      fixture.detectChanges();
      expect(query('.player-bar')).not.toBeNull();

      token.set(null);
      fixture.detectChanges();
      expect(player.currentTrack()).toBeNull();
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:piste');
      expect(query('.player-bar')).toBeNull();

      // Reconnexion, puis déconnexion pendant un téléchargement : la requête est annulée.
      token.set('nouveau-jeton');
      fixture.detectChanges();
      player.play(trackB);
      const pending = httpMock.expectOne(`/api/tracks/${trackB.id}/audio`);
      token.set(null);
      fixture.detectChanges();
      expect(pending.cancelled).toBe(true);
      expect(player.audioLoading()).toBe(false);
    });

    it('stopIfCurrent : n’arrête que si c’est le morceau en cours', () => {
      player.play(trackA);
      httpMock.expectOne(`/api/tracks/${trackA.id}/audio`).flush(new Blob(['a']));
      player.stopIfCurrent(trackB);
      expect(player.currentTrack()).toBe(trackA);
      player.stopIfCurrent(trackA);
      expect(player.currentTrack()).toBeNull();
    });
  });
});
