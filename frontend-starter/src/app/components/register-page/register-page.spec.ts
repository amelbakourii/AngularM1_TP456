import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter, Router } from '@angular/router';
import { FormControl } from '@angular/forms';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeUsername, USERNAME_CHECK_DEBOUNCE_MS, usernameFormat } from '../../shared/validators/username';
import { RegisterPageComponent } from './register-page';

describe('validateurs du pseudo', () => {
  it('normalizeUsername : « @ », espaces et majuscules retirés', () => {
    expect(normalizeUsername('  @Lea_Guitare ')).toBe('lea_guitare');
  });

  it('usernameFormat : mêmes règles que le backend', () => {
    const check = (value: string) => usernameFormat(new FormControl(value));
    expect(check('lea_guitare')).toBeNull();
    expect(check('@Lea.2026')).toBeNull();
    expect(check('')).toBeNull(); // « obligatoire » est géré par Validators.required
    for (const bad of ['ab', '1lea', 'léa', 'lea guitare', 'lea-guitare', 'x'.repeat(21)]) {
      expect(check(bad)).toEqual({ usernameFormat: true });
    }
  });
});

describe('RegisterPageComponent (pseudo)', () => {
  let fixture: ComponentFixture<RegisterPageComponent>;
  let component: RegisterPageComponent;
  let httpMock: HttpTestingController;
  const el = () => fixture.nativeElement as HTMLElement;

  /** Saisie du pseudo puis attente de la vérification (anti-rebond). */
  async function typeUsername(value: string): Promise<void> {
    component.form.controls.username.setValue(value);
    component.form.controls.username.markAsTouched();
    await vi.advanceTimersByTimeAsync(USERNAME_CHECK_DEBOUNCE_MS);
  }

  function fillOthers(): void {
    component.form.patchValue({ name: 'Léa', email: 'lea@test.fr', password: 'motdepasse', confirmPassword: 'motdepasse' });
  }

  beforeEach(() => {
    vi.useFakeTimers();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    httpMock = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(RegisterPageComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  afterEach(() => {
    httpMock.verify();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('pseudo libre : une seule vérification 400 ms après la frappe, puis « disponible »', async () => {
    component.form.controls.username.setValue('le');
    component.form.controls.username.setValue('lea_g');
    await vi.advanceTimersByTimeAsync(USERNAME_CHECK_DEBOUNCE_MS);
    const req = httpMock.expectOne('/api/users/username-available?username=lea_g');
    req.flush({ username: 'lea_g', available: true, reason: null });
    fixture.detectChanges();
    expect(component.form.controls.username.valid).toBe(true);
    expect(el().querySelector('#username-status')?.textContent).toContain('Pseudo disponible');
  });

  it('pseudo déjà pris : erreur affichée, envoi impossible', async () => {
    await typeUsername('lea');
    httpMock.expectOne('/api/users/username-available?username=lea').flush({ username: 'lea', available: false, reason: '' });
    fixture.detectChanges();
    expect(component.form.controls.username.hasError('usernameTaken')).toBe(true);
    expect(el().textContent).toContain('Ce pseudo est déjà pris');
    fillOthers();
    component.submit();
    httpMock.expectNone('/api/auth/register');
  });

  it('format invalide : message immédiat, aucune requête', async () => {
    await typeUsername('1lea');
    fixture.detectChanges();
    httpMock.expectNone((r) => r.url === '/api/users/username-available');
    expect(el().textContent).toContain('Format invalide');
  });

  it('inscription : pseudo normalisé envoyé ; doublon (409) rattaché au champ pseudo', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    fillOthers();
    await typeUsername('@Lea_G');
    httpMock.expectOne('/api/users/username-available?username=lea_g').flush({ username: 'lea_g', available: true, reason: null });

    component.submit();
    const req = httpMock.expectOne({ method: 'POST', url: '/api/auth/register' });
    expect(req.request.body).toEqual({ name: 'Léa', username: 'lea_g', email: 'lea@test.fr', password: 'motdepasse' });
    req.flush({ message: 'Ce pseudo est déjà pris', field: 'username' }, { status: 409, statusText: 'Conflict' });
    expect(component.form.controls.username.hasError('usernameTaken')).toBe(true);
    expect(component.error()).toBe('Ce pseudo est déjà pris.');
  });

  it('inscription réussie : redirection vers le profil', async () => {
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    fillOthers();
    await typeUsername('lea_g');
    httpMock.expectOne('/api/users/username-available?username=lea_g').flush({ username: 'lea_g', available: true, reason: null });
    component.submit();
    httpMock.expectOne({ method: 'POST', url: '/api/auth/register' }).flush({
      token: 'jeton',
      user: { id: 'u1', name: 'Léa', username: 'lea_g', email: 'lea@test.fr', createdAt: '' },
    });
    expect(navigate).toHaveBeenCalledWith('/profile');
    localStorage.removeItem('gpc_token');
  });
});
