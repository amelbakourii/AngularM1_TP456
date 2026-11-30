import { effect, inject, Injectable, OnDestroy, signal, untracked } from '@angular/core';
import {
  distortionCurve,
  distortionMakeup,
  EffectsSettings,
  impulseResponse,
  mixGains,
} from '../utils/effects';
import { combineResponses, EQ_BANDS, EQ_Q } from '../utils/equalizer';
import {
  MeterState,
  SILENT_LEVELS,
  SILENT_METER,
  stepMeter,
  toChannelLevel,
  VuLevels,
} from '../utils/vu-meter';
import { AudioContextService } from './audio-context.service';
import { AudioSettingsService } from './audio-settings.service';

/** Taille de la fenêtre analysée : 2048 échantillons ≈ 46 ms à 44,1 kHz. */
const FFT_SIZE = 2048;
/** Au-delà (onglet en arrière-plan, pause du débogueur), l'écart entre deux images est plafonné. */
const MAX_FRAME_MS = 100;

/**
 * Analyser du spectre. fftSize 4096 → 2048 bandes de ~10,8 Hz à 44,1 kHz : assez fines pour
 * séparer les graves (20-200 Hz) sur une échelle logarithmique. Avec 2048, les bandes font ~21,5 Hz
 * et les premières barres se partageraient la même bande. Au-delà (8192), la fenêtre de ~190 ms
 * rendrait l'animation molle, en retard sur les coups de batterie.
 */
const SPECTRUM_FFT_SIZE = 4096;
/**
 * Moyenne entre l'image précédente et la nouvelle (0 = aucune, 1 = figé). 0,8 par défaut paraît
 * mou ; en dessous de 0,6 les barres scintillent. La retombée des pics est gérée à part.
 */
const SPECTRUM_SMOOTHING = 0.7;
/**
 * Plage convertie en octets 0..255 par getByteFrequencyData. Les défauts (-100 / -30 dB) font
 * saturer les graves d'un morceau masterisé fort et laissent trop de bruit de fond visible.
 */
const SPECTRUM_MIN_DB = -90;
const SPECTRUM_MAX_DB = -20;

/**
 * Constante de temps des changements de balance et de gain (setTargetAtTime) : 95 % de la nouvelle
 * valeur en 3 × 15 ms = 45 ms. Assez court pour paraître immédiat, assez long pour éviter le clic
 * qu'une affectation directe de .value (saut brutal de l'onde) produirait.
 */
export const PARAM_TIME_CONSTANT = 0.015;

/** Délai maximal réservé à la création du DelayNode (le réglage s'arrête à 1 s). */
const MAX_DELAY_SECONDS = 1.5;

/** Une image du spectre : octets par bande FFT, et la fréquence d'échantillonnage pour les situer. */
export interface SpectrumFrame {
  data: Uint8Array<ArrayBuffer>;
  sampleRate: number;
}

/**
 * Un étage d'effet en parallèle :  entrée ─┬→ dry ──────────────┬→ sortie
 *                                          └→ traitement → wet ─┘
 * Allumer, éteindre ou doser l'effet ne change que les gains dry et wet (rampes, pas de clic) :
 * aucun nœud n'est jamais reconnecté pendant la lecture.
 */
interface Stage {
  dry: GainNode;
  wet: GainNode;
  output: GainNode;
}

/** Nœuds des quatre effets, dans l'ordre de la chaîne. */
interface Effects {
  filter: BiquadFilterNode;
  shaper: WaveShaperNode;
  delay: DelayNode;
  feedback: GainNode;
  convolver: ConvolverNode;
  stages: { filter: Stage; distortion: Stage; delay: Stage; reverb: Stage };
  // Derniers paramètres coûteux appliqués : la courbe et la réponse impulsionnelle
  // ne sont recalculées que si leur réglage change vraiment.
  drive: number | null;
  reverbDuration: number | null;
}

/** Nœuds créés pour un élément <audio>, à déconnecter quand il change ou disparaît. */
interface Graph {
  element: HTMLMediaElement;
  context: AudioContext;
  source: MediaElementAudioSourceNode;
  panner: StereoPannerNode;
  filters: BiquadFilterNode[];
  effects: Effects;
  upmix: GainNode;
  splitter: ChannelSplitterNode;
  analysers: [AnalyserNode, AnalyserNode];
  // Tampons réutilisés à chaque image (pas d'allocation 60 fois par seconde).
  buffers: [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>];
  spectrum: AnalyserNode;
  spectrumFrame: SpectrumFrame;
}

/**
 * Graphe WebAudio du lecteur : balance, égaliseur, effets, VU-mètres stéréo et spectre.
 *
 *   <audio> → source → panner → EQ 63 Hz → … → EQ 16 kHz
 *           → filtre → distorsion → delay → reverb ─┬→ destination (son audible)
 *                                                   ├→ upmix → splitter ─┬─ 0 → analyser L
 *                                                   │                    └─ 1 → analyser R
 *                                                   └→ analyser spectre
 *
 * Chaque effet est un étage dry/wet (voir Stage). Ordre des effets : on règle le timbre (filtre),
 * on sature, puis on ajoute l'espace (échos, salle) : une reverb distordue sonnerait brouillon.
 * Ordre : balance puis égaliseur, et les analysers après tout le reste, pour que VU-mètres et
 * spectre montrent le son réellement entendu. Le StereoPannerNode sort toujours en stéréo : un fichier mono
 * devient stéréo dès l'entrée, et toute la chaîne travaille sur deux canaux. Les deux traitements
 * étant linéaires, leur ordre entre eux ne change pas le son.
 *
 * Les analysers sont des « culs-de-sac » : ils observent le signal sans le modifier ni le transmettre.
 * Les réglages viennent d'AudioSettingsService (signals) et sont appliqués par un effect().
 */
@Injectable({ providedIn: 'root' })
export class AudioGraphService implements OnDestroy {
  private readonly audioContext = inject(AudioContextService);
  private readonly settings = inject(AudioSettingsService);

  // createMediaElementSource() ne peut être appelé qu'une fois par élément : on garde le nœud.
  // WeakMap : un élément <audio> retiré du DOM peut quand même être libéré par le ramasse-miettes.
  private readonly sources = new WeakMap<HTMLMediaElement, MediaElementAudioSourceNode>();
  private graph: Graph | null = null;
  private meters: [MeterState, MeterState] = [SILENT_METER, SILENT_METER];
  private lastFrame = 0;
  // Filtres de mesure pour la courbe de l'égaliseur : jamais reliés au son (voir frequencyResponse).
  private measureFilters: BiquadFilterNode[] | null = null;

  /** Niveaux affichés (dB), mis à jour par update(). */
  readonly levels = signal<VuLevels>(SILENT_LEVELS);
  /** Vrai quand le graphe est branché : sinon (WebAudio absente, erreur) les VU-mètres sont masqués. */
  readonly available = signal(false);

  constructor() {
    // Réglage modifié (knob, slider, preset, bypass) → transition douce vers la nouvelle valeur.
    effect(() => {
      const balance = this.settings.balance();
      const gains = this.settings.appliedGains();
      untracked(() => this.rampTo(balance, gains));
    });
    // Effet séparé : bouger un réglage d'effet ne relance pas les rampes de l'égaliseur.
    effect(() => {
      const effects = this.settings.effects();
      untracked(() => {
        const graph = this.graph;
        if (graph) this.applyEffects(graph.context, graph.effects, effects, graph.context.currentTime);
      });
    });
  }

  /**
   * Branche l'élément <audio> sur le graphe. Sans effet s'il l'est déjà.
   * Renvoie false si la WebAudio API est indisponible : le lecteur continue alors sans traitement.
   */
  connect(element: HTMLMediaElement): boolean {
    if (this.graph?.element === element) return true;
    this.disconnect();

    let context: AudioContext;
    let source: MediaElementAudioSourceNode;
    try {
      context = this.audioContext.get();
      source = this.sources.get(element) ?? context.createMediaElementSource(element);
      this.sources.set(element, source);
    } catch (error) {
      // Pas de source créée : l'élément <audio> joue toujours seul, normalement.
      console.warn('[AudioGraph] WebAudio indisponible, réglages audio et VU-mètres désactivés', error);
      this.available.set(false);
      return false;
    }

    try {
      this.graph = this.build(element, context, source);
      this.available.set(true);
      console.debug('[AudioGraph] Lecteur branché : balance, égaliseur, effets, VU-mètres et spectre');
      return true;
    } catch (error) {
      // Dès la création de la source, le son ne sort plus que par le graphe : si la chaîne échoue,
      // on relie directement la source aux haut-parleurs pour que le morceau ne soit pas muet.
      source.disconnect();
      source.connect(context.destination);
      console.warn('[AudioGraph] Chaîne de traitement impossible, lecture sans réglages audio', error);
      this.available.set(false);
      return false;
    }
  }

  private build(element: HTMLMediaElement, context: AudioContext, source: MediaElementAudioSourceNode): Graph {
    const panner = context.createStereoPanner();
    const filters = this.createFilters(context);
    const effects = this.createEffects(context);
    // Valeurs de départ affectées directement : aucun son ne passe encore, donc pas de clic,
    // et pas de rampe audible depuis les valeurs par défaut au début du morceau.
    panner.pan.value = this.settings.balance();
    this.settings.appliedGains().forEach((gain, i) => (filters[i].gain.value = gain));
    this.applyEffects(context, effects, this.settings.effects(), null);

    // Mono → stéréo pour les VU-mètres : avec 'speakers', un signal mono est recopié sur L et R.
    // Le panner sort déjà en stéréo ; ce nœud protège les mètres si la chaîne change un jour.
    const upmix = context.createGain();
    upmix.channelCount = 2;
    upmix.channelCountMode = 'explicit';
    upmix.channelInterpretation = 'speakers';
    const splitter = context.createChannelSplitter(2);
    const analysers: [AnalyserNode, AnalyserNode] = [context.createAnalyser(), context.createAnalyser()];
    for (const analyser of analysers) analyser.fftSize = FFT_SIZE;

    const spectrum = context.createAnalyser();
    spectrum.fftSize = SPECTRUM_FFT_SIZE;
    spectrum.smoothingTimeConstant = SPECTRUM_SMOOTHING;
    spectrum.minDecibels = SPECTRUM_MIN_DB;
    spectrum.maxDecibels = SPECTRUM_MAX_DB;

    // Câblage, une fois tous les nœuds créés : source → panner → filtres en série → effets → sorties.
    const chain: AudioNode[] = [source, panner, ...filters];
    for (let i = 1; i < chain.length; i++) chain[i - 1].connect(chain[i]);
    const output = this.connectEffects(chain[chain.length - 1], effects);
    output.connect(context.destination);
    output.connect(upmix);
    output.connect(spectrum);
    upmix.connect(splitter);
    splitter.connect(analysers[0], 0);
    splitter.connect(analysers[1], 1);

    return {
      element,
      context,
      source,
      panner,
      filters,
      effects,
      upmix,
      splitter,
      analysers,
      buffers: [new Float32Array(FFT_SIZE), new Float32Array(FFT_SIZE)],
      spectrum,
      spectrumFrame: { data: new Uint8Array(spectrum.frequencyBinCount), sampleRate: context.sampleRate },
    };
  }

  /** Un BiquadFilterNode par bande : plateau grave, cloches, plateau aigu (voir EQ_BANDS, EQ_Q). */
  private createFilters(context: BaseAudioContext): BiquadFilterNode[] {
    return EQ_BANDS.map((band) => {
      const filter = context.createBiquadFilter();
      filter.type = band.type;
      filter.frequency.value = band.frequency;
      filter.Q.value = EQ_Q;
      filter.gain.value = 0;
      return filter;
    });
  }

  /** Nœuds des quatre effets (pas encore reliés : voir connectEffects). */
  private createEffects(context: AudioContext): Effects {
    const stage = (): Stage => ({ dry: context.createGain(), wet: context.createGain(), output: context.createGain() });
    const shaper = context.createWaveShaper();
    // Suréchantillonnage ×4 : la saturation crée des harmoniques aiguës ; sans lui, celles qui
    // dépassent la moitié de la fréquence d'échantillonnage se replient en sifflements (aliasing).
    shaper.oversample = '4x';
    return {
      filter: context.createBiquadFilter(),
      shaper,
      delay: context.createDelay(MAX_DELAY_SECONDS),
      feedback: context.createGain(),
      convolver: context.createConvolver(),
      stages: { filter: stage(), distortion: stage(), delay: stage(), reverb: stage() },
      drive: null,
      reverbDuration: null,
    };
  }

  /** Relie les quatre étages en série après `input` ; renvoie la sortie du dernier. */
  private connectEffects(input: AudioNode, effects: Effects): AudioNode {
    const { stages } = effects;
    // Boucle de feedback : la sortie du delay revient à son entrée, atténuée → échos successifs.
    // La WebAudio API n'autorise une boucle que si elle contient un DelayNode : c'est le cas.
    effects.delay.connect(effects.feedback);
    effects.feedback.connect(effects.delay);

    const processors: [AudioNode, AudioNode, Stage][] = [
      [effects.filter, effects.filter, stages.filter],
      [effects.shaper, effects.shaper, stages.distortion],
      [effects.delay, effects.delay, stages.delay],
      [effects.convolver, effects.convolver, stages.reverb],
    ];
    let previous = input;
    for (const [first, last, stage] of processors) {
      previous.connect(stage.dry);
      previous.connect(first);
      last.connect(stage.wet);
      stage.dry.connect(stage.output);
      stage.wet.connect(stage.output);
      previous = stage.output;
    }
    return previous;
  }

  /**
   * Applique les réglages des effets. `now` = null : valeurs affectées directement (branchement,
   * aucun son ne passe encore) ; sinon transitions douces depuis l'instant présent.
   */
  private applyEffects(context: BaseAudioContext, nodes: Effects, settings: EffectsSettings, now: number | null): void {
    const set = (param: AudioParam, value: number) =>
      now === null ? (param.value = value) : param.setTargetAtTime(value, now, PARAM_TIME_CONSTANT);
    const mix = (stage: Stage, gains: { dry: number; wet: number }, wetScale = 1) => {
      set(stage.dry.gain, gains.dry);
      set(stage.wet.gain, gains.wet * wetScale);
    };
    const { filter, distortion, delay, reverb } = settings;

    // Filtre : pas de dosage, tout ou rien (dry 0 / wet 1 quand il est allumé).
    // Changer le type est instantané (pas d'AudioParam) : seul réglage qui peut faire un petit clic.
    nodes.filter.type = filter.type;
    set(nodes.filter.frequency, filter.cutoff);
    set(nodes.filter.Q, filter.resonance);
    mix(nodes.stages.filter, mixGains(filter.enabled, 1));

    // Distorsion : la courbe n'est recalculée que si le drive change ; le volume est compensé sur la voie wet.
    if (nodes.drive !== distortion.drive) {
      nodes.shaper.curve = distortionCurve(distortion.drive);
      nodes.drive = distortion.drive;
    }
    mix(nodes.stages.distortion, mixGains(distortion.enabled, distortion.mix), distortionMakeup(distortion.drive));

    // Delay : changer le temps pendant la lecture fait glisser la hauteur des échos (comme une bande
    // magnétique), sans clic. Le feedback est déjà borné à 0,9 par les réglages.
    set(nodes.delay.delayTime, delay.time);
    set(nodes.feedback.gain, delay.feedback);
    mix(nodes.stages.delay, mixGains(delay.enabled, delay.mix));

    // Reverb : la réponse impulsionnelle (~0,5 à 6 s de bruit) n'est générée que si la reverb est
    // allumée et que sa durée a changé : rien à calculer tant qu'on ne l'utilise pas.
    if (reverb.enabled && nodes.reverbDuration !== reverb.duration) {
      const channels = impulseResponse(reverb.duration, context.sampleRate);
      const buffer = context.createBuffer(channels.length, channels[0].length, context.sampleRate);
      channels.forEach((data, i) => buffer.getChannelData(i).set(data));
      nodes.convolver.buffer = buffer;
      nodes.reverbDuration = reverb.duration;
    }
    mix(nodes.stages.reverb, mixGains(reverb.enabled, reverb.mix));
  }

  /** Transition douce (setTargetAtTime) vers les nouveaux réglages ; sans graphe, rien à faire. */
  private rampTo(balance: number, gains: readonly number[]): void {
    const graph = this.graph;
    if (!graph) return;
    const now = graph.context.currentTime;
    graph.panner.pan.setTargetAtTime(balance, now, PARAM_TIME_CONSTANT);
    graph.filters.forEach((filter, i) => filter.gain.setTargetAtTime(gains[i] ?? 0, now, PARAM_TIME_CONSTANT));
  }

  /**
   * Réponse globale de l'égaliseur (dB) aux fréquences données, pour des gains donnés.
   * getFrequencyResponse() sur chaque filtre, puis combinaison (combineResponses).
   *
   * On mesure sur des filtres à part, jamais reliés au son : leurs gains peuvent être affectés
   * directement (aucun clic possible), donc la courbe montre tout de suite le réglage demandé,
   * alors que les filtres audio n'y arrivent qu'après leur rampe. Fonctionne aussi sans piste.
   * null si la WebAudio API est indisponible.
   */
  frequencyResponse(frequencies: Float32Array<ArrayBuffer>, gains: readonly number[]): Float32Array<ArrayBuffer> | null {
    try {
      const filters = (this.measureFilters ??= this.createFilters(this.audioContext.get()));
      const phase = new Float32Array(frequencies.length);
      const magnitudes = filters.map((filter, i) => {
        filter.gain.value = gains[i] ?? 0;
        const magnitude = new Float32Array(frequencies.length);
        filter.getFrequencyResponse(frequencies, magnitude, phase);
        return magnitude;
      });
      return combineResponses(magnitudes);
    } catch {
      return null;
    }
  }

  /**
   * À appeler pendant un clic (Play) : les navigateurs suspendent un AudioContext créé sans geste
   * de l'utilisateur (politique d'autoplay). Un contexte suspendu rendrait le lecteur muet.
   */
  resume(): void {
    try {
      const context = this.audioContext.get();
      if (context.state === 'suspended') void context.resume().catch(() => undefined);
    } catch {
      // Pas de WebAudio : rien à reprendre, le lecteur <audio> fonctionne seul.
    }
  }

  /** Une image : lecture des deux analysers et mise à jour des niveaux. */
  update(now: number): void {
    const graph = this.graph;
    if (!graph) return;
    const dt = this.lastFrame ? Math.min(now - this.lastFrame, MAX_FRAME_MS) : 0;
    this.lastFrame = now;

    for (const channel of [0, 1] as const) {
      graph.analysers[channel].getFloatTimeDomainData(graph.buffers[channel]);
      this.meters[channel] = stepMeter(this.meters[channel], graph.buffers[channel], dt, now);
    }
    this.levels.set({
      left: toChannelLevel(this.meters[0], now),
      right: toChannelLevel(this.meters[1], now),
    });
  }

  /**
   * Spectre de l'instant (une image) : remplit et renvoie le tampon réutilisé.
   * null si aucun graphe n'est branché (pas de piste, WebAudio absente).
   */
  frequencyData(): SpectrumFrame | null {
    const graph = this.graph;
    if (!graph) return null;
    graph.spectrum.getByteFrequencyData(graph.spectrumFrame.data);
    return graph.spectrumFrame;
  }

  /** Pause, fin du morceau : les mètres retombent à zéro (la boucle d'affichage est arrêtée). */
  reset(): void {
    this.meters = [SILENT_METER, SILENT_METER];
    this.lastFrame = 0;
    this.levels.set(SILENT_LEVELS);
  }

  /** Déconnecte tous les nœuds (élément <audio> retiré, page quittée). Les réglages restent dans le service. */
  disconnect(): void {
    const graph = this.graph;
    if (!graph) return;
    graph.source.disconnect();
    graph.panner.disconnect();
    for (const filter of graph.filters) filter.disconnect();
    const { effects } = graph;
    for (const node of [effects.filter, effects.shaper, effects.delay, effects.feedback, effects.convolver]) {
      node.disconnect();
    }
    for (const stage of Object.values(effects.stages)) {
      stage.dry.disconnect();
      stage.wet.disconnect();
      stage.output.disconnect();
    }
    graph.upmix.disconnect();
    graph.splitter.disconnect();
    for (const analyser of graph.analysers) analyser.disconnect();
    graph.spectrum.disconnect();
    this.graph = null;
    this.available.set(false);
    this.reset();
  }

  ngOnDestroy(): void {
    this.disconnect();
  }
}
