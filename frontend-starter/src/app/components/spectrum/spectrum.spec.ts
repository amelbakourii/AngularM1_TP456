import { ComponentFixture, TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioGraphService, SpectrumFrame } from '../../shared/services/audio-graph.service';
import { SpectrumComponent } from './spectrum';

describe('SpectrumComponent', () => {
  let fixture: ComponentFixture<SpectrumComponent>;
  // Fausse boucle d'affichage : les images demandées attendent qu'on les déclenche ; cancel les retire.
  let frames: Map<number, FrameRequestCallback>;
  let nextId: number;
  const frame: SpectrumFrame = { data: new Uint8Array(2048).fill(128), sampleRate: 44_100 };
  const audioGraphMock = { frequencyData: vi.fn<AudioGraphService['frequencyData']>(() => frame) };

  /** Déclenche les images en attente (celles du composant et celles d'Angular). */
  function runFrame(time = 16): void {
    const pending = [...frames.values()];
    frames.clear();
    pending.forEach((callback) => callback(time));
  }

  function setActive(active: boolean): void {
    fixture.componentRef.setInput('active', active);
    fixture.detectChanges();
  }

  function create(reducedMotion = false): void {
    // jsdom n'a pas matchMedia : on simule la préférence système.
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: reducedMotion && query === '(prefers-reduced-motion: reduce)',
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    TestBed.configureTestingModule({
      imports: [SpectrumComponent],
      providers: [{ provide: AudioGraphService, useValue: audioGraphMock }],
    });
    fixture = TestBed.createComponent(SpectrumComponent);
    fixture.detectChanges();
  }

  beforeEach(() => {
    frames = new Map();
    nextId = 0;
    audioGraphMock.frequencyData.mockClear();
    audioGraphMock.frequencyData.mockImplementation(() => frame);
    vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((callback) => {
      frames.set(++nextId, callback);
      return nextId;
    });
    vi.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation((id) => frames.delete(id));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('canvas décoratif (aria-hidden)', () => {
    create();
    expect(fixture.nativeElement.querySelector('canvas').getAttribute('aria-hidden')).toBe('true');
  });

  it('inactif (pas de lecture) : aucune image demandée, le spectre n’est jamais lu', () => {
    create();
    runFrame();
    expect(audioGraphMock.frequencyData).not.toHaveBeenCalled();
  });

  it('lecture : la boucle démarre et se relance à chaque image', () => {
    create();
    setActive(true);

    runFrame(16);
    expect(audioGraphMock.frequencyData).toHaveBeenCalledTimes(1);
    runFrame(32);
    runFrame(48);
    expect(audioGraphMock.frequencyData).toHaveBeenCalledTimes(3);
  });

  it('pause : la boucle s’arrête (image en attente annulée)', () => {
    create();
    setActive(true);
    runFrame();

    setActive(false);
    expect(cancelAnimationFrame).toHaveBeenCalled();
    runFrame();
    runFrame();
    expect(audioGraphMock.frequencyData).toHaveBeenCalledTimes(1);

    // Reprise : une seule boucle, pas deux en parallèle.
    setActive(true);
    runFrame();
    expect(audioGraphMock.frequencyData).toHaveBeenCalledTimes(2);
  });

  it('destruction du composant : la boucle est nettoyée', () => {
    create();
    setActive(true);
    runFrame();

    fixture.destroy();
    runFrame();
    expect(audioGraphMock.frequencyData).toHaveBeenCalledTimes(1);
  });

  it('plus de graphe (piste retirée) : la boucle s’arrête d’elle-même', () => {
    create();
    setActive(true);
    audioGraphMock.frequencyData.mockReturnValue(null);

    runFrame();
    runFrame();
    expect(audioGraphMock.frequencyData).toHaveBeenCalledTimes(1);
  });

  it('prefers-reduced-motion : aucune animation, même pendant la lecture', () => {
    create(true);
    setActive(true);
    runFrame();
    expect(audioGraphMock.frequencyData).not.toHaveBeenCalled();
  });
});
