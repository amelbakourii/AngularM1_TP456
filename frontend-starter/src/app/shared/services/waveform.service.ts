import { inject, Injectable } from '@angular/core';
import { AudioContextService } from './audio-context.service';

/**
 * Analyse audio avec la WebAudio API : décodage d'un fichier et calcul de sa forme d'onde.
 * Aucune requête HTTP : on travaille sur le Blob déjà téléchargé pour le lecteur.
 */
@Injectable({ providedIn: 'root' })
export class WaveformService {
  // AudioContext partagé avec les VU-mètres (créé au premier décodage, fermé par son service).
  private readonly audioContext = inject(AudioContextService);

  /**
   * Blob audio → `barCount` pics entre 0 et 1.
   * Chaque pic est l'amplitude maximale (tous canaux confondus) d'une tranche du morceau,
   * puis l'ensemble est normalisé pour que le pic le plus fort vaille 1.
   * La promesse est rejetée si le navigateur ne sait pas décoder le format.
   */
  async computePeaks(blob: Blob, barCount: number): Promise<number[]> {
    // arrayBuffer() renvoie une copie : decodeAudioData peut la « détacher » sans toucher au Blob,
    // qui reste lisible par l'élément <audio> via son ObjectURL.
    const data = await blob.arrayBuffer();
    const buffer = await this.audioContext.get().decodeAudioData(data);
    return peaksOf(buffer, barCount);
  }
}

/** Découpe le signal en `barCount` tranches et garde l'amplitude maximale de chacune. */
function peaksOf(buffer: AudioBuffer, barCount: number): number[] {
  const bars = Math.max(1, Math.floor(barCount));
  const peaks = new Array<number>(bars).fill(0);
  const length = buffer.length;
  if (length === 0) return peaks;

  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const samples = buffer.getChannelData(channel);
    for (let bar = 0; bar < bars; bar++) {
      // Bornes de la tranche ; au moins un échantillon si le morceau est plus court que bars.
      const start = Math.floor((bar * length) / bars);
      const end = Math.max(start + 1, Math.floor(((bar + 1) * length) / bars));
      let max = peaks[bar];
      for (let i = start; i < end && i < length; i++) {
        const value = Math.abs(samples[i]);
        if (value > max) max = value;
      }
      peaks[bar] = max;
    }
  }

  // Normalisation ; un morceau totalement silencieux reste à 0 (pas de division par zéro).
  const loudest = Math.max(...peaks);
  return loudest > 0 ? peaks.map((peak) => peak / loudest) : peaks;
}
