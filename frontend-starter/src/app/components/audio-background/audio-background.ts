import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { AudioGraphService } from '../../shared/services/audio-graph.service';
import { AudioSettingsService } from '../../shared/services/audio-settings.service';
import { Reaction, SILENT_REACTION, stepReaction } from '../../shared/utils/audio-energy';
import { FRAGMENT_SHADER, VERTEX_SHADER } from './shaders';

/**
 * Le fond est flou par nature : on le calcule à mi-résolution (4 fois moins de pixels),
 * puis le navigateur l'étire. Plafond en pixels pour les très grands écrans (4K).
 */
export const RENDER_SCALE = 0.5;
export const MAX_PIXELS = 600_000;
/** Sans morceau chargé, l'animation de repos tourne à ~30 images/s : deux fois moins de travail. */
export const IDLE_FRAME_MS = 32;
/** Au-delà (onglet en arrière-plan, débogueur), l'écart entre deux images est plafonné. */
const MAX_FRAME_MS = 100;
/** Vitesse de la phase : 1,8 au repos, + jusqu'à 4 avec les médiums, + un à-coup de 3 à chaque coup. */
const BASE_SPEED = 1.8;
const MID_SPEED = 4;
const BEAT_SPEED = 3;

/** pending : pas encore initialisé ; lost : contexte perdu (pilote, mise en veille) en attente de retour. */
type WebGlState = 'pending' | 'ready' | 'lost' | 'unavailable';

type Uniform = 'u_resolution' | 'u_time' | 'u_bass' | 'u_mid' | 'u_treble' | 'u_level' | 'u_beat';
const UNIFORMS: readonly Uniform[] = ['u_resolution', 'u_time', 'u_bass', 'u_mid', 'u_treble', 'u_level', 'u_beat'];

interface Renderer {
  gl: WebGL2RenderingContext;
  program: WebGLProgram;
  uniforms: Record<Uniform, WebGLUniformLocation | null>;
}

/**
 * Fond animé de l'application : nappes de couleur dessinées par un shader WebGL2,
 * qui réagissent à la musique (graves, médiums, aigus lus dans AudioGraphService).
 *
 * Toujours présent derrière la page (même sans morceau : animation de repos). Repli sur un
 * dégradé CSS statique (styles de l'hôte) si WebGL2 est absent, si l'utilisateur désactive
 * le fond, ou en mouvement réduit (une seule image, figée).
 */
@Component({
  selector: 'app-audio-background',
  templateUrl: './audio-background.html',
  styleUrl: './audio-background.css',
  host: {
    'aria-hidden': 'true',
    '[class.live]': 'visible()',
  },
})
export class AudioBackgroundComponent {
  private readonly graph = inject(AudioGraphService);
  private readonly settings = inject(AudioSettingsService);
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');

  readonly webgl = signal<WebGlState>('pending');
  private readonly reducedMotion = signal(false);
  /** Canvas affiché (fondu d'entrée) : sinon on voit le dégradé CSS de repli. */
  readonly visible = computed(() => this.settings.animatedBackground() && this.webgl() === 'ready');

  private renderer: Renderer | null = null;
  private frameId = 0;
  private lastFrame = 0;
  private phase = 0;
  private reaction: Reaction = SILENT_REACTION;

  constructor() {
    const destroyRef = inject(DestroyRef);

    // Seul endroit qui démarre ou arrête la boucle. untracked : start/stop ne créent pas de dépendances.
    effect(() => {
      const visible = this.visible();
      const still = this.reducedMotion();
      untracked(() => {
        this.stop();
        if (!visible) return;
        if (still) {
          // Mouvement réduit : une image fixe, aucune animation.
          this.reaction = SILENT_REACTION;
          this.draw();
        } else {
          this.start();
        }
      });
    });

    // jsdom (tests) n'a pas matchMedia : le composant s'en passe.
    if (typeof matchMedia === 'function') {
      const query = matchMedia('(prefers-reduced-motion: reduce)');
      this.reducedMotion.set(query.matches);
      const onChange = (event: MediaQueryListEvent) => this.reducedMotion.set(event.matches);
      query.addEventListener('change', onChange);
      destroyRef.onDestroy(() => query.removeEventListener('change', onChange));
    }

    // Le canvas n'existe qu'après le premier rendu.
    afterNextRender(() => this.init(destroyRef));
    destroyRef.onDestroy(() => this.destroy());
  }

  private init(destroyRef: DestroyRef): void {
    const canvas = this.canvas().nativeElement;
    // Contexte perdu (pilote graphique réinitialisé, veille) : preventDefault indique qu'on veut
    // le récupérer ; à son retour, tout ce qui vit sur la carte graphique doit être recréé.
    const onLost = (event: Event) => {
      event.preventDefault();
      this.renderer = null;
      this.webgl.set('lost');
      console.warn('[Background] Contexte WebGL perdu, fond statique en attendant');
    };
    const onRestored = () => this.setup(canvas);
    canvas.addEventListener('webglcontextlost', onLost);
    canvas.addEventListener('webglcontextrestored', onRestored);
    const onResize = () => this.resize();
    window.addEventListener('resize', onResize);
    destroyRef.onDestroy(() => {
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
      window.removeEventListener('resize', onResize);
    });
    this.setup(canvas);
  }

  /** Crée le contexte et compile les shaders ; en cas d'échec, repli sur le dégradé CSS. */
  private setup(canvas: HTMLCanvasElement): void {
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      // Un fond décoratif ne doit pas réveiller la carte graphique dédiée d'un portable.
      powerPreference: 'low-power',
    });
    if (!gl) {
      this.webgl.set('unavailable');
      console.info('[Background] WebGL2 indisponible : fond statique');
      return;
    }
    const program = createProgram(gl);
    if (!program) {
      this.webgl.set('unavailable');
      return;
    }
    const uniforms = Object.fromEntries(UNIFORMS.map((name) => [name, gl.getUniformLocation(program, name)]));
    this.renderer = { gl, program, uniforms: uniforms as Renderer['uniforms'] };
    this.resize();
    this.webgl.set('ready');
    console.debug('[Background] Fond animé WebGL2 prêt');
  }

  /** Taille du canvas : taille de la fenêtre × RENDER_SCALE, plafonnée à MAX_PIXELS. */
  private resize(): void {
    const canvas = this.canvas().nativeElement;
    const width = window.innerWidth;
    const height = window.innerHeight;
    const scale = Math.min(RENDER_SCALE, Math.sqrt(MAX_PIXELS / Math.max(1, width * height)));
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    // Changer la taille efface le canvas : sans boucle en cours, on redessine l'image fixe.
    if (!this.frameId && this.visible()) this.draw();
  }

  private start(): void {
    if (this.frameId) return;
    this.lastFrame = 0;
    this.frameId = requestAnimationFrame(this.tick);
  }

  private stop(): void {
    if (this.frameId) cancelAnimationFrame(this.frameId);
    this.frameId = 0;
  }

  /**
   * Une image : énergies lues dans le spectre, lissées, phase avancée, dessin.
   * requestAnimationFrame s'arrête tout seul quand l'onglet est caché : rien ne tourne pour rien.
   */
  private readonly tick = (now: number): void => {
    this.frameId = requestAnimationFrame(this.tick);
    // Aucun morceau branché : animation de repos à ~30 images/s.
    const idle = !this.graph.available();
    if (idle && this.lastFrame && now - this.lastFrame < IDLE_FRAME_MS) return;
    const dt = this.lastFrame ? Math.min(now - this.lastFrame, MAX_FRAME_MS) : 16;
    this.lastFrame = now;

    const frame = idle ? null : this.graph.frequencyData();
    this.reaction = stepReaction(this.reaction, frame?.data ?? null, frame?.sampleRate ?? 0, dt);
    const { energies, beat } = this.reaction;
    this.phase += (dt / 1000) * (BASE_SPEED + MID_SPEED * energies.mid + BEAT_SPEED * beat);
    this.draw();
  };

  private draw(): void {
    const renderer = this.renderer;
    if (!renderer) return;
    const { gl, program, uniforms } = renderer;
    const { width, height } = gl.canvas;
    const { bass, mid, treble, level } = this.reaction.energies;
    gl.viewport(0, 0, width, height);
    gl.useProgram(program);
    gl.uniform2f(uniforms.u_resolution, width, height);
    gl.uniform1f(uniforms.u_time, this.phase);
    gl.uniform1f(uniforms.u_bass, bass);
    gl.uniform1f(uniforms.u_mid, mid);
    gl.uniform1f(uniforms.u_treble, treble);
    gl.uniform1f(uniforms.u_level, level);
    gl.uniform1f(uniforms.u_beat, this.reaction.beat);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** Arrêt de la boucle et libération immédiate de la mémoire graphique (sans attendre le ramasse-miettes). */
  private destroy(): void {
    this.stop();
    const renderer = this.renderer;
    this.renderer = null;
    if (!renderer) return;
    renderer.gl.deleteProgram(renderer.program);
    renderer.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

/** Compile les deux shaders et les relie en un programme ; null (avec le journal d'erreur) en cas d'échec. */
function createProgram(gl: WebGL2RenderingContext): WebGLProgram | null {
  const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
  const fragment = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
  const program = gl.createProgram();
  if (!vertex || !fragment || !program) return null;
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  // Une fois reliés, les shaders ne servent plus : le programme garde le code compilé.
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.warn('[Background] Programme WebGL invalide', gl.getProgramInfoLog(program));
    gl.deleteProgram(program);
    return null;
  }
  return program;
}

function compile(gl: WebGL2RenderingContext, type: GLenum, source: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    console.warn('[Background] Shader invalide', gl.getShaderInfoLog(shader));
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}
