import { afterNextRender, Component, ElementRef, inject, output, viewChild } from '@angular/core';
import { AudioSettingsService } from '../../shared/services/audio-settings.service';
import {
  EFFECT_RANGES,
  FILTER_TYPES,
  formatFrequency,
  formatMs,
  formatPercent,
  formatQ,
  formatSeconds,
} from '../../shared/utils/effects';
import { EQ_BANDS, EQ_PRESETS, formatBalance, formatGain, MAX_GAIN, MIN_GAIN } from '../../shared/utils/equalizer';
import { EqCurveComponent } from '../eq-curve/eq-curve';
import { KnobComponent } from '../widgets/knob/knob';
import { SliderComponent } from '../widgets/slider/slider';
import { SwitchComponent } from '../widgets/switch/switch';

/**
 * Panneau « Réglages audio » : balance (knob), égaliseur (9 sliders verticaux, presets, bypass),
 * courbe de réponse, et effets (filtre, distorsion, delay, reverb : un switch et des knobs chacun). Affichage seul : tout l'état est dans AudioSettingsService,
 * appliqué au son par AudioGraphService.
 *
 * Panneau non modal (role="region", pas "dialog") : on garde la main sur le lecteur
 * (lecture, pause, position) pendant qu'on compare les réglages.
 */
@Component({
  selector: 'app-audio-settings-panel',
  imports: [KnobComponent, SliderComponent, SwitchComponent, EqCurveComponent],
  templateUrl: './audio-settings-panel.html',
  styleUrl: './audio-settings-panel.css',
  host: {
    role: 'region',
    'aria-labelledby': 'audio-settings-title',
    '(keydown.escape)': 'closed.emit()',
  },
})
export class AudioSettingsPanelComponent {
  /** Fermeture demandée (bouton ×, Échap) : la page masque le panneau et rend le focus au bouton d'ouverture. */
  readonly closed = output<void>();

  protected readonly settings = inject(AudioSettingsService);
  protected readonly bands = EQ_BANDS;
  protected readonly presets = EQ_PRESETS;
  protected readonly minGain = MIN_GAIN;
  protected readonly maxGain = MAX_GAIN;
  protected readonly formatBalance = formatBalance;
  protected readonly formatGain = formatGain;
  protected readonly filterTypes = FILTER_TYPES;
  protected readonly ranges = EFFECT_RANGES;
  protected readonly formatFrequency = formatFrequency;
  protected readonly formatPercent = formatPercent;
  protected readonly formatMs = formatMs;
  protected readonly formatSeconds = formatSeconds;
  protected readonly formatQ = formatQ;

  private readonly title = viewChild.required<ElementRef<HTMLElement>>('title');

  constructor() {
    // À l'ouverture, focus sur le titre : un lecteur d'écran annonce « Réglages audio, région »,
    // et Tab continue dans le panneau.
    afterNextRender(() => this.title().nativeElement.focus());
  }
}
