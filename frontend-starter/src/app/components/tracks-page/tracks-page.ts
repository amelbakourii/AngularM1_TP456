import { Component, computed, ElementRef, inject, Injectable, signal, viewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
import { HttpErrorResponse, HttpEventType } from '@angular/common/http';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { MatPaginator, MatPaginatorIntl, PageEvent } from '@angular/material/paginator';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatDialog } from '@angular/material/dialog';
import { Track, Visibility } from '../../shared/models/track.model';
import { PlayerService } from '../../shared/services/player.service';
import { TrackService } from '../../shared/services/track.service';
import { AUDIO_FORMATS, formatOf, formatSize } from '../../shared/utils/track-format';
import { ShareDialogComponent, ShareDialogData, ShareDialogResult } from '../share-dialog/share-dialog';

/** Même limite que MAX_FILE_SIZE dans le backend : 25 Mo. */
const MAX_SIZE = 25 * 1024 * 1024;

/** États possibles de l'envoi d'un fichier. */
type UploadState = 'idle' | 'uploading' | 'success' | 'error';

/** Tailles de page proposées : le backend plafonne `limit` à 20. */
const PAGE_SIZE_OPTIONS = [5, 10, 20];

/** Libellés français du mat-paginator (anglais par défaut). */
@Injectable()
export class FrenchPaginatorIntl extends MatPaginatorIntl {
  override itemsPerPageLabel = 'Pistes par page :';
  override nextPageLabel = 'Page suivante';
  override previousPageLabel = 'Page précédente';
  override firstPageLabel = 'Première page';
  override lastPageLabel = 'Dernière page';

  /** « Pistes 6 à 9 sur 9 · page 2 sur 2 » ; page est en base 0. */
  override getRangeLabel = (page: number, pageSize: number, length: number): string => {
    if (length === 0) return 'Aucune piste';
    const start = page * pageSize + 1;
    const end = Math.min(start + pageSize - 1, length);
    const pages = Math.ceil(length / pageSize);
    const range = start === end ? `Piste ${start} sur ${length}` : `Pistes ${start} à ${end} sur ${length}`;
    return `${range} · page ${page + 1} sur ${pages}`;
  };
}

/**
 * Bibliothèque audio : liste paginée, upload, visibilité et suppression.
 * La lecture passe par PlayerService : le lecteur est global (mission 17), la musique
 * continue quand on quitte cette page.
 */
@Component({
  imports: [ReactiveFormsModule, DatePipe, MatPaginator],
  // Fourni ici et non dans app.config : seuls les paginators de cette page sont concernés.
  providers: [{ provide: MatPaginatorIntl, useClass: FrenchPaginatorIntl }],
  templateUrl: './tracks-page.html',
  styleUrl: './tracks-page.css',
})
export class TracksPageComponent {
  private readonly service = inject(TrackService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly dialog = inject(MatDialog);
  // Lecteur global : public pour savoir dans le template quelle carte est en cours de lecture.
  readonly player = inject(PlayerService);
  // Référence au champ <input type="file"> du template (#fileInput).
  private readonly fileInput = viewChild.required<ElementRef<HTMLInputElement>>('fileInput');

  // Liste paginée. `page` reste en base 1 comme le backend ; le paginator reçoit page() - 1.
  readonly tracks = signal<Track[]>([]);
  readonly page = signal(1);
  readonly limit = signal(5);
  readonly pages = signal(1);
  // Nombre total de pistes : le paginator en déduit le nombre de pages et « x – y sur total ».
  readonly total = signal(0);
  readonly pageSizeOptions = PAGE_SIZE_OPTIONS;
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);

  // Formulaire d'upload.
  readonly title = new FormControl('', { nonNullable: true });
  /** Visibilité choisie à l'import : privé par défaut (on ne publie jamais sans le vouloir). */
  readonly visibility = new FormControl<Visibility>('private', { nonNullable: true });
  readonly file = signal<File | null>(null);
  readonly uploadState = signal<UploadState>('idle');
  // Pourcentage envoyé (0-100), ou null si le navigateur ne connaît pas la taille totale.
  readonly uploadProgress = signal<number | null>(null);
  // Message de réussite ou d'erreur, affiché selon uploadState.
  readonly uploadMessage = signal<string | null>(null);
  readonly uploading = computed(() => this.uploadState() === 'uploading');

  // Suppression : id de la piste en cours de suppression (null = aucune).
  readonly deletingId = signal<string | null>(null);
  /** Piste dont la visibilité est en cours de modification (bouton désactivé pendant la requête). */
  readonly visibilityPendingId = signal<string | null>(null);

  constructor() {
    // Chargement de la première page dès l'ouverture.
    this.load();
  }

  /** Sélection d'un fichier : vérifications locales avant tout envoi. */
  choose(event: Event): void {
    const file = (event.target as HTMLInputElement).files?.[0] ?? null;
    this.uploadState.set('idle');
    this.uploadMessage.set(null);
    console.debug('[TracksPage] Fichier sélectionné', file?.name);

    // Ces contrôles évitent un aller-retour inutile ; le backend refait les siens.
    // Sans type, le navigateur enverrait application/octet-stream, que le backend refuse :
    // accepter le fichier d'après son extension mènerait donc à un 400.
    if (file && !file.type) {
      this.rejectFile('Type de fichier non reconnu par votre navigateur. Formats acceptés : MP3, WAV, OGG, M4A.');
      return;
    }
    // Format hors liste autorisée.
    if (file && !Object.hasOwn(AUDIO_FORMATS, file.type)) {
      this.rejectFile(`Format non accepté (${file.type || 'inconnu'}). Formats acceptés : MP3, WAV, OGG, M4A.`);
      return;
    }
    // Taille supérieure à 25 Mo.
    if (file && file.size > MAX_SIZE) {
      this.rejectFile(`Fichier trop volumineux (${this.formatSize(file.size)}). Taille maximale : 25 Mo.`);
      return;
    }
    // Fichier valide : bouton « Envoyer » activé.
    this.file.set(file);
  }

  /** GET /api/tracks pour la page courante uniquement (pagination côté serveur). */
  load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.service.list(this.page(), this.limit()).subscribe({
      next: (response) => {
        console.debug('[TracksPage] Pistes chargées', response.items.length);
        this.pages.set(response.pages);
        this.total.set(response.total);
        // Le serveur fait foi : un limit au-delà de 20 aurait été ramené à 20.
        this.limit.set(response.limit);
        // Page demandée inexistante (pistes supprimées entre-temps) : rechargement de la dernière.
        if (this.page() > response.pages) {
          this.page.set(response.pages);
          this.load();
          return;
        }
        this.tracks.set(response.items);
        this.loading.set(false);
      },
      error: (error) => {
        console.error('[TracksPage] Chargement impossible', error);
        this.tracks.set([]);
        this.error.set('Impossible de charger les pistes.');
        this.loading.set(false);
      },
    });
  }

  /**
   * Événement (page) du mat-paginator : nouvelle requête HTTP à chaque changement de page ou de taille.
   * pageIndex est en base 0, le backend attend une page en base 1.
   */
  onPage(event: PageEvent): void {
    this.limit.set(event.pageSize);
    this.page.set(event.pageIndex + 1);
    this.load();
  }

  /** POST /api/tracks : envoi du fichier sélectionné. */
  upload(): void {
    // 1. Aucun fichier ou envoi déjà en cours : pas de double soumission.
    const file = this.file();
    if (!file || this.uploading()) return;

    // 2. Début de l'envoi : état « uploading », messages effacés, champ titre bloqué.
    // Un titre fait d'espaces deviendrait vide après le trim de Mongoose et provoquerait un 400.
    const title = this.title.value.trim() || file.name;
    this.uploadState.set('uploading');
    this.uploadProgress.set(0);
    this.uploadMessage.set(null);
    this.title.disable();
    this.visibility.disable();
    console.debug('[TracksPage] Envoi démarré', file.name);

    this.service.upload(file, title, this.visibility.value).subscribe({
      // 3. Chaque événement HTTP : seuls la progression et la réponse finale nous intéressent.
      next: (event) => {
        if (event.type === HttpEventType.UploadProgress) {
          // total absent (taille inconnue du navigateur) : barre sans pourcentage.
          this.uploadProgress.set(event.total ? Math.round((100 * event.loaded) / event.total) : null);
        } else if (event.type === HttpEventType.Response) {
          // 4a. Réponse 201 : réussite, formulaire vidé, retour à la page 1 pour voir la nouvelle piste.
          console.debug('[TracksPage] Envoi terminé', event.status, file.name);
          this.uploadState.set('success');
          this.uploadMessage.set(`« ${event.body?.title ?? title} » a bien été ajouté.`);
          this.title.enable();
          this.title.setValue('');
          this.visibility.enable();
          this.visibility.setValue('private');
          this.clearFile();
          this.page.set(1);
          this.load();
        }
      },
      // 4b. Échec : message selon le statut. Seuls le statut et le nom du fichier sont journalisés.
      error: (error: unknown) => {
        const status = error instanceof HttpErrorResponse ? error.status : 0;
        console.error('[TracksPage] Envoi impossible', status, file.name);
        this.uploadState.set('error');
        this.uploadMessage.set(this.uploadErrorMessage(error, status));
        this.title.enable();
        this.visibility.enable();
      },
    });
  }

  /** Message d'échec de l'upload selon le statut HTTP. */
  private uploadErrorMessage(error: unknown, status: number): string {
    switch (status) {
      case 0:
        return 'Serveur injoignable. Vérifiez que le backend est lancé.';
      case 400:
        // Multer refuse un fichier de plus de 25 Mo avec un 400 « File too large » (pas un 413).
        if (this.serverMessage(error, '') === 'File too large') return 'Fichier trop volumineux : 25 Mo maximum.';
        return `Fichier refusé : ${this.serverMessage(error, 'format non accepté')}.`;
      case 401:
        return 'Session expirée. Reconnectez-vous.';
      case 413:
        return 'Fichier trop volumineux : 25 Mo maximum.';
      default:
        return 'Envoi impossible. Réessayez.';
    }
  }

  /** Bouton lecture d'une carte : délégué au lecteur global. */
  playOrToggle(track: Track): void {
    this.player.playOrToggle(track);
  }

  /** DELETE /api/tracks/:id après confirmation, puis rechargement de la page courante. */
  remove(track: Track): void {
    // 1. Une seule suppression à la fois : pas de double clic ni de rechargements croisés.
    if (this.deletingId() !== null) return;
    // 2. Confirmation : annuler n'envoie aucune requête.
    if (!confirm(`Supprimer définitivement « ${track.title} » ?`)) return;

    // 3. Début de la suppression : bouton désactivé, libellé « Suppression… ».
    this.deletingId.set(track.id);
    this.service.deleteTrack(track.id).subscribe({
      // 4a. 204 : piste supprimée côté serveur.
      next: () => {
        console.debug('[TracksPage] Piste supprimée', track.id);
        this.deletingId.set(null);
        this.snackBar.open(`« ${track.title} » a été supprimée.`, 'Fermer', { duration: 4000 });
        this.afterRemoval(track);
      },
      // 4b. Échec : message selon le statut HTTP.
      error: (error) => {
        console.error('[TracksPage] Suppression impossible', error);
        this.deletingId.set(null);
        const status = error instanceof HttpErrorResponse ? error.status : 0;
        if (status === 404) {
          // Déjà supprimée (autre onglet) ou piste d'un autre compte : le backend ne distingue pas
          // les deux cas. Pour cet utilisateur la piste n'existe plus : elle doit quitter l'écran.
          this.snackBar.open('Cette piste n’existe plus ou ne vous appartient pas.', 'Fermer', { duration: 5000 });
          this.afterRemoval(track);
        } else if (status === 401) {
          // L'intercepteur a déjà vidé la session et redirigé vers /login.
          this.snackBar.open('Session expirée. Reconnectez-vous.', 'Fermer', { duration: 5000 });
        } else {
          // Serveur injoignable ou erreur serveur : la liste reste affichée pour pouvoir réessayer.
          this.snackBar.open('Suppression impossible. Réessayez plus tard.', 'Fermer', { duration: 5000 });
        }
      },
    });
  }

  /**
   * PATCH /api/tracks/:id : rend une piste publique ou privée.
   * Mise à jour optimiste : la carte change tout de suite ; en cas d'échec, elle revient
   * à l'état précédent et un message explique pourquoi.
   */
  toggleVisibility(track: Track): void {
    if (this.visibilityPendingId() !== null) return;
    const previous = track.visibility ?? 'private';
    const next: Visibility = previous === 'public' ? 'private' : 'public';

    this.visibilityPendingId.set(track.id);
    this.replaceTrack({ ...track, visibility: next });
    this.service.update(track.id, { visibility: next }).subscribe({
      next: (updated) => {
        console.debug('[TracksPage] Visibilité modifiée', track.id, next);
        this.visibilityPendingId.set(null);
        this.replaceTrack(updated);
        this.snackBar.open(
          next === 'public' ? `« ${track.title} » est maintenant public.` : `« ${track.title} » est maintenant privé.`,
          'Fermer',
          { duration: 3000 },
        );
      },
      error: (error) => {
        console.error('[TracksPage] Visibilité non modifiée', error);
        this.visibilityPendingId.set(null);
        // Retour à l'état précédent : l'écran ne doit jamais mentir sur ce qui est public.
        this.replaceTrack({ ...track, visibility: previous });
        this.snackBar.open(this.serverMessage(error, 'Visibilité non modifiée. Réessayez plus tard.'), 'Fermer', {
          duration: 5000,
        });
      },
    });
  }

  /**
   * Fenêtre « Partager » (mission 20) : visibilité et amis. À la fermeture (bouton, Échap ou clic
   * à côté), la carte reprend l'état final : visibilité et nombre de partages.
   */
  openShare(track: Track): void {
    const ref = this.dialog.open<ShareDialogComponent, ShareDialogData, ShareDialogResult>(ShareDialogComponent, {
      data: { track },
      panelClass: 'glass-dialog',
      width: '480px',
      maxWidth: 'calc(100vw - 2rem)',
      autoFocus: 'first-heading',
    });
    ref.afterClosed().subscribe({
      next: () => {
        const { visibility, shareCount } = ref.componentInstance.result();
        this.replaceTrack({ ...track, visibility, shareCount });
      },
    });
  }

  /**
   * Remplace une piste dans la liste affichée (même position), sans recharger la page.
   * Fusion avec l'ancienne : PATCH ne renvoie pas shareCount, qui doit rester affiché.
   */
  private replaceTrack(track: Track): void {
    this.tracks.update((tracks) => tracks.map((t) => (t.id === track.id ? { ...t, ...track } : t)));
  }

  // Affichage partagé avec « Découvrir » (shared/utils/track-format.ts).
  readonly formatOf = formatOf;
  readonly formatSize = formatSize;

  /** Piste absente du serveur : arrêt du lecteur si besoin, puis rechargement de la page. */
  private afterRemoval(track: Track): void {
    this.player.stopIfCurrent(track);
    // Dernière piste de la page (hors page 1) : la page deviendrait vide, on recule d'une page.
    if (this.tracks().length === 1 && this.page() > 1) this.page.update((page) => page - 1);
    this.load();
  }

  /** Fichier refusé : message d'erreur et sélection annulée. */
  private rejectFile(message: string): void {
    this.uploadState.set('error');
    this.uploadMessage.set(message);
    this.clearFile();
  }

  private clearFile(): void {
    this.file.set(null);
    // Le signal ne suffit pas : le champ natif garderait le nom du fichier affiché.
    this.fileInput().nativeElement.value = '';
  }

  /** Message d'erreur du backend s'il existe, sinon message par défaut. */
  private serverMessage(error: unknown, fallback: string): string {
    if (error instanceof HttpErrorResponse) {
      if (error.status === 0) return 'Serveur injoignable. Vérifiez que le backend est lancé.';
      const message: unknown = error.error?.message;
      if (typeof message === 'string' && message) return message;
    }
    return fallback;
  }
}
