import { Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { forkJoin, Observable } from 'rxjs';
import { Friend } from '../../shared/models/friend.model';
import { Track, Visibility } from '../../shared/models/track.model';
import { FriendService } from '../../shared/services/friend.service';
import { ShareService } from '../../shared/services/share.service';
import { TrackService } from '../../shared/services/track.service';
import { hueOf, initialOf } from '../../shared/utils/avatar';
import { SwitchComponent } from '../widgets/switch/switch';

export interface ShareDialogData {
  track: Track;
}

/** Ce que la carte doit mettre à jour à la fermeture. */
export interface ShareDialogResult {
  visibility: Visibility;
  shareCount: number;
}

/**
 * Fenêtre « Partager » d'une piste (mission 20) : visibilité publique ou privée, et un
 * interrupteur par ami (allumé = partagé, éteint = partage arrêté).
 * MatDialog fournit le piège du focus, Échap et le retour du focus au bouton d'ouverture.
 * Chaque interrupteur enregistre tout de suite ; en cas d'échec, il revient à sa position.
 */
@Component({
  selector: 'app-share-dialog',
  imports: [MatDialogModule, SwitchComponent, RouterLink],
  templateUrl: './share-dialog.html',
  styleUrl: './share-dialog.css',
})
export class ShareDialogComponent {
  private readonly data = inject<ShareDialogData>(MAT_DIALOG_DATA);
  private readonly dialogRef = inject<MatDialogRef<ShareDialogComponent, ShareDialogResult>>(MatDialogRef);
  private readonly shares = inject(ShareService);
  private readonly tracks = inject(TrackService);
  private readonly friendService = inject(FriendService);
  private readonly destroyRef = inject(DestroyRef);

  readonly track = this.data.track;
  readonly visibility = signal<Visibility>(this.track.visibility ?? 'private');
  readonly friends = signal<Friend[]>([]);
  /** Identifiants des amis avec qui la piste est partagée. */
  readonly sharedIds = signal<ReadonlySet<string>>(new Set());
  readonly loading = signal(true);
  /** Interrupteur en cours d'enregistrement ('visibility' ou identifiant d'un ami). */
  readonly pending = signal<string | null>(null);
  readonly error = signal<string | null>(null);

  readonly initialOf = initialOf;
  readonly hueOf = hueOf;

  constructor() {
    // Amis et partages actuels, en parallèle.
    forkJoin({ overview: this.friendService.load(), shared: this.shares.list(this.track.id) })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ overview, shared }) => {
          this.friends.set(overview.friends);
          this.sharedIds.set(new Set(shared.map((s) => s.id)));
          this.loading.set(false);
        },
        error: (error) => {
          console.error('[ShareDialog] Chargement impossible', error);
          this.loading.set(false);
          this.error.set('Impossible de charger vos amis et les partages. Fermez et réessayez.');
        },
      });
  }

  /** Interrupteur « Public » : PATCH de la visibilité. */
  setPublic(isPublic: boolean): void {
    const next: Visibility = isPublic ? 'public' : 'private';
    const previous = this.visibility();
    if (next === previous || this.pending()) return;
    this.visibility.set(next);
    this.pending.set('visibility');
    this.error.set(null);
    this.tracks.update(this.track.id, { visibility: next }).subscribe({
      next: () => this.pending.set(null),
      error: (error) => {
        console.error('[ShareDialog] Visibilité non modifiée', error);
        this.visibility.set(previous);
        this.pending.set(null);
        this.error.set(this.message(error, 'Visibilité non modifiée.'));
      },
    });
  }

  /** Interrupteur d'un ami : partager (POST) ou arrêter le partage (DELETE). */
  setShared(friend: Friend, shared: boolean): void {
    if (this.pending() || shared === this.sharedIds().has(friend.id)) return;
    this.toggleLocal(friend.id, shared);
    this.pending.set(friend.id);
    this.error.set(null);
    const request: Observable<unknown> = shared
      ? this.shares.share(this.track.id, friend.id)
      : this.shares.unshare(this.track.id, friend.id);
    request.subscribe({
      next: () => this.pending.set(null),
      error: (error: unknown) => {
        console.error('[ShareDialog] Partage non modifié', error);
        // Retour à la position précédente : l'interrupteur ne doit jamais mentir sur qui a accès.
        this.toggleLocal(friend.id, !shared);
        this.pending.set(null);
        this.error.set(this.message(error, `Partage avec ${friend.name} non modifié.`));
      },
    });
  }

  close(): void {
    this.dialogRef.close(this.result());
  }

  isShared(friend: Friend): boolean {
    return this.sharedIds().has(friend.id);
  }

  /**
   * État final, lu par la page à la fermeture : la fenêtre peut être fermée par Échap ou un clic
   * à côté (sans résultat transmis), la page relit donc toujours cette valeur.
   */
  result(): ShareDialogResult {
    return { visibility: this.visibility(), shareCount: this.sharedIds().size };
  }

  private toggleLocal(id: string, shared: boolean): void {
    this.sharedIds.update((ids) => {
      const next = new Set(ids);
      if (shared) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  private message(error: unknown, fallback: string): string {
    if (error instanceof HttpErrorResponse) {
      if (error.status === 0) return 'Serveur injoignable. Réessayez plus tard.';
      const message: unknown = error.error?.message;
      if (typeof message === 'string' && message) return message;
    }
    return fallback;
  }
}
