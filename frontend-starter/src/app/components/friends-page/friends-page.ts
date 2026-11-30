import { Component, DestroyRef, ElementRef, inject, signal, viewChildren } from '@angular/core';
import { DatePipe } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { MatSnackBar } from '@angular/material/snack-bar';
import { catchError, debounceTime, distinctUntilChanged, map, Observable, of, Subject, switchMap } from 'rxjs';
import { Activity, Friend, FriendRequest, UserResult } from '../../shared/models/friend.model';
import { FriendService } from '../../shared/services/friend.service';
import { PlayerService } from '../../shared/services/player.service';
import { hueOf, initialOf } from '../../shared/utils/avatar';
import { relativeTime } from '../../shared/utils/relative-time';

/** Onglets de la page. « Activité » (mission 21) est le premier et l'onglet par défaut. */
export type FriendsTab = 'activity' | 'friends' | 'requests' | 'add';

export const FRIENDS_TABS: readonly { id: FriendsTab; label: string }[] = [
  { id: 'activity', label: 'Activité' },
  { id: 'friends', label: 'Mes amis' },
  { id: 'requests', label: 'Invitations' },
  { id: 'add', label: 'Ajouter' },
];

/** Délai après la dernière frappe avant de chercher un utilisateur. */
export const USER_SEARCH_DEBOUNCE_MS = 300;
/** Même minimum que le backend : on ne liste pas tous les inscrits. */
export const MIN_USER_QUERY = 2;

/** Recherche d'utilisateurs : résultats, ou erreur. */
type UserSearch = { ok: true; users: UserResult[] } | { ok: false };

/**
 * Page « Amis » (mission 19) : liste d'amis, invitations reçues et envoyées, recherche
 * d'utilisateurs à inviter. Onglets accessibles (motif WAI-ARIA « tabs » : flèches, Début, Fin).
 */
@Component({
  selector: 'app-friends-page',
  imports: [ReactiveFormsModule, DatePipe],
  templateUrl: './friends-page.html',
  styleUrl: './friends-page.css',
})
export class FriendsPageComponent {
  readonly service = inject(FriendService);
  readonly player = inject(PlayerService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly tabButtons = viewChildren<ElementRef<HTMLButtonElement>>('tabButton');

  readonly tabs = FRIENDS_TABS;
  readonly tab = signal<FriendsTab>(this.initialTab());
  readonly loading = signal(true);
  readonly loadError = signal<string | null>(null);
  /** Action en cours (identifiant de la personne ou de l'invitation) : boutons désactivés. */
  readonly pendingId = signal<string | null>(null);

  readonly query = new FormControl('', { nonNullable: true });
  readonly users = signal<UserResult[]>([]);
  readonly searching = signal(false);
  readonly searchError = signal(false);
  private readonly searchTrigger = new Subject<string>();

  // Fil d'activité, chargé à l'ouverture de l'onglet (et rechargé à chaque retour sur l'onglet).
  readonly activity = signal<Activity[]>([]);
  readonly activityLoading = signal(false);
  readonly activityError = signal(false);
  readonly relativeTime = relativeTime;

  readonly initialOf = initialOf;
  readonly hueOf = hueOf;
  readonly minQuery = MIN_USER_QUERY;

  constructor() {
    this.reload();
    if (this.tab() === 'activity') this.loadActivity();

    // Frappe → (300 ms) → recherche. switchMap annule la recherche précédente.
    this.query.valueChanges
      .pipe(
        debounceTime(USER_SEARCH_DEBOUNCE_MS),
        map((q) => q.trim()),
        distinctUntilChanged(),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({ next: (q) => this.searchTrigger.next(q) });

    this.searchTrigger
      .pipe(
        switchMap((q) => {
          if (q.length < MIN_USER_QUERY) return of<UserSearch>({ ok: true, users: [] });
          this.searching.set(true);
          return this.service.searchUsers(q).pipe(
            map((users): UserSearch => ({ ok: true, users })),
            catchError((error: unknown) => {
              console.error('[FriendsPage] Recherche d’utilisateurs impossible', error);
              return of<UserSearch>({ ok: false });
            }),
          );
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (result) => {
          this.searching.set(false);
          this.searchError.set(!result.ok);
          this.users.set(result.ok ? result.users : []);
        },
      });
  }

  /** GET /api/friends (bouton « Réessayer » compris). */
  reload(): void {
    this.loading.set(true);
    this.loadError.set(null);
    this.service
      .load()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => this.loading.set(false),
        error: (error) => {
          console.error('[FriendsPage] Chargement impossible', error);
          this.loading.set(false);
          this.loadError.set('Impossible de charger vos amis.');
        },
      });
  }

  /** GET /api/activity : fil d'activité des amis. */
  loadActivity(): void {
    this.activityLoading.set(true);
    this.activityError.set(false);
    this.service
      .activity()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (items) => {
          this.activity.set(items);
          this.activityLoading.set(false);
        },
        error: (error) => {
          console.error('[FriendsPage] Activité indisponible', error);
          this.activityLoading.set(false);
          this.activityError.set(true);
        },
      });
  }

  /** Onglet choisi : écrit dans l'URL (/friends?tab=requests) pour pouvoir y revenir par un lien. */
  selectTab(tab: FriendsTab, focus = false): void {
    this.tab.set(tab);
    if (tab === 'activity') this.loadActivity();
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { tab: tab === 'activity' ? null : tab },
      replaceUrl: true,
    });
    if (focus) this.tabButtons()[this.tabs.findIndex((t) => t.id === tab)]?.nativeElement.focus();
  }

  /** Clavier des onglets (WAI-ARIA) : flèches gauche/droite (en boucle), Début, Fin. */
  onTabKeydown(event: KeyboardEvent): void {
    const index = this.tabs.findIndex((t) => t.id === this.tab());
    const last = this.tabs.length - 1;
    const next = { ArrowRight: index === last ? 0 : index + 1, ArrowLeft: index === 0 ? last : index - 1, Home: 0, End: last }[
      event.key
    ];
    if (next === undefined) return;
    event.preventDefault();
    this.selectTab(this.tabs[next].id, true);
  }

  invite(user: UserResult): void {
    this.run(user.id, this.service.invite(user.id), (status) =>
      status === 'accepted' ? `Vous êtes maintenant ami avec ${user.name}.` : `Invitation envoyée à ${user.name}.`,
    );
  }

  accept(request: FriendRequest): void {
    this.run(request.id, this.service.accept(request.id), () => `Vous êtes maintenant ami avec ${request.user.name}.`);
  }

  decline(request: FriendRequest): void {
    this.run(request.id, this.service.dismiss(request.id), () => `Invitation de ${request.user.name} refusée.`);
  }

  cancel(request: FriendRequest): void {
    this.run(request.id, this.service.dismiss(request.id), () => `Invitation à ${request.user.name} annulée.`);
  }

  /** Depuis la recherche : accepter ou annuler l'invitation en attente avec cette personne. */
  acceptFromSearch(user: UserResult): void {
    if (!user.requestId) return;
    this.run(user.id, this.service.accept(user.requestId), () => `Vous êtes maintenant ami avec ${user.name}.`);
  }

  cancelFromSearch(user: UserResult): void {
    if (!user.requestId) return;
    this.run(user.id, this.service.dismiss(user.requestId), () => `Invitation à ${user.name} annulée.`);
  }

  /** Retirer un ami, après confirmation (les partages entre vous s'arrêtent aussi). */
  remove(friend: Friend): void {
    if (!confirm(`Retirer ${friend.name} de vos amis ? Les morceaux partagés entre vous ne seront plus accessibles.`)) {
      return;
    }
    this.run(friend.id, this.service.remove(friend.id), () => `${friend.name} a été retiré de vos amis.`);
  }

  /** Une action à la fois : boutons désactivés, message de succès ou d'erreur, recherche actualisée. */
  private run<T>(id: string, action: Observable<T>, success: (result: T) => string): void {
    if (this.pendingId() !== null) return;
    this.pendingId.set(id);
    action.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (result) => {
        this.pendingId.set(null);
        this.snackBar.open(success(result), 'Fermer', { duration: 4000 });
        // Les relations ont changé : les boutons de la recherche doivent suivre.
        this.searchTrigger.next(this.query.value.trim());
      },
      error: (error: unknown) => {
        console.error('[FriendsPage] Action impossible', error);
        this.pendingId.set(null);
        this.snackBar.open(this.errorMessage(error), 'Fermer', { duration: 5000 });
        // L'état a pu changer ailleurs (autre onglet, l'autre personne a répondu) : on resynchronise.
        this.reload();
        this.searchTrigger.next(this.query.value.trim());
      },
    });
  }

  private errorMessage(error: unknown): string {
    if (error instanceof HttpErrorResponse) {
      if (error.status === 0) return 'Serveur injoignable. Réessayez plus tard.';
      const message: unknown = error.error?.message;
      if (typeof message === 'string' && message) return message;
    }
    return 'Action impossible. Réessayez plus tard.';
  }

  private initialTab(): FriendsTab {
    const tab = this.route.snapshot.queryParamMap.get('tab');
    return FRIENDS_TABS.some((t) => t.id === tab) ? (tab as FriendsTab) : 'activity';
  }
}
