import { Component, DestroyRef, effect, ElementRef, inject, signal, viewChild } from '@angular/core';
import { AudioGraphService } from '../../shared/services/audio-graph.service';
import { PlayerService } from '../../shared/services/player.service';
import { formatTime } from '../../shared/utils/format-time';
import { AudioSettingsPanelComponent } from '../audio-settings-panel/audio-settings-panel';
import { SpectrumComponent } from '../spectrum/spectrum';
import { SliderComponent } from '../widgets/slider/slider';
import { VuMeterComponent } from '../vu-meter/vu-meter';
import { WaveformComponent } from '../waveform/waveform';

/**
 * Lecteur fixé en bas de l'écran, présent sur toutes les pages (placé dans AppComponent).
 * Affichage seul : l'état et la logique de lecture sont dans PlayerService. Le composant
 * possède l'élément <audio> et le confie au service.
 */
@Component({
  selector: 'app-player-bar',
  imports: [WaveformComponent, VuMeterComponent, SpectrumComponent, SliderComponent, AudioSettingsPanelComponent],
  templateUrl: './player-bar.html',
  styleUrl: './player-bar.css',
})
export class PlayerBarComponent {
  readonly player = inject(PlayerService);
  // Graphe WebAudio : public pour lire levels() et available() dans le template.
  readonly audioGraph = inject(AudioGraphService);

  // Élément <audio> (absent tant qu'aucun morceau n'est chargé).
  private readonly audioElement = viewChild<ElementRef<HTMLAudioElement>>('audio');
  private readonly settingsButton = viewChild<ElementRef<HTMLButtonElement>>('settingsButton');

  // Panneau « Réglages audio » (balance, égaliseur, effets) ouvert depuis le lecteur.
  readonly settingsOpen = signal(false);
  // Volume lu par les lecteurs d'écran : « 70 % » plutôt que « 0,7 ».
  readonly formatPercent = (value: number) => `${Math.round(value * 100)} %`;

  constructor() {
    // L'élément <audio> apparaît et disparaît avec le morceau : le service suit toujours le bon.
    effect(() => this.player.attach(this.audioElement()?.nativeElement ?? null));
    // Le lecteur disparaît : le panneau aussi (les réglages restent dans AudioSettingsService).
    effect(() => {
      if (!this.player.audioUrl()) this.settingsOpen.set(false);
    });
    // Application détruite : plus d'élément à piloter, graphe WebAudio déconnecté.
    inject(DestroyRef).onDestroy(() => {
      this.player.attach(null);
      this.audioGraph.disconnect();
    });
  }

  /** Curseur de position (repli sans forme d'onde) : valeur en secondes. */
  seekFromRange(event: Event): void {
    this.player.seekSeconds(Number((event.target as HTMLInputElement).value));
  }

  toggleSettings(): void {
    this.settingsOpen.update((open) => !open);
  }

  /** Fermeture (×, Échap) : le focus revient au bouton d'ouverture, pas en haut de la page. */
  closeSettings(): void {
    this.settingsOpen.set(false);
    this.settingsButton()?.nativeElement.focus();
  }

  /** Secondes → m:ss (utilitaire partagé avec la forme d'onde). */
  formatTime(seconds: number): string {
    return formatTime(seconds);
  }
}
