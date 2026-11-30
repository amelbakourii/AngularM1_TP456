import { inject, Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Page } from '../models/page.model';
import { SharedWith, Track } from '../models/track.model';

/** Partage de pistes privées avec des amis (mission 20). */
@Injectable({ providedIn: 'root' })
export class ShareService {
  private readonly http = inject(HttpClient);

  /** GET /api/tracks/:id/shares : amis avec qui ma piste est partagée. */
  list(trackId: string) {
    return this.http.get<SharedWith[]>(`/api/tracks/${trackId}/shares`);
  }

  /** POST /api/tracks/:id/shares : partager avec un ami (sans erreur si c'est déjà fait). */
  share(trackId: string, userId: string) {
    return this.http.post<SharedWith>(`/api/tracks/${trackId}/shares`, { userId });
  }

  /** DELETE /api/tracks/:id/shares/:userId : arrêter le partage, l'ami perd l'accès. */
  unshare(trackId: string, userId: string) {
    return this.http.delete<void>(`/api/tracks/${trackId}/shares/${userId}`);
  }

  /** GET /api/shared-with-me : pistes que mes amis ont partagées avec moi. */
  sharedWithMe(page = 1, limit = 12) {
    return this.http.get<Page<Track>>('/api/shared-with-me', { params: { page, limit } });
  }
}
