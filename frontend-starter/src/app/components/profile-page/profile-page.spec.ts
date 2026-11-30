import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { User } from '../../shared/models/user.model';
import { AuthService } from '../../shared/services/auth.service';
import { USERNAME_CHECK_DEBOUNCE_MS } from '../../shared/validators/username';
import { ProfilePageComponent } from './profile-page';

const lea: User = { id: 'u1', name: 'Léa', username: 'lea', email: 'lea@test.fr', createdAt: '2026-11-01T10:00:00.000Z' };

describe('ProfilePageComponent (pseudo)', () => {
  let fixture: ComponentFixture<ProfilePageComponent>;
  let component: ProfilePageComponent;
  let httpMock: HttpTestingController;
  const el = () => fixture.nativeElement as HTMLElement;

  /** Ouvre la page avec le profil donné (session ouverte). */
  function open(user: User): void {
    TestBed.inject(AuthService).token.set('jeton');
    fixture = TestBed.createComponent(ProfilePageComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    httpMock.expectOne('/api/users/me').flush(user);
    fixture.detectChanges();
  }

  beforeEach(() => {
    vi.useFakeTimers();
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    httpMock = TestBed.inject(HttpTestingController);
    vi.spyOn(console, 'debug').mockImplementation(() => undefined);
  });

  afterEach(() => {
    httpMock.verify();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('affiche le @pseudo ; garder le sien : aucune vérification, seul le nom est envoyé', async () => {
    open(lea);
    expect(el().querySelector('.username')?.textContent).toBe('@lea');
    expect(el().querySelector('.notice')).toBeNull();
    expect(component.form.controls.username.value).toBe('lea');

    component.form.controls.name.setValue('Léa M.');
    await vi.advanceTimersByTimeAsync(USERNAME_CHECK_DEBOUNCE_MS);
    httpMock.expectNone((r) => r.url === '/api/users/username-available');
    component.save();
    const req = httpMock.expectOne({ method: 'PUT', url: '/api/users/me' });
    expect(req.request.body).toEqual({ name: 'Léa M.' });
    req.flush({ ...lea, name: 'Léa M.' });
    expect(component.success()).toBe('Votre profil a bien été mis à jour.');
  });

  it('ancien compte sans pseudo : invitation à en choisir un, puis envoi du pseudo normalisé', async () => {
    open({ ...lea, username: null });
    expect(el().querySelector('.notice')?.textContent).toContain('pseudo unique');

    component.form.controls.username.setValue('@Lea_Blues');
    await vi.advanceTimersByTimeAsync(USERNAME_CHECK_DEBOUNCE_MS);
    httpMock
      .expectOne('/api/users/username-available?username=lea_blues')
      .flush({ username: 'lea_blues', available: true, reason: null });
    component.save();
    const req = httpMock.expectOne({ method: 'PUT', url: '/api/users/me' });
    expect(req.request.body).toEqual({ name: 'Léa', username: 'lea_blues' });
    req.flush({ ...lea, username: 'lea_blues' });
  });

  it('pseudo pris entre-temps (409) : message et erreur sur le champ', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    open(lea);
    component.form.controls.username.setValue('tom');
    await vi.advanceTimersByTimeAsync(USERNAME_CHECK_DEBOUNCE_MS);
    httpMock.expectOne('/api/users/username-available?username=tom').flush({ username: 'tom', available: true, reason: null });
    component.save();
    httpMock
      .expectOne({ method: 'PUT', url: '/api/users/me' })
      .flush({ message: 'Ce pseudo est déjà pris', field: 'username' }, { status: 409, statusText: 'Conflict' });
    expect(component.error()).toContain('déjà pris');
    expect(component.form.controls.username.hasError('usernameTaken')).toBe(true);
  });
});
