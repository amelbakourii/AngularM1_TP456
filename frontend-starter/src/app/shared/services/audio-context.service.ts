import { Injectable, OnDestroy } from '@angular/core';

/**
 * AudioContext unique de l'application, partagé par la forme d'onde et les VU-mètres.
 * Le navigateur limite le nombre de contextes, et des nœuds de contextes différents
 * ne peuvent pas être connectés entre eux.
 */
@Injectable({ providedIn: 'root' })
export class AudioContextService implements OnDestroy {
  private context: AudioContext | null = null;

  /**
   * Contexte partagé, créé au premier appel (lazy) : jamais si l'utilisateur n'écoute rien.
   * Lève une erreur si le navigateur n'a pas la WebAudio API.
   */
  get(): AudioContext {
    this.context ??= new AudioContext();
    return this.context;
  }

  /** Fermeture à la destruction de l'application : libère le thread audio. */
  ngOnDestroy(): void {
    void this.context?.close();
    this.context = null;
  }
}
