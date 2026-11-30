import { Component, computed, inject, input } from '@angular/core';
import { DatePipe } from '@angular/common';
import { Track } from '../../shared/models/track.model';
import { PlayerService } from '../../shared/services/player.service';
import { formatOf, formatSize } from '../../shared/utils/track-format';

/**
 * Tuile d'une piste en lecture seule (Découvrir, Amis) : pochette avec bouton lecture,
 * titre, auteur, visibilité. Même apparence que les cartes de « Mes pistes » (styles globaux),
 * sans les actions du propriétaire. La lecture passe par le lecteur global.
 */
@Component({
  selector: 'app-track-tile',
  imports: [DatePipe],
  templateUrl: './track-tile.html',
  styleUrl: './track-tile.css',
  host: { class: 'track-card', '[class.active]': 'isCurrent()' },
})
export class TrackTileComponent {
  readonly track = input.required<Track>();
  /** Afficher « par <nom> » (masqué quand toutes les pistes ont le même auteur). */
  readonly showOwner = input(true);

  protected readonly player = inject(PlayerService);
  protected readonly isCurrent = computed(() => this.player.currentTrack()?.id === this.track().id);
  protected readonly isPlaying = computed(() => this.isCurrent() && this.player.playing());
  protected readonly formatOf = formatOf;
  protected readonly formatSize = formatSize;

  play(): void {
    this.player.playOrToggle(this.track());
  }
}
