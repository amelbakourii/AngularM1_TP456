import { computed, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { map, Observable, switchMap, tap } from 'rxjs';
import { Activity, Friend, FriendsOverview, UserResult } from '../models/friend.model';
import { AuthService } from './auth.service';

const EMPTY: FriendsOverview = { friends: [], incoming: [], outgoing: [] };

/**
 * Amis et invitations (mission 19). Le service garde la liste dans un signal, partagé par
 * la page Amis et le menu (nombre d'invitations reçues). Après chaque action, la liste est
 * rechargée depuis le serveur, qui fait foi.
 */
@Injectable({ providedIn: 'root' })
export class FriendService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);

  readonly overview = signal<FriendsOverview>(EMPTY);
  readonly friends = computed(() => this.overview().friends);
  readonly incoming = computed(() => this.overview().incoming);
  readonly outgoing = computed(() => this.overview().outgoing);
  /** Pastille du menu « Amis ». */
  readonly incomingCount = computed(() => this.incoming().length);

  constructor() {
    // Connexion : chargement (pour la pastille du menu) ; déconnexion : rien ne reste du compte précédent.
    effect(() => {
      const token = this.auth.token();
      untracked(() => {
        if (!token) {
          this.overview.set(EMPTY);
          return;
        }
        this.load().subscribe({
          error: (error) => console.error('[Friends] Chargement des amis impossible', error),
        });
      });
    });
  }

  /** GET /api/friends : amis, invitations reçues et envoyées. */
  load(): Observable<FriendsOverview> {
    return this.http.get<FriendsOverview>('/api/friends').pipe(tap((overview) => this.overview.set(overview)));
  }

  /** GET /api/activity : fil d'activité de mes amis, le plus récent d'abord (mission 21). */
  activity(limit = 20): Observable<Activity[]> {
    return this.http.get<Activity[]>('/api/activity', { params: { limit } });
  }

  /** GET /api/users/search?q= : utilisateurs à inviter (2 caractères minimum côté serveur). */
  searchUsers(q: string): Observable<UserResult[]> {
    return this.http.get<UserResult[]>('/api/users/search', { params: { q } });
  }

  /** POST /api/friends/requests : invitation (ou amitié directe si l'autre m'avait invité). */
  invite(userId: string): Observable<'pending' | 'accepted'> {
    return this.http
      .post<{ status: 'pending' | 'accepted' }>('/api/friends/requests', { userId })
      .pipe(this.thenReload((response) => response.status));
  }

  /** POST /api/friends/requests/:id/accept. */
  accept(requestId: string): Observable<Friend> {
    return this.http
      .post<Friend>(`/api/friends/requests/${requestId}/accept`, {})
      .pipe(this.thenReload((friend) => friend));
  }

  /** DELETE /api/friends/requests/:id : refuser une invitation reçue ou annuler une invitation envoyée. */
  dismiss(requestId: string): Observable<void> {
    return this.http.delete<void>(`/api/friends/requests/${requestId}`).pipe(this.thenReload(() => undefined));
  }

  /** DELETE /api/friends/:userId : retirer un ami. */
  remove(userId: string): Observable<void> {
    return this.http.delete<void>(`/api/friends/${userId}`).pipe(this.thenReload(() => undefined));
  }

  /** Après une action réussie : rechargement de la liste, puis valeur utile de la réponse. */
  private thenReload<T, R>(pick: (response: T) => R) {
    return (source: Observable<T>) =>
      source.pipe(switchMap((response) => this.load().pipe(map(() => pick(response)))));
  }
}
