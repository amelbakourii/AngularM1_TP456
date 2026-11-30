import { Component, computed, effect, input, signal } from '@angular/core';
import { ChannelLevel, dbToRatio, MIN_DB, VuLevels } from '../../shared/utils/vu-meter';

/** Graduations affichées sous les barres. */
const TICKS = [-60, -30, -12, -6, -3, 0];
/** Intervalle minimal entre deux annonces au lecteur d'écran (jamais à chaque image). */
const ANNOUNCE_MS = 5000;

/**
 * VU-mètres stéréo du lecteur : affichage seul, aucune logique WebAudio.
 * Les niveaux (dB) arrivent en input, calculés par AudioGraphService.
 */
@Component({
  selector: 'app-vu-meter',
  templateUrl: './vu-meter.html',
  styleUrl: './vu-meter.css',
})
export class VuMeterComponent {
  readonly levels = input.required<VuLevels>();

  // Position 0..1 de chaque graduation ; la première et la dernière sont alignées sur les bords.
  readonly ticks = TICKS.map((db) => ({ db, ratio: dbToRatio(db) }));

  // Valeurs prêtes pour le template : positions 0..1 plutôt que dB.
  readonly channels = computed(() => {
    const { left, right } = this.levels();
    return [this.view('L', left), this.view('R', right)];
  });

  // Texte lu par les lecteurs d'écran (aria-live="polite"), mis à jour au plus toutes les 5 s.
  readonly announcement = signal('');
  private lastAnnounce = performance.now();

  constructor() {
    effect(() => {
      const { left, right } = this.levels();
      const now = performance.now();
      if (now - this.lastAnnounce < ANNOUNCE_MS) return;
      const text = `Niveau gauche : ${describe(left)}, niveau droit : ${describe(right)}`;
      // Même texte qu'avant : pas de nouvelle annonce.
      if (text === this.announcement()) return;
      this.lastAnnounce = now;
      this.announcement.set(text);
    });
  }

  private view(label: string, channel: ChannelLevel) {
    return { label, ratio: dbToRatio(channel.level), peak: dbToRatio(channel.peak), clip: channel.clip };
  }
}

/** « -12 dB », « silence », avec « saturation » si le voyant est allumé. */
function describe(channel: ChannelLevel): string {
  const level = channel.level <= MIN_DB ? 'silence' : `${Math.round(channel.level)} dB`;
  return channel.clip ? `${level}, saturation` : level;
}
