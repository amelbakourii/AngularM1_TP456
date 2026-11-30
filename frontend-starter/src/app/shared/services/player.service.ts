import { computed, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { Subscription } from 'rxjs';
import { Track } from '../models/track.model';
import { AudioGraphService } from './audio-graph.service';
import { AuthService } from './auth.service';
import { TrackService } from './track.service';
import { WaveformService } from './waveform.service';

/** États de la forme d'onde : 'error' affiche l'ancienne barre de progression en repli. */
export type WaveformState = 'idle' | 'loading' | 'ready' | 'error';

/**
 * Nombre de pics calculés par morceau : assez pour un lecteur large, sans dépasser ~300 barres.
 * Le composant waveform en affiche moins si la largeur disponible est plus petite (mobile).
 */
export const WAVEFORM_BARS = 300;

/**
 * Lecteur audio global de l'application (mission 17).
 *
 * Avant, le lecteur vivait dans la page des pistes : on ne pouvait écouter que ses propres
 * pistes, et la musique s'arrêtait en changeant de page. Ce service racine garde l'état de
 * lecture pour toute l'application ; <app-player-bar>, placé dans AppComponent, l'affiche et
 * contient l'élément <audio>. N'importe quelle page appelle playOrToggle(track).
 *
 * Le service ne crée pas l'élément <audio> : le lecteur le lui confie avec attach().
 */
@Injectable({ providedIn: 'root' })
export class PlayerService {
  private readonly tracks = inject(TrackService);
  private readonly waveform = inject(WaveformService);
  private readonly audioGraph = inject(AudioGraphService);
  private readonly auth = inject(AuthService);

  // Morceau chargé et adresse locale (ObjectURL) du Blob téléchargé, lue par <audio [src]>.
  readonly audioUrl = signal('');
  readonly currentTrack = signal<Track | null>(null);
  readonly audioLoading = signal(false);
  readonly audioError = signal<string | null>(null);
  // État de lecture, mis à jour par les événements de l'élément <audio>.
  readonly playing = signal(false);
  readonly currentTime = signal(0);
  readonly duration = signal(0);
  readonly volume = signal(1);
  readonly muted = signal(false);
  // Part jouée (0..1), transmise à la forme d'onde.
  readonly progress = computed(() => (this.duration() ? this.currentTime() / this.duration() : 0));

  // Forme d'onde du morceau chargé.
  readonly peaks = signal<number[]>([]);
  readonly waveformState = signal<WaveformState>('idle');

  private element: HTMLAudioElement | null = null;
  // Jeton du dernier décodage lancé : un résultat arrivé après un changement de morceau est ignoré.
  private waveformRequest = 0;
  // Boucle requestAnimationFrame active pendant la lecture (0 = arrêtée).
  private frameId = 0;
  // Téléchargement en cours : annulé si l'on se déconnecte entre-temps.
  private download: Subscription | null = null;

  constructor() {
    // Déconnexion (bouton ou session expirée) : le morceau de l'ancien compte ne doit pas continuer.
    effect(() => {
      if (!this.auth.token()) untracked(() => this.stop());
    });
  }

  /** Vrai si `track` est le morceau chargé dans le lecteur. */
  isCurrent(track: Pick<Track, 'id'>): boolean {
    return this.currentTrack()?.id === track.id;
  }

  /** Bouton lecture d'une carte : pause/reprise si c'est le morceau en cours, sinon téléchargement et lecture. */
  playOrToggle(track: Track): void {
    // Pendant le clic : seul moment où le navigateur autorise à réveiller l'AudioContext.
    this.audioGraph.resume();
    if (this.isCurrent(track) && this.audioUrl()) {
      this.togglePlay();
    } else {
      this.play(track);
    }
  }

  /**
   * Lecture authentifiée : téléchargement du Blob via HttpClient (JWT ajouté par l'intercepteur),
   * puis création d'une ObjectURL donnée au lecteur <audio>.
   */
  play(track: Track): void {
    // Un seul téléchargement à la fois.
    if (this.audioLoading()) return;

    this.audioLoading.set(true);
    this.audioError.set(null);
    this.download = this.tracks.audio(track.id).subscribe({
      next: (blob) => {
        console.debug('[Player] Audio chargé', track.id);
        this.download = null;
        // Libération de l'ancienne ObjectURL pour éviter une fuite mémoire.
        const previousUrl = this.audioUrl();
        if (previousUrl) URL.revokeObjectURL(previousUrl);
        this.currentTime.set(0);
        this.duration.set(0);
        this.audioUrl.set(URL.createObjectURL(blob));
        this.currentTrack.set(track);
        this.audioLoading.set(false);
        // Même Blob que le lecteur : la forme d'onde ne déclenche aucune nouvelle requête.
        this.loadWaveform(blob);
      },
      error: (error) => {
        console.error('[Player] Lecture impossible', error);
        this.download = null;
        this.audioLoading.set(false);
        // Avec responseType 'blob', le corps d'erreur est un Blob : seul le statut est exploité.
        const status = error instanceof HttpErrorResponse ? error.status : 0;
        this.audioError.set(
          status === 404
            ? `« ${track.title} » est introuvable ou n’est plus accessible.`
            : status === 0
              ? 'Serveur injoignable : impossible de télécharger le morceau.'
              : `Impossible de lire « ${track.title} ».`,
        );
      },
    });
  }

  /** Le lecteur confie son élément <audio> (null quand il disparaît). */
  attach(element: HTMLAudioElement | null): void {
    this.element = element;
    if (element) this.applyVolume();
  }

  /** Lecture / pause du morceau chargé. */
  togglePlay(): void {
    const audio = this.element;
    if (!audio) return;
    if (audio.paused) {
      this.audioGraph.resume();
      void audio.play().catch(() => this.playing.set(false));
    } else {
      audio.pause();
    }
  }

  /** Avance ou recule de quelques secondes, sans sortir des bornes du morceau. */
  skip(seconds: number): void {
    const audio = this.element;
    if (!audio) return;
    audio.currentTime = Math.min(Math.max(0, audio.currentTime + seconds), audio.duration || 0);
  }

  /** Forme d'onde : position demandée (0..1) → secondes. */
  seekTo(ratio: number): void {
    const audio = this.element;
    if (!audio || !this.duration()) return;
    audio.currentTime = ratio * this.duration();
    this.currentTime.set(audio.currentTime);
  }

  /** Curseur de position (repli sans forme d'onde) : déplacement dans le morceau, en secondes. */
  seekSeconds(seconds: number): void {
    const audio = this.element;
    if (!audio) return;
    audio.currentTime = seconds;
    this.currentTime.set(audio.currentTime);
  }

  /** Curseur de volume (0..1) : un réglage au-dessus de 0 réactive le son. */
  setVolume(value: number): void {
    this.volume.set(value);
    this.muted.set(value === 0);
    this.applyVolume();
  }

  toggleMute(): void {
    this.muted.update((muted) => !muted);
    // Réactiver le son à volume nul n'aurait aucun effet : retour à un niveau audible.
    if (!this.muted() && this.volume() === 0) this.volume.set(0.5);
    this.applyVolume();
  }

  /**
   * Événement (play) : branchement sur le graphe WebAudio (une seule fois par élément <audio>),
   * puis mise à jour image par image de la progression et des niveaux.
   */
  onPlay(): void {
    this.playing.set(true);
    const audio = this.element;
    if (audio) {
      // Filet de sécurité si la lecture ne vient pas d'un de nos boutons (touches multimédia…).
      this.audioGraph.resume();
      this.audioGraph.connect(audio);
    }
    this.startProgressLoop();
  }

  /** Événements (pause) et (ended) : boucle arrêtée, VU-mètres remis au silence. */
  onPause(): void {
    this.playing.set(false);
    this.stopProgressLoop();
    this.audioGraph.reset();
  }

  /** Reste utile en pause : un déplacement (flèches, clic) n'est pas suivi par la boucle. */
  onTimeUpdate(): void {
    if (this.element) this.currentTime.set(this.element.currentTime);
  }

  /** Métadonnées chargées : durée connue, réglages de volume appliqués au nouvel élément. */
  onMetadata(): void {
    const audio = this.element;
    if (!audio) return;
    this.duration.set(Number.isFinite(audio.duration) ? audio.duration : 0);
    this.applyVolume();
  }

  /** Événement (error) du lecteur : fichier reçu mais non décodable par le navigateur. */
  audioFailed(): void {
    console.error('[Player] Le navigateur ne peut pas décoder le fichier', this.currentTrack()?.id);
    this.audioError.set('Ce fichier audio ne peut pas être lu par votre navigateur.');
  }

  /** Arrête le lecteur s'il joue cette piste (piste supprimée, devenue inaccessible…). */
  stopIfCurrent(track: Pick<Track, 'id'>): void {
    if (this.isCurrent(track)) this.stop();
  }

  /**
   * Arrête tout : téléchargement en cours, boucle d'animation, forme d'onde, graphe WebAudio,
   * et libère l'ObjectURL du morceau. Le lecteur disparaît de l'écran.
   */
  stop(): void {
    this.download?.unsubscribe();
    this.download = null;
    this.audioLoading.set(false);
    this.stopProgressLoop();
    // L'élément <audio> va disparaître (@if) : ses nœuds WebAudio sont déconnectés.
    this.audioGraph.disconnect();
    this.waveformRequest++;
    this.peaks.set([]);
    this.waveformState.set('idle');
    const url = this.audioUrl();
    if (url) URL.revokeObjectURL(url);
    this.audioUrl.set('');
    this.currentTrack.set(null);
    this.audioError.set(null);
    this.playing.set(false);
  }

  /** Efface le message d'erreur (bouton « Fermer » du message). */
  dismissError(): void {
    this.audioError.set(null);
  }

  /**
   * Forme d'onde : décodage du Blob par la WebAudio API (WaveformService).
   * Échec (format non décodable, WebAudio absente) : état 'error', l'ancienne barre de progression reste.
   */
  private loadWaveform(blob: Blob): void {
    const request = ++this.waveformRequest;
    this.peaks.set([]);
    this.waveformState.set('loading');
    this.waveform.computePeaks(blob, WAVEFORM_BARS).then(
      (peaks) => {
        // Morceau changé ou arrêté pendant le décodage : résultat périmé.
        if (request !== this.waveformRequest) return;
        console.debug('[Player] Forme d’onde calculée', peaks.length);
        this.peaks.set(peaks);
        this.waveformState.set('ready');
      },
      (error: unknown) => {
        if (request !== this.waveformRequest) return;
        console.warn('[Player] Forme d’onde indisponible, repli sur la barre de progression', error);
        this.waveformState.set('error');
      },
    );
  }

  /**
   * Lit la position à chaque image (~60 fois/s) : la forme d'onde avance de façon fluide,
   * alors que (timeupdate) n'est émis qu'environ 4 fois par seconde.
   * La même boucle mesure les niveaux des VU-mètres : une seule boucle d'animation pour le lecteur.
   */
  private startProgressLoop(): void {
    this.stopProgressLoop();
    const tick = (time: number) => {
      if (this.element) this.currentTime.set(this.element.currentTime);
      this.audioGraph.update(time);
      this.frameId = requestAnimationFrame(tick);
    };
    this.frameId = requestAnimationFrame(tick);
  }

  private stopProgressLoop(): void {
    if (this.frameId) cancelAnimationFrame(this.frameId);
    this.frameId = 0;
  }

  private applyVolume(): void {
    const audio = this.element;
    if (!audio) return;
    audio.volume = this.volume();
    audio.muted = this.muted();
  }
}
