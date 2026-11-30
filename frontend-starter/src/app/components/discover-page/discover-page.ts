import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { ActivatedRoute, ParamMap, Router } from '@angular/router';
import { MatPaginator, MatPaginatorIntl, PageEvent } from '@angular/material/paginator';
import { catchError, debounceTime, distinctUntilChanged, map, of, switchMap, tap } from 'rxjs';
import { Track } from '../../shared/models/track.model';
import {
  DiscoverService,
  MAX_QUERY_LENGTH,
  SEARCH_SCOPES,
  SearchParams,
  SearchScope,
} from '../../shared/services/discover.service';
import { TrackTileComponent } from '../track-tile/track-tile';
import { FrenchPaginatorIntl } from '../tracks-page/tracks-page';

/** Délai après la dernière frappe avant de chercher : réactif, sans une requête par touche. */
export const SEARCH_DEBOUNCE_MS = 300;
const PAGE_SIZE = 12;

/** Résultat d'une recherche, ou erreur : la page n'est jamais bloquée. */
type SearchResult = { ok: true; items: Track[]; total: number; pages: number } | { ok: false };

/**
 * URL → paramètres de recherche valides (une URL partagée ou modifiée à la main peut contenir n'importe quoi).
 * L'URL est la seule source de vérité : rechercher, filtrer ou changer de page modifie l'URL,
 * et c'est le changement d'URL qui déclenche la requête.
 */
export function searchParamsFrom(params: ParamMap): SearchParams {
  const scope = params.get('scope');
  return {
    q: (params.get('q') ?? '').trim().slice(0, MAX_QUERY_LENGTH),
    scope: SEARCH_SCOPES.some((s) => s.id === scope) ? (scope as SearchScope) : 'all',
    page: Math.max(1, Math.floor(Number(params.get('page'))) || 1),
    limit: PAGE_SIZE,
  };
}

/**
 * Page « Découvrir » (mission 18) : recherche pendant la frappe, filtres, pagination,
 * et pistes publiques récemment ajoutées.
 */
@Component({
  selector: 'app-discover-page',
  imports: [ReactiveFormsModule, MatPaginator, TrackTileComponent],
  providers: [{ provide: MatPaginatorIntl, useClass: FrenchPaginatorIntl }],
  templateUrl: './discover-page.html',
  styleUrl: './discover-page.css',
})
export class DiscoverPageComponent {
  private readonly discover = inject(DiscoverService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  readonly scopes = SEARCH_SCOPES;
  readonly maxLength = MAX_QUERY_LENGTH;
  readonly pageSize = PAGE_SIZE;

  /** Paramètres courants, lus dans l'URL. */
  readonly params = signal<SearchParams>(searchParamsFrom(this.route.snapshot.queryParamMap));
  readonly query = new FormControl(this.params().q, { nonNullable: true });

  readonly results = signal<Track[]>([]);
  readonly total = signal(0);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);

  readonly recent = signal<Track[]>([]);
  readonly recentLoading = signal(true);
  readonly recentError = signal(false);

  /** Annonce pour les lecteurs d'écran (aria-live) : nombre de résultats. */
  readonly announcement = computed(() => {
    if (this.loading()) return 'Recherche…';
    if (this.error()) return '';
    const n = this.total();
    return n === 0 ? 'Aucun morceau trouvé' : `${n} morceau${n > 1 ? 'x' : ''} trouvé${n > 1 ? 's' : ''}`;
  });

  /** Titre de la liste de résultats. */
  readonly resultsTitle = computed(() => {
    const { q, scope } = this.params();
    if (q) return `Résultats pour « ${q} »`;
    return { all: 'Tous les morceaux', mine: 'Mes fichiers', public: 'Morceaux publics', shared: 'Partagés avec moi' }[scope];
  });

  constructor() {
    // 1. Frappe : 300 ms après la dernière touche, la recherche est écrite dans l'URL.
    this.query.valueChanges
      .pipe(
        debounceTime(SEARCH_DEBOUNCE_MS),
        map((q) => q.trim()),
        distinctUntilChanged(),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({ next: (q) => this.navigate({ q, page: 1 }) });

    // 2. URL → requête. switchMap annule la requête précédente si une nouvelle recherche arrive :
    //    une réponse lente ne peut pas écraser une réponse plus récente.
    this.route.queryParamMap
      .pipe(
        map(searchParamsFrom),
        distinctUntilChanged((a, b) => a.q === b.q && a.scope === b.scope && a.page === b.page),
        tap((params) => {
          this.params.set(params);
          // Retour arrière du navigateur : le champ reflète l'URL (sans relancer de recherche).
          if (this.query.value.trim() !== params.q) this.query.setValue(params.q, { emitEvent: false });
          this.loading.set(true);
          this.error.set(null);
        }),
        switchMap((params) =>
          this.discover.search(params).pipe(
            map((page): SearchResult => ({ ok: true, items: page.items, total: page.total, pages: page.pages })),
            catchError((error: unknown) => {
              console.error('[Discover] Recherche impossible', error);
              return of<SearchResult>({ ok: false });
            }),
          ),
        ),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (result) => {
          this.loading.set(false);
          if (!result.ok) {
            this.results.set([]);
            this.total.set(0);
            this.error.set('Recherche impossible. Vérifiez votre connexion et réessayez.');
            return;
          }
          console.debug('[Discover] Résultats', result.items.length, '/', result.total);
          this.results.set(result.items);
          this.total.set(result.total);
        },
      });

    this.loadRecent();
  }

  /** Filtre choisi : retour à la page 1. */
  setScope(scope: SearchScope): void {
    if (scope !== this.params().scope) this.navigate({ scope, page: 1 });
  }

  /** Bouton « Effacer » du champ de recherche. */
  clear(): void {
    this.query.setValue('', { emitEvent: false });
    this.navigate({ q: '', page: 1 });
  }

  onPage(event: PageEvent): void {
    this.navigate({ page: event.pageIndex + 1 });
  }

  /** GET /api/discover/recent : pistes publiques récentes (affichées quand le champ est vide). */
  loadRecent(): void {
    this.recentLoading.set(true);
    this.recentError.set(false);
    this.discover
      .recent()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (tracks) => {
          this.recent.set(tracks);
          this.recentLoading.set(false);
        },
        error: (error) => {
          console.error('[Discover] Pistes récentes indisponibles', error);
          this.recentLoading.set(false);
          this.recentError.set(true);
        },
      });
  }

  /**
   * Met à jour l'URL (et donc la recherche). Valeurs par défaut omises pour une URL propre :
   * /discover plutôt que /discover?q=&scope=all&page=1. replaceUrl : taper une recherche
   * ne remplit pas l'historique du navigateur d'une entrée par mot.
   */
  private navigate(changes: Partial<Pick<SearchParams, 'q' | 'scope' | 'page'>>): void {
    const next = { ...this.params(), ...changes };
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: {
        q: next.q || null,
        scope: next.scope === 'all' ? null : next.scope,
        page: next.page > 1 ? next.page : null,
      },
      replaceUrl: true,
    });
  }
}
