import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioGraphService } from './audio-graph.service';
import { AudioContextService } from './audio-context.service';
import { WaveformService } from './waveform.service';

/** Faux AudioContext : jsdom n'implémente pas la WebAudio API. */
class FakeAudioContext {
  static instances = 0;
  readonly close = vi.fn(() => Promise.resolve());
  constructor() {
    FakeAudioContext.instances++;
  }
}

describe('AudioContextService', () => {
  let service: AudioContextService;

  beforeEach(() => {
    FakeAudioContext.instances = 0;
    vi.stubGlobal('AudioContext', FakeAudioContext);
    service = TestBed.inject(AudioContextService);
  });

  afterEach(() => vi.unstubAllGlobals());

  it('crée le contexte au premier appel seulement (lazy), puis renvoie toujours le même', () => {
    // Les deux services WebAudio sont injectables sans créer de contexte.
    TestBed.inject(WaveformService);
    TestBed.inject(AudioGraphService);
    expect(FakeAudioContext.instances).toBe(0);

    const first = service.get();

    expect(service.get()).toBe(first);
    expect(FakeAudioContext.instances).toBe(1);
  });

  it('ferme le contexte à la destruction', () => {
    const context = service.get() as unknown as FakeAudioContext;

    service.ngOnDestroy();

    expect(context.close).toHaveBeenCalledTimes(1);
  });
});
