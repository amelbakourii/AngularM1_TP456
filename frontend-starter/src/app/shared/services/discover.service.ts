import { inject, Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Page } from '../models/page.model';
import { Track } from '../models/track.model';

/** Périmètre de recherche : tout, mes fichiers, fichiers publics, partagés avec moi (mission 20). */
export type SearchScope = 'all' | 'mine' | 'public' | 'shared';

export const SEARCH_SCOPES: readonly { id: SearchScope; label: string }[] = [
  { id: 'all', label: 'Tout' },
  { id: 'mine', label: 'Mes fichiers' },
  { id: 'public', label: 'Publics' },
  { id: 'shared', label: 'Partagés avec moi' },
];

/** Même limite que le backend (MAX_QUERY_LENGTH). */
export const MAX_QUERY_LENGTH = 100;

export interface SearchParams {
  q: string;
  scope: SearchScope;
  page: number;
  limit: number;
}

/** Requêtes HTTP de la page « Découvrir » (mission 18). */
@Injectable({ providedIn: 'root' })
export class DiscoverService {
  private readonly http = inject(HttpClient);

  /** GET /api/search : pistes dont le titre ou le nom de fichier contient q (sans casse ni accents). */
  search({ q, scope, page, limit }: SearchParams) {
    // q vide : paramètre omis (tout le périmètre).
    const params: Record<string, string | number> = { scope, page, limit };
    if (q) params['q'] = q;
    return this.http.get<Page<Track>>('/api/search', { params });
  }

  /** GET /api/discover/recent : dernières pistes publiques, tous utilisateurs confondus. */
  recent(limit = 8) {
    return this.http.get<Track[]>('/api/discover/recent', { params: { limit } });
  }
}
