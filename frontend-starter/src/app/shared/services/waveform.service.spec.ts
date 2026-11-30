import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WaveformService } from './waveform.service';

/** Faux AudioBuffer : seuls les membres lus par le service sont fournis. */
function fakeBuffer(...channels: number[][]): AudioBuffer {
  return {
    numberOfChannels: channels.length,
    length: channels[0]?.length ?? 0,
    getChannelData: (channel: number) => Float32Array.from(channels[channel]),
  } as unknown as AudioBuffer;
}

/** Faux AudioContext : jsdom n'implémente pas la WebAudio API. */
class FakeAudioContext {
  static instances = 0;
  // Résultat du prochain décodage (remplacé par chaque test).
  static decode = vi.fn<(data: ArrayBuffer) => Promise<AudioBuffer>>();
  // Appelé par AudioContextService quand TestBed détruit l'injecteur entre deux tests.
  readonly close = vi.fn(() => Promise.resolve());

  constructor() {
    FakeAudioContext.instances++;
  }

  decodeAudioData(data: ArrayBuffer): Promise<AudioBuffer> {
    return FakeAudioContext.decode(data);
  }
}

describe('WaveformService', () => {
  let service: WaveformService;
  const blob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'audio/mpeg' });

  beforeEach(() => {
    FakeAudioContext.instances = 0;
    FakeAudioContext.decode.mockReset();
    vi.stubGlobal('AudioContext', FakeAudioContext);
    service = TestBed.inject(WaveformService);
  });

  afterEach(() => vi.unstubAllGlobals());

  it('décode le contenu du Blob (pas de requête HTTP) et renvoie un pic par barre', async () => {
    // Valeurs exactes en Float32 (puissances de 2) : comparaison stricte possible.
    FakeAudioContext.decode.mockResolvedValue(fakeBuffer([0.125, -0.25, 0.5, -1, 0.25, 0.25, 0, -0.5]));

    const peaks = await service.computePeaks(blob, 4);

    // Les octets transmis au décodeur sont bien ceux du Blob.
    const data = FakeAudioContext.decode.mock.calls[0][0];
    expect(Array.from(new Uint8Array(data))).toEqual([1, 2, 3, 4]);
    // Tranches de 2 échantillons : max(|x|) = 0.25, 1, 0.25, 0.5 ; déjà normalisé (pic = 1).
    expect(peaks).toEqual([0.25, 1, 0.25, 0.5]);
  });

  it('normalise par le pic le plus fort et prend le max de tous les canaux', async () => {
    // Canal gauche faible, canal droit plus fort sur la 2e moitié.
    FakeAudioContext.decode.mockResolvedValue(fakeBuffer([0.1, 0.1, 0.1, 0.1], [0, 0, 0.4, 0.2]));

    const peaks = await service.computePeaks(blob, 2);

    expect(peaks[0]).toBeCloseTo(0.25);
    expect(peaks[1]).toBeCloseTo(1);
  });

  it('morceau silencieux ou vide : que des zéros, sans division par zéro', async () => {
    FakeAudioContext.decode.mockResolvedValueOnce(fakeBuffer([0, 0, 0, 0]));
    expect(await service.computePeaks(blob, 2)).toEqual([0, 0]);

    FakeAudioContext.decode.mockResolvedValueOnce(fakeBuffer([]));
    expect(await service.computePeaks(blob, 3)).toEqual([0, 0, 0]);
  });

  it('morceau plus court que le nombre de barres : chaque barre lit au moins un échantillon', async () => {
    FakeAudioContext.decode.mockResolvedValue(fakeBuffer([0.5, 1]));

    const peaks = await service.computePeaks(blob, 4);

    expect(peaks).toHaveLength(4);
    expect(Math.max(...peaks)).toBe(1);
  });

  it('crée un seul AudioContext, au premier décodage seulement (lazy)', async () => {
    FakeAudioContext.decode.mockResolvedValue(fakeBuffer([1]));
    expect(FakeAudioContext.instances).toBe(0);

    await service.computePeaks(blob, 1);
    await service.computePeaks(blob, 1);

    expect(FakeAudioContext.instances).toBe(1);
  });

  it('propage l’échec de decodeAudioData (format non décodable)', async () => {
    FakeAudioContext.decode.mockRejectedValue(new DOMException('Unable to decode', 'EncodingError'));

    await expect(service.computePeaks(blob, 10)).rejects.toThrow('Unable to decode');
  });
});
