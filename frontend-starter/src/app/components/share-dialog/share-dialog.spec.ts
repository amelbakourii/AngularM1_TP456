import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FriendsOverview } from '../../shared/models/friend.model';
import { Track } from '../../shared/models/track.model';
import { AuthService } from '../../shared/services/auth.service';
import { ShareService } from '../../shared/services/share.service';
import { ShareDialogComponent } from './share-dialog';

const track: Track = {
  id: 't1',
  title: 'Blues secret',
  originalName: 'blues.mp3',
  mimeType: 'audio/mpeg',
  size: 2048,
  visibility: 'private',
  createdAt: '2026-11-01T10:00:00.000Z',
};
const overview: FriendsOverview = {
  friends: [
    { id: 'u2', name: 'Tom', since: '2026-11-01T10:00:00.000Z' },
    { id: 'u3', name: 'Sam', since: '2026-11-01T10:00:00.000Z' },
  ],
  incoming: [],
  outgoing: [],
};

describe('ShareDialogComponent', () => {
  let fixture: ComponentFixture<ShareDialogComponent>;
  let component: ShareDialogComponent;
  let httpMock: HttpTestingController;
  const dialogRefMock = { close: vi.fn() };
  const el = () => fixture.nativeElement as HTMLElement;
  const switchOf = (label: string) =>
    Array.from(el().querySelectorAll<HTMLButtonElement>('[role="switch"]')).find(
      (b) => el().querySelector(`label[for="${b.id}"]`)?.textContent === label,
    )!;

  /** Ouvre la fenêtre et répond au chargement (amis et partages actuels). */
  function open(shared = [{ id: 'u2', name: 'Tom', sharedAt: '' }], friends = overview): void {
    fixture = TestBed.createComponent(ShareDialogComponent);
    component = fixture.componentInstance;
    httpMock.expectOne('/api/friends').flush(friends);
    httpMock.expectOne('/api/tracks/t1/shares').flush(shared);
    fixture.detectChanges();
  }

  beforeEach(() => {
    dialogRefMock.close.mockReset();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: AuthService, useValue: { token: signal(null) } },
        { provide: MAT_DIALOG_DATA, useValue: { track } },
        { provide: MatDialogRef, useValue: dialogRefMock },
      ],
    });
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
    vi.restoreAllMocks();
  });

  it('titre, visibilité et un interrupteur par ami (allumé si partagé)', () => {
    open();
    expect(el().querySelector('h2')?.textContent).toContain('Partager « Blues secret »');
    expect(switchOf('Rendre public').getAttribute('aria-checked')).toBe('false');
    expect(switchOf('Partager avec Tom').getAttribute('aria-checked')).toBe('true');
    expect(switchOf('Partager avec Sam').getAttribute('aria-checked')).toBe('false');
  });

  it('allumer : POST ; éteindre : DELETE (arrêt du partage) ; résultat = nombre de partages', () => {
    open();
    switchOf('Partager avec Sam').click();
    const post = httpMock.expectOne({ method: 'POST', url: '/api/tracks/t1/shares' });
    expect(post.request.body).toEqual({ userId: 'u3' });
    post.flush({ id: 'u3', name: 'Sam', sharedAt: '' });
    expect(component.result()).toEqual({ visibility: 'private', shareCount: 2 });

    fixture.detectChanges();
    switchOf('Partager avec Tom').click();
    httpMock.expectOne({ method: 'DELETE', url: '/api/tracks/t1/shares/u2' }).flush(null);
    expect(component.result().shareCount).toBe(1);
  });

  it('échec : l’interrupteur revient à sa position et le message s’affiche', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    open();
    switchOf('Partager avec Sam').click();
    // Comme dans le navigateur : l'affichage est rafraîchi après le clic, avant la réponse HTTP.
    fixture.detectChanges();
    expect(switchOf('Partager avec Sam').getAttribute('aria-checked')).toBe('true');
    httpMock
      .expectOne({ method: 'POST', url: '/api/tracks/t1/shares' })
      .flush({ message: 'Vous ne pouvez partager qu’avec vos amis' }, { status: 400, statusText: 'Bad Request' });
    fixture.detectChanges();
    expect(switchOf('Partager avec Sam').getAttribute('aria-checked')).toBe('false');
    expect(el().querySelector('[role="alert"]')?.textContent).toContain('vos amis');
  });

  it('rendre public : PATCH de la visibilité, message explicatif', () => {
    open();
    switchOf('Rendre public').click();
    const patch = httpMock.expectOne({ method: 'PATCH', url: '/api/tracks/t1' });
    expect(patch.request.body).toEqual({ visibility: 'public' });
    patch.flush({ ...track, visibility: 'public' });
    fixture.detectChanges();
    expect(el().textContent).toContain('tout le monde y a déjà accès');
    expect(component.result().visibility).toBe('public');
  });

  it('aucun ami : lien vers « Ajouter des amis » ; Terminé ferme avec le résultat', () => {
    open([], { friends: [], incoming: [], outgoing: [] });
    const link = el().querySelector<HTMLAnchorElement>('.empty a')!;
    expect(link.getAttribute('href')).toBe('/friends?tab=add');
    Array.from(el().querySelectorAll('button'))
      .find((b) => b.textContent?.trim() === 'Terminé')!
      .click();
    expect(dialogRefMock.close).toHaveBeenCalledWith({ visibility: 'private', shareCount: 0 });
  });
});

describe('ShareService', () => {
  let service: ShareService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(ShareService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  it('list, share, unshare, sharedWithMe : bonnes routes', () => {
    service.list('t1').subscribe();
    httpMock.expectOne({ method: 'GET', url: '/api/tracks/t1/shares' }).flush([]);
    service.share('t1', 'u2').subscribe();
    const post = httpMock.expectOne({ method: 'POST', url: '/api/tracks/t1/shares' });
    expect(post.request.body).toEqual({ userId: 'u2' });
    post.flush({ id: 'u2', name: 'Tom', sharedAt: '' });
    service.unshare('t1', 'u2').subscribe();
    httpMock.expectOne({ method: 'DELETE', url: '/api/tracks/t1/shares/u2' }).flush(null);
    service.sharedWithMe(2).subscribe();
    httpMock.expectOne('/api/shared-with-me?page=2&limit=12').flush({ items: [], page: 2, limit: 12, total: 0, pages: 1 });
  });
});
