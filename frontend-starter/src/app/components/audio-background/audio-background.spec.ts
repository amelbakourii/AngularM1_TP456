import { ComponentFixture, TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioGraphService, SpectrumFrame } from '../../shared/services/audio-graph.service';
import { AudioSettingsService } from '../../shared/services/audio-settings.service';
import { AudioBackgroundComponent, IDLE_FRAME_MS, MAX_PIXELS, RENDER_SCALE } from './audio-background';

/**
 * Faux contexte WebGL2 (jsdom n'a pas de carte graphique) : chaque méthode est un espion,
 * les vérifications de compilation réussissent, et les uniforms envoyés sont mémorisés par nom.
 */
function fakeGl(canvas: HTMLCanvasElement) {
  const uniforms: Record<string, number[]> = {};
  const loseContext = vi.fn();
  const base = {
    canvas,
    TRIANGLES: 4,
    VERTEX_SHADER: 1,
    FRAGMENT_SHADER: 2,
    getShaderParameter: vi.fn(() => true),
    getProgramParameter: vi.fn(() => true),
    getUniformLocation: vi.fn((_program: unknown, name: string) => name),
    uniform1f: vi.fn((name: string, value: number) => (uniforms[name] = [value])),
    uniform2f: vi.fn((name: string, x: number, y: number) => (uniforms[name] = [x, y])),
    getExtension: vi.fn(() => ({ loseContext })),
  };
  // Toute autre méthode (createShader, drawArrays…) : espion qui renvoie un objet factice.
  const gl = new Proxy(base as Record<string, unknown>, {
    get: (target, key: string) => (target[key] ??= vi.fn(() => ({}))),
  });
  return { gl, uniforms, loseContext, call: (name: string) => gl[name] as ReturnType<typeof vi.fn> };
}

describe('AudioBackgroundComponent', () => {
  let fixture: ComponentFixture<AudioBackgroundComponent>;
  let settings: AudioSettingsService;
  let frames: Map<number, FrameRequestCallback>;
  let nextId: number;
  let fake: ReturnType<typeof fakeGl> | null;
  // Spectre fort dans les graves (20-150 Hz), silencieux ailleurs.
  const loudBass: SpectrumFrame = {
    data: new Uint8Array(2048).map((_, i) => (i > 0 && i < 13 ? 255 : 0)),
    sampleRate: 48_000,
  };
  const graphMock = {
    available: vi.fn(() => true),
    frequencyData: vi.fn<AudioGraphService['frequencyData']>(() => loudBass),
  };

  const host = () => fixture.nativeElement as HTMLElement;
  const canvas = () => host().querySelector('canvas')!;

  /** Déclenche les images en attente (celles du composant et celles d'Angular). */
  function runFrame(time: number): void {
    const pending = [...frames.values()];
    frames.clear();
    pending.forEach((callback) => callback(time));
  }

  async function create({ webgl = true, reducedMotion = false, shaderCompiles = true } = {}): Promise<void> {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: reducedMotion && query === '(prefers-reduced-motion: reduce)',
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
      if (!webgl) return null;
      fake = fakeGl(this);
      if (!shaderCompiles) fake.call('getShaderParameter').mockReturnValue(false);
      return fake.gl as unknown as RenderingContext;
    });
    TestBed.configureTestingModule({ providers: [{ provide: AudioGraphService, useValue: graphMock }] });
    settings = TestBed.inject(AudioSettingsService);
    fixture = TestBed.createComponent(AudioBackgroundComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  beforeEach(() => {
    localStorage.clear();
    fake = null;
    frames = new Map();
    nextId = 0;
    graphMock.available.mockReturnValue(true);
    graphMock.frequencyData.mockClear();
    vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((callback) => {
      frames.set(++nextId, callback);
      return nextId;
    });
    vi.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation((id) => frames.delete(id));
    vi.spyOn(console, 'debug').mockImplementation(() => undefined);
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('décoratif : aria-hidden, contexte WebGL2 basse consommation', async () => {
    await create();
    expect(host().getAttribute('aria-hidden')).toBe('true');
    expect(HTMLCanvasElement.prototype.getContext).toHaveBeenCalledWith(
      'webgl2',
      expect.objectContaining({ powerPreference: 'low-power', antialias: false }),
    );
  });

  it('WebGL2 indisponible : repli sur le dégradé CSS, aucune boucle, aucune erreur', async () => {
    await create({ webgl: false });
    expect(fixture.componentInstance.webgl()).toBe('unavailable');
    expect(host().classList).not.toContain('live');
    runFrame(16);
    expect(graphMock.frequencyData).not.toHaveBeenCalled();
  });

  it('shader invalide : repli aussi (journal d’erreur dans la console)', async () => {
    await create({ shaderCompiles: false });
    expect(fixture.componentInstance.webgl()).toBe('unavailable');
    expect(host().classList).not.toContain('live');
    expect(console.warn).toHaveBeenCalledWith('[Background] Shader invalide', expect.anything());
  });

  it('canvas à mi-résolution, plafonné en nombre de pixels', async () => {
    await create();
    // jsdom : fenêtre de 1024 × 768 → 512 × 384 (sous le plafond).
    expect([canvas().width, canvas().height]).toEqual([1024 * RENDER_SCALE, 768 * RENDER_SCALE]);
    expect(canvas().width * canvas().height).toBeLessThanOrEqual(MAX_PIXELS);
  });

  it('boucle : graves forts → uniform u_bass qui monte, phase qui avance ; triangle dessiné', async () => {
    await create();
    expect(host().classList).toContain('live');
    runFrame(1000);
    runFrame(1016);
    runFrame(1100);

    expect(fake!.uniforms['u_bass'][0]).toBeGreaterThan(0.5);
    expect(fake!.uniforms['u_treble'][0]).toBe(0);
    expect(fake!.uniforms['u_time'][0]).toBeGreaterThan(0);
    expect(fake!.uniforms['u_resolution']).toEqual([512, 384]);
    expect(fake!.call('drawArrays')).toHaveBeenLastCalledWith(4, 0, 3);
  });

  it('coup de grosse caisse → u_beat à 1 ; graves qui restent stables → u_beat retombe, u_bass reste haut', async () => {
    await create();
    runFrame(1000);
    expect(fake!.uniforms['u_beat'][0]).toBe(1);
    // 4 s de graves constants (images de 100 ms) : la moyenne a rattrapé le niveau.
    for (let t = 1100; t <= 5000; t += 100) runFrame(t);
    expect(fake!.uniforms['u_beat'][0]).toBeLessThan(0.05);
    expect(fake!.uniforms['u_bass'][0]).toBeGreaterThan(0.6);
  });

  it('sans morceau branché : animation de repos à ~30 images/s, sans lire le spectre', async () => {
    graphMock.available.mockReturnValue(false);
    await create();
    runFrame(1000);
    const draws = fake!.call('drawArrays').mock.calls.length;
    runFrame(1000 + IDLE_FRAME_MS / 2);
    expect(fake!.call('drawArrays').mock.calls.length).toBe(draws);
    runFrame(1000 + IDLE_FRAME_MS);
    expect(fake!.call('drawArrays').mock.calls.length).toBe(draws + 1);
    expect(graphMock.frequencyData).not.toHaveBeenCalled();
  });

  it('fond désactivé dans les réglages : boucle arrêtée, dégradé statique ; réactivé : reprend', async () => {
    await create();
    settings.setAnimatedBackground(false);
    fixture.detectChanges();
    expect(host().classList).not.toContain('live');
    const draws = fake!.call('drawArrays').mock.calls.length;
    runFrame(2000);
    expect(fake!.call('drawArrays').mock.calls.length).toBe(draws);

    settings.setAnimatedBackground(true);
    fixture.detectChanges();
    runFrame(3000);
    expect(fake!.call('drawArrays').mock.calls.length).toBe(draws + 1);
  });

  it('mouvement réduit : une seule image fixe, pas de boucle', async () => {
    await create({ reducedMotion: true });
    expect(host().classList).toContain('live');
    const draws = fake!.call('drawArrays').mock.calls.length;
    expect(draws).toBeGreaterThan(0);
    runFrame(1000);
    runFrame(2000);
    expect(fake!.call('drawArrays').mock.calls.length).toBe(draws);
    expect(fake!.uniforms['u_bass'][0]).toBe(0);
  });

  it('contexte perdu : boucle arrêtée ; rétabli : programme recréé, animation relancée', async () => {
    await create();
    const lost = new Event('webglcontextlost', { cancelable: true });
    canvas().dispatchEvent(lost);
    fixture.detectChanges();
    expect(lost.defaultPrevented).toBe(true);
    expect(fixture.componentInstance.webgl()).toBe('lost');
    expect(host().classList).not.toContain('live');

    canvas().dispatchEvent(new Event('webglcontextrestored'));
    fixture.detectChanges();
    expect(fixture.componentInstance.webgl()).toBe('ready');
    runFrame(5000);
    expect(fake!.call('drawArrays')).toHaveBeenCalled();
  });

  it('destruction : boucle arrêtée, programme supprimé, mémoire graphique libérée', async () => {
    await create();
    const current = fake!;
    fixture.destroy();
    expect(current.call('deleteProgram')).toHaveBeenCalled();
    expect(current.loseContext).toHaveBeenCalled();
    const draws = current.call('drawArrays').mock.calls.length;
    runFrame(9000);
    expect(current.call('drawArrays').mock.calls.length).toBe(draws);
  });
});
