import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { distortionCurve, distortionMakeup, mixGains } from '../utils/effects';
import { EQ_BANDS, presetGains } from '../utils/equalizer';
import { MIN_DB } from '../utils/vu-meter';
import { AudioGraphService, PARAM_TIME_CONSTANT } from './audio-graph.service';
import { AudioContextService } from './audio-context.service';
import { AudioSettingsService } from './audio-settings.service';

/** Faux AudioParam : valeur directe et transitions demandées. */
class FakeParam {
  value = 0;
  readonly setTargetAtTime = vi.fn();
}

/** Faux nœud : mémorise ses connexions (cible et numéro de sortie). */
class FakeNode {
  readonly connections: { target: FakeNode; output: number }[] = [];
  channelCount = 1;
  channelCountMode = 'max';
  channelInterpretation = 'discrete';
  readonly connect = vi.fn((target: FakeNode, output = 0) => {
    this.connections.push({ target, output });
    return target;
  });
  readonly disconnect = vi.fn(() => {
    this.connections.length = 0;
  });
  constructor(readonly kind: string) {}
}

/** Faux analyser : renvoie un signal (ou un spectre) constant choisi par le test. */
class FakeAnalyser extends FakeNode {
  fftSize = 2048;
  smoothingTimeConstant = 0.8;
  minDecibels = -100;
  maxDecibels = -30;
  value = 0;
  byte = 0;
  constructor() {
    super('analyser');
  }
  get frequencyBinCount(): number {
    return this.fftSize / 2;
  }
  getFloatTimeDomainData(buffer: Float32Array): void {
    buffer.fill(this.value);
  }
  getByteFrequencyData(buffer: Uint8Array): void {
    buffer.fill(this.byte);
  }
}

class FakeGain extends FakeNode {
  readonly gain = new FakeParam();
  constructor() {
    super('gain');
  }
}

class FakeDelay extends FakeNode {
  readonly delayTime = new FakeParam();
  constructor(readonly maxDelayTime: number) {
    super('delay');
  }
}

class FakeShaper extends FakeNode {
  curve: Float32Array | null = null;
  oversample = 'none';
  constructor() {
    super('shaper');
  }
}

class FakeBuffer {
  readonly channels: Float32Array[];
  constructor(
    readonly numberOfChannels: number,
    readonly length: number,
    readonly sampleRate: number,
  ) {
    this.channels = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
  }
  getChannelData(channel: number): Float32Array {
    return this.channels[channel];
  }
}

class FakeConvolver extends FakeNode {
  buffer: FakeBuffer | null = null;
  constructor() {
    super('convolver');
  }
}

class FakePanner extends FakeNode {
  readonly pan = new FakeParam();
  constructor() {
    super('panner');
  }
}

/** Faux filtre : sa réponse vaut 1 + gain / 10 à toutes les fréquences (facile à combiner à la main). */
class FakeFilter extends FakeNode {
  type = 'lowpass';
  readonly frequency = new FakeParam();
  readonly Q = new FakeParam();
  readonly gain = new FakeParam();
  constructor() {
    super('filter');
  }
  getFrequencyResponse(_frequencies: Float32Array, magnitude: Float32Array): void {
    magnitude.fill(1 + this.gain.value / 10);
  }
}

/** Faux AudioContext : jsdom n'implémente pas la WebAudio API. */
class FakeAudioContext {
  state: AudioContextState = 'suspended';
  currentTime = 12.5;
  readonly sampleRate = 48_000;
  readonly destination = new FakeNode('destination');
  readonly resume = vi.fn(() => Promise.resolve());
  readonly createMediaElementSource = vi.fn(() => new FakeNode('source'));
  readonly gains: FakeGain[] = [];
  readonly createGain = vi.fn(() => {
    const gain = new FakeGain();
    this.gains.push(gain);
    return gain;
  });
  readonly createDelay = vi.fn((max: number) => new FakeDelay(max));
  readonly createWaveShaper = vi.fn(() => new FakeShaper());
  readonly createConvolver = vi.fn(() => new FakeConvolver());
  readonly createBuffer = vi.fn((channels: number, length: number, rate: number) => new FakeBuffer(channels, length, rate));
  readonly createChannelSplitter = vi.fn(() => new FakeNode('splitter'));
  readonly createStereoPanner = vi.fn(() => new FakePanner());
  readonly filters: FakeFilter[] = [];
  readonly createBiquadFilter = vi.fn(() => {
    const filter = new FakeFilter();
    this.filters.push(filter);
    return filter;
  });
  readonly analysers: FakeAnalyser[] = [];
  readonly createAnalyser = vi.fn(() => {
    const analyser = new FakeAnalyser();
    this.analysers.push(analyser);
    return analyser;
  });
}

describe('AudioGraphService', () => {
  let service: AudioGraphService;
  let settings: AudioSettingsService;
  let context: FakeAudioContext;
  const audio = () => document.createElement('audio');
  const source = () => context.createMediaElementSource.mock.results[0].value as FakeNode;
  const panner = () => context.createStereoPanner.mock.results[0].value as FakePanner;
  /** Filtres de l'égaliseur (les 9 premiers créés ; puis le filtre d'effet, puis les filtres de mesure). */
  const audioFilters = () => context.filters.slice(0, EQ_BANDS.length);
  const fxFilter = () => context.filters[EQ_BANDS.length];
  const shaper = () => context.createWaveShaper.mock.results[0].value as FakeShaper;
  const delay = () => context.createDelay.mock.results[0].value as FakeDelay;
  const convolver = () => context.createConvolver.mock.results[0].value as FakeConvolver;
  const targets = (node: FakeNode) => node.connections.map((c) => c.target);
  /** Nœud upmix des VU-mètres : le seul gain forcé en stéréo « speakers ». */
  const upmix = () => context.gains.find((g) => g.channelInterpretation === 'speakers')!;
  /** Boucle de feedback : le gain que le delay alimente et qui le réalimente. */
  const feedback = () => context.gains.find((g) => targets(g).includes(delay()))!;
  /** Étage dry/wet d'un traitement, retrouvé par le câblage : traitement → wet → sortie ← dry. */
  const stageOf = (processor: FakeNode) => {
    const wet = targets(processor).find((t) => t instanceof FakeGain && t !== feedback()) as FakeGain;
    const output = targets(wet)[0] as FakeGain;
    const dry = context.gains.find((g) => g !== wet && targets(g).includes(output))!;
    return { dry, wet, output };
  };

  beforeEach(() => {
    localStorage.clear();
    context = new FakeAudioContext();
    TestBed.configureTestingModule({
      providers: [{ provide: AudioContextService, useValue: { get: () => context } }],
    });
    service = TestBed.inject(AudioGraphService);
    settings = TestBed.inject(AudioSettingsService);
    vi.spyOn(console, 'debug').mockImplementation(() => undefined);
  });

  afterEach(() => vi.restoreAllMocks());

  describe('construction', () => {
    it('source → panner → 9 filtres en série → destination, VU-mètres et spectre', () => {
      expect(service.connect(audio())).toBe(true);

      const filters = audioFilters();
      const splitter = context.createChannelSplitter.mock.results[0].value as FakeNode;
      const [left, right, spectrum] = context.analysers;
      const reverb = stageOf(convolver());

      expect(source().connections.map((c) => c.target)).toEqual([panner()]);
      expect(panner().connections.map((c) => c.target)).toEqual([filters[0]]);
      for (let i = 1; i < filters.length; i++) {
        expect(filters[i - 1].connections.map((c) => c.target)).toEqual([filters[i]]);
      }
      // L'égaliseur alimente les effets ; la sortie du dernier effet alimente le son ET les mesures.
      expect(targets(filters.at(-1)!)).toEqual([stageOf(fxFilter()).dry, fxFilter()]);
      expect(targets(reverb.output)).toEqual([context.destination, upmix(), spectrum]);
      expect(targets(upmix())).toEqual([splitter]);
      expect(splitter.connections).toEqual([
        { target: left, output: 0 },
        { target: right, output: 1 },
      ]);
      expect(spectrum.connections).toEqual([]);
      expect(service.available()).toBe(true);
    });

    it('filtres : plateau grave, cloches (Q ≈ 1,41), plateau aigu, aux fréquences des bandes', () => {
      service.connect(audio());
      const filters = audioFilters();
      expect(filters.map((f) => f.type)).toEqual(EQ_BANDS.map((b) => b.type));
      expect(filters.map((f) => f.frequency.value)).toEqual(EQ_BANDS.map((b) => b.frequency));
      expect(filters[3].Q.value).toBeCloseTo(Math.SQRT2);
    });

    it('réglages existants appliqués directement au branchement (pas de rampe au début du morceau)', () => {
      settings.setBalance(-0.3);
      settings.applyPreset('bass');

      service.connect(audio());

      expect(panner().pan.value).toBe(-0.3);
      expect(audioFilters().map((f) => f.gain.value)).toEqual(presetGains('bass'));
      expect(panner().pan.setTargetAtTime).not.toHaveBeenCalled();
    });

    it('analysers : VU-mètres 2048 ; spectre 4096, lissage 0,7, plage -90 / -20 dB', () => {
      service.connect(audio());
      const [left, right, spectrum] = context.analysers;
      expect([left.fftSize, right.fftSize]).toEqual([2048, 2048]);
      expect(spectrum.fftSize).toBe(4096);
      expect(spectrum.smoothingTimeConstant).toBe(0.7);
      expect([spectrum.minDecibels, spectrum.maxDecibels]).toEqual([-90, -20]);
    });

    it('mono : le nœud upmix force 2 canaux en mode « speakers »', () => {
      service.connect(audio());
      expect([upmix().channelCount, upmix().channelCountMode, upmix().channelInterpretation]).toEqual([
        2,
        'explicit',
        'speakers',
      ]);
    });

    it('createMediaElementSource une seule fois par élément, même après une déconnexion', () => {
      const element = audio();
      service.connect(element);
      service.connect(element);
      service.disconnect();
      service.connect(element);

      expect(context.createMediaElementSource).toHaveBeenCalledTimes(1);
      expect(source().connections.map((c) => c.target)).toEqual([context.createStereoPanner.mock.results[1].value]);
    });

    it('nouvel élément <audio> : l’ancien graphe est déconnecté', () => {
      service.connect(audio());
      const oldFilters = audioFilters();
      service.connect(audio());
      expect(oldFilters.every((f) => f.disconnect.mock.calls.length > 0)).toBe(true);
      expect(panner().disconnect).toHaveBeenCalled();
    });
  });

  describe('réglages en direct (setTargetAtTime, pas de clic)', () => {
    beforeEach(() => {
      service.connect(audio());
      TestBed.tick();
      panner().pan.setTargetAtTime.mockClear();
      for (const filter of audioFilters()) filter.gain.setTargetAtTime.mockClear();
    });

    it('balance : transition vers la nouvelle valeur depuis l’instant présent', () => {
      settings.setBalance(0.5);
      TestBed.tick();
      expect(panner().pan.setTargetAtTime).toHaveBeenCalledWith(0.5, 12.5, PARAM_TIME_CONSTANT);
      // Jamais d'affectation directe pendant la lecture.
      expect(panner().pan.value).toBe(0);
    });

    it('gain d’une bande et preset : transition sur chaque filtre', () => {
      settings.setGain(4, 6);
      TestBed.tick();
      expect(audioFilters()[4].gain.setTargetAtTime).toHaveBeenLastCalledWith(6, 12.5, PARAM_TIME_CONSTANT);

      settings.applyPreset('treble');
      TestBed.tick();
      const targets = audioFilters().map((f) => f.gain.setTargetAtTime.mock.lastCall?.[0]);
      expect(targets).toEqual(presetGains('treble'));
    });

    it('bypass : gains ramenés à 0 dB (balance inchangée), puis rétablis', () => {
      settings.applyPreset('bass');
      settings.setBalance(-0.2);
      settings.setBypass(true);
      TestBed.tick();
      expect(audioFilters().map((f) => f.gain.setTargetAtTime.mock.lastCall?.[0])).toEqual(presetGains('flat'));
      expect(panner().pan.setTargetAtTime).toHaveBeenLastCalledWith(-0.2, 12.5, PARAM_TIME_CONSTANT);

      settings.setBypass(false);
      TestBed.tick();
      expect(audioFilters().map((f) => f.gain.setTargetAtTime.mock.lastCall?.[0])).toEqual(presetGains('bass'));
    });
  });

  describe('effets', () => {
    it('chaîne : filtre → distorsion → delay → reverb, chacun en dry/wet, boucle de feedback sur le delay', () => {
      service.connect(audio());
      const stages = [fxFilter(), shaper(), delay(), convolver()].map(stageOf);
      // Chaque étage reçoit la sortie du précédent sur ses deux voies.
      expect(targets(stages[0].output)).toEqual([stages[1].dry, shaper()]);
      expect(targets(stages[1].output)).toEqual([stages[2].dry, delay()]);
      expect(targets(stages[2].output)).toEqual([stages[3].dry, convolver()]);
      for (const stage of stages) expect(targets(stage.dry)).toEqual([stage.output]);
      // Delay ↔ feedback : la boucle contient bien un DelayNode (obligatoire dans la WebAudio API).
      expect(targets(delay())).toContain(feedback());
      expect(targets(feedback())).toEqual([delay()]);
      expect(delay().maxDelayTime).toBeGreaterThanOrEqual(1);
      expect(shaper().oversample).toBe('4x');
    });

    it('par défaut : tous éteints (dry 1, wet 0), aucune réponse impulsionnelle calculée', () => {
      service.connect(audio());
      for (const processor of [fxFilter(), shaper(), delay(), convolver()]) {
        const { dry, wet } = stageOf(processor);
        expect([dry.gain.value, wet.gain.value]).toEqual([1, 0]);
      }
      expect(context.createBuffer).not.toHaveBeenCalled();
      expect(convolver().buffer).toBeNull();
    });

    it('effets allumés avant le branchement : valeurs affectées directement', () => {
      settings.setEffect('filter', { enabled: true, type: 'highpass', cutoff: 500, resonance: 4 });
      settings.setEffect('distortion', { enabled: true, drive: 0.8, mix: 1 });
      settings.setEffect('delay', { enabled: true, time: 0.5, feedback: 0.6 });
      settings.setEffect('reverb', { enabled: true, duration: 2 });

      service.connect(audio());

      expect([fxFilter().type, fxFilter().frequency.value, fxFilter().Q.value]).toEqual(['highpass', 500, 4]);
      expect([stageOf(fxFilter()).dry.gain.value, stageOf(fxFilter()).wet.gain.value]).toEqual([0, 1]);
      expect(Array.from(shaper().curve!)).toEqual(Array.from(distortionCurve(0.8)));
      // Voie distordue compensée : même volume perçu qu'avant la distorsion.
      expect(stageOf(shaper()).wet.gain.value).toBeCloseTo(distortionMakeup(0.8), 10);
      expect([delay().delayTime.value, feedback().gain.value]).toEqual([0.5, 0.6]);
      // Réponse impulsionnelle stéréo de 2 s à 48 kHz.
      expect(convolver().buffer?.numberOfChannels).toBe(2);
      expect(convolver().buffer?.length).toBe(96_000);
      expect(convolver().buffer?.getChannelData(0).some((v) => v !== 0)).toBe(true);
    });

    it('en direct : allumer le delay et changer son temps passent par des rampes (pas de clic)', () => {
      service.connect(audio());
      TestBed.tick();
      const stage = stageOf(delay());

      settings.setEffect('delay', { enabled: true, time: 0.25, mix: 0.5 });
      TestBed.tick();

      const { dry, wet } = mixGains(true, 0.5);
      expect(stage.dry.gain.setTargetAtTime).toHaveBeenLastCalledWith(dry, 12.5, PARAM_TIME_CONSTANT);
      expect(stage.wet.gain.setTargetAtTime).toHaveBeenLastCalledWith(wet, 12.5, PARAM_TIME_CONSTANT);
      expect(delay().delayTime.setTargetAtTime).toHaveBeenLastCalledWith(0.25, 12.5, PARAM_TIME_CONSTANT);
      // Valeurs du branchement inchangées : aucune affectation directe pendant la lecture.
      expect([stage.dry.gain.value, stage.wet.gain.value]).toEqual([1, 0]);
    });

    it('feedback borné à 0,9 même si l’on demande plus : les échos finissent par s’éteindre', () => {
      service.connect(audio());
      settings.setEffect('delay', { enabled: true, feedback: 1.2 });
      TestBed.tick();
      expect(feedback().gain.setTargetAtTime).toHaveBeenLastCalledWith(0.9, 12.5, PARAM_TIME_CONSTANT);
    });

    it('calculs coûteux seulement si nécessaire : courbe si le drive change, reverb si la durée change', () => {
      service.connect(audio());
      const firstCurve = shaper().curve;
      settings.setEffect('distortion', { mix: 0.5 });
      TestBed.tick();
      expect(shaper().curve).toBe(firstCurve);
      settings.setEffect('distortion', { drive: 0.9 });
      TestBed.tick();
      expect(shaper().curve).not.toBe(firstCurve);

      // Reverb éteinte : durée changée sans calcul.
      settings.setEffect('reverb', { duration: 3 });
      TestBed.tick();
      expect(context.createBuffer).not.toHaveBeenCalled();
      settings.setEffect('reverb', { enabled: true });
      TestBed.tick();
      settings.setEffect('reverb', { mix: 0.6 });
      TestBed.tick();
      expect(context.createBuffer).toHaveBeenCalledTimes(1);
      settings.setEffect('reverb', { duration: 4 });
      TestBed.tick();
      expect(context.createBuffer).toHaveBeenCalledTimes(2);
      expect(convolver().buffer?.length).toBe(4 * 48_000);
    });

    it('disconnect : les nœuds d’effets sont aussi déconnectés', () => {
      service.connect(audio());
      const stage = stageOf(convolver());
      // Nœuds retrouvés avant : une fois déconnectés, le câblage ne permet plus de les identifier.
      const nodes = [fxFilter(), shaper(), delay(), feedback(), convolver(), stage.dry, stage.wet, stage.output];
      service.disconnect();
      for (const node of nodes) expect(node.disconnect).toHaveBeenCalled();
    });
  });

  describe('courbe de réponse', () => {
    it('getFrequencyResponse sur chaque filtre, réponses combinées en dB', () => {
      const frequencies = new Float32Array([100, 1000]);
      const gains = [10, 0, 0, 0, 0, 0, 0, 0, 0];
      // Faux filtres : amplitude 1 + gain/10 → ×2 sur la 1re bande, ×1 ailleurs → +6,02 dB.
      const response = service.frequencyResponse(frequencies, gains);
      expect(response).toHaveLength(2);
      expect(response![0]).toBeCloseTo(6.02, 2);
    });

    it('filtres de mesure séparés du son : la courbe ne touche pas aux filtres audio', () => {
      service.connect(audio());
      service.frequencyResponse(new Float32Array([100]), presetGains('bass'));
      // 9 filtres d'égaliseur + 1 filtre d'effet + 9 filtres de mesure.
      expect(context.filters).toHaveLength(EQ_BANDS.length * 2 + 1);
      expect(audioFilters().every((f) => f.gain.value === 0)).toBe(true);
      const measure = context.filters.slice(EQ_BANDS.length + 1);
      expect(measure.every((f) => f.connect.mock.calls.length === 0)).toBe(true);
    });

    it('WebAudio indisponible : null', () => {
      context.createBiquadFilter.mockImplementation(() => {
        throw new Error('Not supported');
      });
      expect(service.frequencyResponse(new Float32Array([100]), presetGains('flat'))).toBeNull();
    });
  });

  describe('mesures', () => {
    it('update : niveaux RMS par canal, en dB', () => {
      service.connect(audio());
      const [left, right] = context.analysers;
      left.value = 0.5;
      right.value = 0;

      service.update(1000);
      for (let t = 1100; t <= 3000; t += 100) service.update(t);

      expect(service.levels().left.level).toBeCloseTo(-6.02, 1);
      expect(service.levels().right.level).toBe(MIN_DB);
    });

    it('frequencyData : tampon réutilisé (2048 bandes) et fréquence du contexte ; null sans graphe', () => {
      expect(service.frequencyData()).toBeNull();
      service.connect(audio());
      context.analysers[2].byte = 200;
      const first = service.frequencyData();
      expect(first?.data).toHaveLength(2048);
      expect(first?.data[0]).toBe(200);
      expect(first?.sampleRate).toBe(48_000);
      expect(service.frequencyData()).toBe(first);
    });
  });

  it('disconnect : tous les nœuds déconnectés, réglages conservés', () => {
    settings.setBalance(0.4);
    service.connect(audio());
    context.analysers[0].value = 1;
    service.update(1000);

    service.disconnect();

    expect(source().disconnect).toHaveBeenCalled();
    expect(panner().disconnect).toHaveBeenCalled();
    for (const filter of audioFilters()) expect(filter.disconnect).toHaveBeenCalled();
    for (const analyser of context.analysers) expect(analyser.disconnect).toHaveBeenCalled();
    expect(service.available()).toBe(false);
    expect(service.levels().left.level).toBe(MIN_DB);
    expect(settings.balance()).toBe(0.4);
  });

  it('resume : reprend un contexte suspendu (politique d’autoplay), pas un contexte actif', () => {
    service.resume();
    expect(context.resume).toHaveBeenCalledTimes(1);
    context.state = 'running';
    service.resume();
    expect(context.resume).toHaveBeenCalledTimes(1);
  });

  it('WebAudio indisponible : connect renvoie false, aucun plantage', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    context.createMediaElementSource.mockImplementation(() => {
      throw new DOMException('Not supported', 'NotSupportedError');
    });
    expect(service.connect(audio())).toBe(false);
    expect(service.available()).toBe(false);
    expect(() => service.resume()).not.toThrow();
  });

  it('chaîne impossible après la création de la source : son relié directement aux haut-parleurs', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    context.createStereoPanner.mockImplementation(() => {
      throw new DOMException('Not supported', 'NotSupportedError');
    });
    expect(service.connect(audio())).toBe(false);
    expect(source().connections.map((c) => c.target)).toEqual([context.destination]);
    expect(service.available()).toBe(false);
  });
});
