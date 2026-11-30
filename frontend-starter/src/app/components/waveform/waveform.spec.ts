import { ComponentFixture, TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WaveformComponent } from './waveform';

/** Faux ResizeObserver : le test déclenche lui-même le redimensionnement. */
class FakeResizeObserver {
  static callback: ResizeObserverCallback | null = null;
  readonly disconnect = vi.fn();
  constructor(callback: ResizeObserverCallback) {
    FakeResizeObserver.callback = callback;
  }
  observe(): void {}
}

/** Faux contexte 2D : mémorise la couleur de chaque barre dessinée. */
function fakeContext() {
  const filled: string[] = [];
  const context = {
    fillStyle: '',
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    beginPath: vi.fn(),
    roundRect: vi.fn(),
    fill: vi.fn(() => filled.push(context.fillStyle)),
  };
  return { context, filled };
}

describe('WaveformComponent', () => {
  let fixture: ComponentFixture<WaveformComponent>;
  let component: WaveformComponent;
  let host: HTMLElement;
  let seeks: number[];

  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    fixture = TestBed.createComponent(WaveformComponent);
    component = fixture.componentInstance;
    host = fixture.nativeElement;
    fixture.componentRef.setInput('peaks', [0.2, 1, 0.5, 0.3, 0.8, 0.1, 0.4, 0.9, 0.6, 0.7]);
    fixture.componentRef.setInput('duration', 225);
    fixture.componentRef.setInput('progress', 83 / 225);
    seeks = [];
    component.seek.subscribe((ratio) => seeks.push(ratio));
    fixture.detectChanges();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('expose un slider accessible : valeurs en secondes et texte « 1:23 sur 3:45 »', () => {
    expect(host.getAttribute('role')).toBe('slider');
    expect(host.getAttribute('tabindex')).toBe('0');
    expect(host.getAttribute('aria-valuemin')).toBe('0');
    expect(host.getAttribute('aria-valuemax')).toBe('225');
    expect(host.getAttribute('aria-valuenow')).toBe('83');
    expect(host.getAttribute('aria-valuetext')).toBe('1:23 sur 3:45');
    expect(host.querySelector('canvas')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('flèches droite/gauche : ±5 s ; Début/Fin : bornes du morceau', () => {
    const press = (key: string) => {
      const event = new KeyboardEvent('keydown', { key, cancelable: true });
      host.dispatchEvent(event);
      return event;
    };

    expect(press('ArrowRight').defaultPrevented).toBe(true);
    press('ArrowLeft');
    press('Home');
    press('End');
    // Touche sans rôle : ni seek, ni preventDefault (Tab doit continuer à fonctionner).
    expect(press('Tab').defaultPrevented).toBe(false);

    expect(seeks.map((ratio) => Math.round(ratio * 225))).toEqual([88, 78, 0, 225]);
  });

  it('clic puis glisser : émet la position sous le pointeur, bornée à 0..1', () => {
    vi.spyOn(host, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 0, 200, 32));
    const pointer = (clientX: number) => ({ button: 0, clientX, pointerId: 1 }) as PointerEvent;

    component.onPointerDown(pointer(150));
    component.onPointerMove(pointer(250));
    component.onPointerMove(pointer(400));
    component.onPointerUp(pointer(400));
    // Après relâchement : simple survol, plus de seek.
    component.onPointerMove(pointer(120));

    expect(seeks).toEqual([0.25, 0.75, 1]);
    expect(component.hoverRatio()).toBe(0.1);
  });

  it('clic droit : aucun déplacement', () => {
    component.onPointerDown({ button: 2, clientX: 0, pointerId: 1 } as PointerEvent);
    expect(seeks).toEqual([]);
  });

  it('dessine une barre par pic, jouées en couleur accent puis restantes', () => {
    const { context, filled } = fakeContext();
    const canvas = host.querySelector('canvas') as HTMLCanvasElement;
    vi.spyOn(canvas, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D);
    fixture.componentRef.setInput('progress', 0.5);
    fixture.detectChanges();

    // 30 px de large → 10 barres de 3 px ; écran « Retina » (devicePixelRatio = 2).
    vi.stubGlobal('devicePixelRatio', 2);
    FakeResizeObserver.callback?.(
      [{ contentRect: { width: 30, height: 32 } } as ResizeObserverEntry],
      {} as ResizeObserver,
    );

    expect(canvas.width).toBe(60);
    expect(canvas.height).toBe(64);
    expect(context.setTransform).toHaveBeenCalledWith(2, 0, 0, 2, 0, 0);
    expect(filled).toHaveLength(10);
    // Centre de la forme d'onde à 15 px : 5 barres d'une couleur (jouées), 5 d'une autre (restantes).
    expect(filled.slice(0, 5).every((color) => color === filled[0])).toBe(true);
    expect(filled.slice(5).every((color) => color !== filled[0])).toBe(true);
  });
});
