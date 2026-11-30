import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Activity, FriendsOverview, UserResult } from '../../shared/models/friend.model';
import { AuthService } from '../../shared/services/auth.service';
import { PlayerService } from '../../shared/services/player.service';
import { relativeTime } from '../../shared/utils/relative-time';
import { FriendsPageComponent, USER_SEARCH_DEBOUNCE_MS } from './friends-page';

const overview: FriendsOverview = {
  friends: [{ id: 'u2', name: 'Tom', since: '2026-11-01T10:00:00.000Z' }],
  incoming: [{ id: 'r1', user: { id: 'u3', name: 'Sam' }, createdAt: '2026-11-02T10:00:00.000Z' }],
  outgoing: [{ id: 'r2', user: { id: 'u4', name: 'Zoé' }, createdAt: '2026-11-03T10:00:00.000Z' }],
};
const empty: FriendsOverview = { friends: [], incoming: [], outgoing: [] };
const funk = {
  id: 't9',
  title: 'Funk en Mi',
  originalName: 'funk.mp3',
  mimeType: 'audio/mpeg',
  size: 10,
  visibility: 'public' as const,
  createdAt: '2026-11-30T10:00:00.000Z',
};
const feed: Activity[] = [
  { id: 'shared:1', type: 'shared', date: '2026-11-30T12:00:00.000Z', user: { id: 'u2', name: 'Tom' }, track: funk },
  { id: 'friend:2', type: 'friend', date: '2026-11-29T12:00:00.000Z', user: { id: 'u2', name: 'Tom' }, track: null },
];

describe('relativeTime', () => {
  const now = new Date('2026-11-30T12:00:00.000Z').getTime();
  it('à l’instant, minutes, heures, hier, semaines', () => {
    expect(relativeTime('2026-11-30T11:59:40.000Z', now)).toBe('à l’instant');
    expect(relativeTime('2026-11-30T11:55:00.000Z', now)).toBe('il y a 5 minutes');
    expect(relativeTime('2026-11-30T09:00:00.000Z', now)).toBe('il y a 3 heures');
    expect(relativeTime('2026-11-29T12:00:00.000Z', now)).toBe('hier');
    expect(relativeTime('2026-11-09T12:00:00.000Z', now)).toBe('il y a 3 semaines');
    expect(relativeTime('pas une date', now)).toBe('');
  });
});

describe('FriendsPageComponent', () => {
  let harness: RouterTestingHarness;
  let httpMock: HttpTestingController;
  let component: FriendsPageComponent;
  const snackBarMock = { open: vi.fn() };

  const el = () => harness.routeNativeElement!;
  const query = (selector: string) => el().querySelector(selector) as HTMLElement | null;
  const queryAll = (selector: string) => Array.from(el().querySelectorAll<HTMLElement>(selector));
  const button = (label: string) => query(`button[aria-label="${label}"]`) as HTMLButtonElement;
  const tab = (id: string) => query(`#tab-${id}`) as HTMLButtonElement;

  /** Ouvre la page ; répond aux chargements (amis, et activité si l'onglet Activité est ouvert). */
  async function open(url = '/friends', data: FriendsOverview = overview, activity: Activity[] = feed) {
    component = await harness.navigateByUrl(url, FriendsPageComponent);
    for (const req of httpMock.match('/api/friends')) req.flush(data);
    for (const req of httpMock.match((r) => r.url === '/api/activity')) req.flush(activity);
    harness.detectChanges();
  }

  beforeEach(async () => {
    snackBarMock.open.mockReset();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: 'friends', component: FriendsPageComponent }]),
        // Pas de token : le service ne charge rien tout seul, seule la page déclenche les requêtes.
        { provide: AuthService, useValue: { token: signal(null) } },
        { provide: MatSnackBar, useValue: snackBarMock },
      ],
    });
    httpMock = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
  });

  afterEach(() => {
    httpMock.verify();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('activité par défaut : partages et nouvelles amitiés, dates relatives, lecture d’un morceau', async () => {
    await open();
    expect(tab('activity').getAttribute('aria-selected')).toBe('true');
    const items = queryAll('.feed li');
    expect(items.map((li) => li.querySelector('.feed-text span')?.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
      'Tom a partagé Funk en Mi avec vous',
      'Vous êtes maintenant ami avec Tom',
    ]);
    expect(items[0].querySelector('time')?.getAttribute('datetime')).toBe(feed[0].date);
    // Pas de bouton lecture pour une nouvelle amitié.
    expect(items[1].querySelector('button')).toBeNull();

    const play = vi.spyOn(TestBed.inject(PlayerService), 'playOrToggle').mockImplementation(() => undefined);
    button('Lire Funk en Mi').click();
    expect(play).toHaveBeenCalledWith(funk);
  });

  it('activité vide : invitation à ajouter des amis ; erreur : Réessayer', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await open('/friends', overview, []);
    expect(query('.feed .empty-state')?.textContent).toContain('Rien de neuf');

    component.selectTab('friends');
    component.selectTab('activity');
    httpMock.expectOne((r) => r.url === '/api/activity').error(new ProgressEvent('error'));
    harness.detectChanges();
    expect(query('[role="alert"]')?.textContent).toContain('Activité indisponible');
    (query('[role="alert"] button') as HTMLButtonElement).click();
    httpMock.expectOne((r) => r.url === '/api/activity').flush(feed);
    harness.detectChanges();
    expect(queryAll('.feed li')).toHaveLength(2);
  });

  it('onglet dans l’URL : « Mes amis », compteurs, attributs ARIA', async () => {
    await open('/friends?tab=friends');
    expect(tab('friends').getAttribute('aria-selected')).toBe('true');
    expect(tab('friends').getAttribute('tabindex')).toBe('0');
    expect(tab('requests').getAttribute('tabindex')).toBe('-1');
    expect(tab('requests').textContent).toContain('1');
    expect(query('#panel-friends')?.getAttribute('aria-labelledby')).toBe('tab-friends');
    expect(query('.people li')?.textContent).toContain('Tom');
    expect(query('.avatar')?.textContent?.trim()).toBe('T');
  });

  it('clavier : flèches et Fin changent d’onglet, déplacent le focus et l’URL', async () => {
    await open('/friends?tab=friends');
    tab('friends').focus();
    tab('friends').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    harness.detectChanges();
    await harness.fixture.whenStable();
    expect(component.tab()).toBe('requests');
    expect(document.activeElement).toBe(tab('requests'));
    expect(TestBed.inject(Router).url).toBe('/friends?tab=requests');

    tab('requests').dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    expect(component.tab()).toBe('add');
    // Dernier onglet + flèche droite : retour au premier (Activité), qui se charge.
    tab('add').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(component.tab()).toBe('activity');
    httpMock.expectOne((r) => r.url === '/api/activity').flush(feed);
  });

  it('invitations reçues : accepter → POST, liste rechargée, message', async () => {
    await open('/friends?tab=requests');
    expect(queryAll('.people li').map((li) => li.querySelector('b')?.textContent)).toEqual(['Sam', 'Zoé']);
    button('Accepter l’invitation de Sam').click();
    httpMock.expectOne({ method: 'POST', url: '/api/friends/requests/r1/accept' }).flush({ id: 'u3', name: 'Sam', since: '' });
    httpMock.expectOne('/api/friends').flush({ ...overview, incoming: [] });
    harness.detectChanges();
    expect(snackBarMock.open).toHaveBeenCalledWith('Vous êtes maintenant ami avec Sam.', 'Fermer', { duration: 4000 });
    expect(query('.people li')?.textContent).toContain('Aucune invitation reçue');
  });

  it('refuser une invitation reçue, annuler une invitation envoyée : DELETE', async () => {
    await open('/friends?tab=requests');
    button('Refuser l’invitation de Sam').click();
    httpMock.expectOne({ method: 'DELETE', url: '/api/friends/requests/r1' }).flush(null);
    httpMock.expectOne('/api/friends').flush(overview);
    expect(snackBarMock.open).toHaveBeenCalledWith('Invitation de Sam refusée.', 'Fermer', { duration: 4000 });

    button('Annuler l’invitation à Zoé').click();
    httpMock.expectOne({ method: 'DELETE', url: '/api/friends/requests/r2' }).flush(null);
    httpMock.expectOne('/api/friends').flush(overview);
  });

  it('retirer un ami : confirmation ; refus = aucune requête', async () => {
    await open('/friends?tab=friends');
    const confirmSpy = vi.spyOn(globalThis, 'confirm').mockReturnValue(false);
    button('Retirer Tom de mes amis').click();
    httpMock.expectNone({ method: 'DELETE' });

    confirmSpy.mockReturnValue(true);
    button('Retirer Tom de mes amis').click();
    expect(confirmSpy.mock.lastCall?.[0]).toContain('partagés entre vous');
    httpMock.expectOne({ method: 'DELETE', url: '/api/friends/u2' }).flush(null);
    httpMock.expectOne('/api/friends').flush(empty);
    harness.detectChanges();
    expect(query('.empty-state')?.textContent).toContain('pas encore d’amis');
  });

  it('ajouter : recherche après 300 ms (2 lettres minimum), boutons selon la relation, invitation', async () => {
    await open('/friends?tab=add');
    vi.useFakeTimers();
    component.query.setValue('l');
    await vi.advanceTimersByTimeAsync(USER_SEARCH_DEBOUNCE_MS);
    httpMock.expectNone((req) => req.url === '/api/users/search');
    harness.detectChanges();
    expect(query('[aria-live="polite"]')?.textContent).toContain('au moins 2 lettres');

    component.query.setValue('le');
    await vi.advanceTimersByTimeAsync(USER_SEARCH_DEBOUNCE_MS);
    const users: UserResult[] = [
      { id: 'u5', name: 'Léa', username: 'lea_guitare', relation: 'none', requestId: null },
      { id: 'u6', name: 'Léon', relation: 'outgoing', requestId: 'r6' },
      { id: 'u7', name: 'Lélia', relation: 'incoming', requestId: 'r7' },
      { id: 'u8', name: 'Leila', relation: 'friends', requestId: null },
    ];
    httpMock.expectOne('/api/users/search?q=le').flush(users);
    harness.detectChanges();
    expect(query('[aria-live="polite"]')?.textContent).toContain('4 résultats');
    expect(button('Annuler l’invitation à Léon')).not.toBeNull();
    expect(button('Accepter l’invitation de Lélia')).not.toBeNull();
    expect(queryAll('.people li')[3].textContent).toContain('Ami');
    // Le pseudo distingue deux personnes de même nom.
    expect(queryAll('.people li')[0].querySelector('.handle')?.textContent).toBe('@lea_guitare');

    button('Inviter Léa').click();
    httpMock.expectOne({ method: 'POST', url: '/api/friends/requests' }).flush({ id: 'r9', status: 'pending', user: {} });
    httpMock.expectOne('/api/friends').flush(overview);
    expect(snackBarMock.open).toHaveBeenCalledWith('Invitation envoyée à Léa.', 'Fermer', { duration: 4000 });
    // Les boutons de la recherche suivent la nouvelle relation.
    httpMock
      .expectOne('/api/users/search?q=le')
      .flush([{ ...users[0], relation: 'outgoing', requestId: 'r9' }]);
    harness.detectChanges();
    expect(button('Annuler l’invitation à Léa')).not.toBeNull();
  });

  it('erreur d’action : message du serveur et resynchronisation', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await open('/friends?tab=requests');
    button('Accepter l’invitation de Sam').click();
    httpMock
      .expectOne({ method: 'POST', url: '/api/friends/requests/r1/accept' })
      .flush({ message: 'Invitation inconnue' }, { status: 404, statusText: 'Not Found' });
    expect(snackBarMock.open).toHaveBeenCalledWith('Invitation inconnue', 'Fermer', { duration: 5000 });
    httpMock.expectOne('/api/friends').flush({ ...overview, incoming: [] });
    expect(component.pendingId()).toBeNull();
  });

  it('chargement impossible : message et bouton Réessayer', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    component = await harness.navigateByUrl('/friends?tab=friends', FriendsPageComponent);
    httpMock.expectOne('/api/friends').error(new ProgressEvent('error'));
    harness.detectChanges();
    expect(query('[role="alert"]')?.textContent).toContain('Impossible de charger vos amis');
    (query('[role="alert"] button') as HTMLButtonElement).click();
    httpMock.expectOne('/api/friends').flush(overview);
    harness.detectChanges();
    expect(query('[role="alert"]')).toBeNull();
  });
});
