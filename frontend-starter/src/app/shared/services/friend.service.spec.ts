import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FriendsOverview } from '../models/friend.model';
import { hueOf, initialOf } from '../utils/avatar';
import { AuthService } from './auth.service';
import { FriendService } from './friend.service';

const overview: FriendsOverview = {
  friends: [{ id: 'u2', name: 'Tom', since: '2026-11-01T10:00:00.000Z' }],
  incoming: [{ id: 'r1', user: { id: 'u3', name: 'Sam' }, createdAt: '2026-11-02T10:00:00.000Z' }],
  outgoing: [],
};

describe('avatar', () => {
  it('initiale en majuscule, « ? » si vide ; couleur stable et dans 0..359', () => {
    expect(initialOf('  léa')).toBe('L');
    expect(initialOf('')).toBe('?');
    expect(hueOf('Léa')).toBe(hueOf('Léa'));
    expect(hueOf('Léa')).not.toBe(hueOf('Tom'));
    expect(hueOf('Un nom assez long pour déborder')).toBeLessThan(360);
  });
});

describe('FriendService', () => {
  let service: FriendService;
  let httpMock: HttpTestingController;
  const token = signal<string | null>(null);

  beforeEach(() => {
    token.set(null);
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: AuthService, useValue: { token } }],
    });
    service = TestBed.inject(FriendService);
    httpMock = TestBed.inject(HttpTestingController);
    TestBed.tick();
  });

  afterEach(() => httpMock.verify());

  it('connexion : chargement automatique (pastille du menu) ; déconnexion : tout est vidé', () => {
    token.set('jeton');
    TestBed.tick();
    httpMock.expectOne('/api/friends').flush(overview);
    expect(service.incomingCount()).toBe(1);
    expect(service.friends()[0].name).toBe('Tom');

    token.set(null);
    TestBed.tick();
    expect(service.overview()).toEqual({ friends: [], incoming: [], outgoing: [] });
  });

  it('searchUsers() : GET /api/users/search?q=', () => {
    service.searchUsers('léa').subscribe();
    httpMock.expectOne('/api/users/search?q=l%C3%A9a').flush([]);
  });

  it('invite() : POST puis rechargement de la liste ; renvoie le statut', () => {
    let status: string | undefined;
    service.invite('u3').subscribe((s) => (status = s));
    const req = httpMock.expectOne({ method: 'POST', url: '/api/friends/requests' });
    expect(req.request.body).toEqual({ userId: 'u3' });
    req.flush({ id: 'r9', status: 'accepted', user: { id: 'u3', name: 'Sam' } });
    expect(status).toBeUndefined();
    httpMock.expectOne('/api/friends').flush(overview);
    expect(status).toBe('accepted');
  });

  it('accept(), dismiss(), remove() : bonnes routes, puis rechargement', () => {
    service.accept('r1').subscribe();
    httpMock.expectOne({ method: 'POST', url: '/api/friends/requests/r1/accept' }).flush({ id: 'u3', name: 'Sam', since: '' });
    httpMock.expectOne('/api/friends').flush(overview);

    service.dismiss('r1').subscribe();
    httpMock.expectOne({ method: 'DELETE', url: '/api/friends/requests/r1' }).flush(null);
    httpMock.expectOne('/api/friends').flush(overview);

    service.remove('u2').subscribe();
    httpMock.expectOne({ method: 'DELETE', url: '/api/friends/u2' }).flush(null);
    httpMock.expectOne('/api/friends').flush(overview);
  });
});
