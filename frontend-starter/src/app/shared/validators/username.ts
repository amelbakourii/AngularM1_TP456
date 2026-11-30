import { AbstractControl, AsyncValidatorFn, ValidationErrors, ValidatorFn } from '@angular/forms';
import { catchError, map, of, switchMap, timer } from 'rxjs';
import { AuthService } from '../services/auth.service';

/**
 * Pseudo unique : mêmes règles que le backend (backend/src/lib/username.js).
 * 3 à 20 caractères, lettres minuscules, chiffres, « _ » ou « . », commence par une lettre.
 */
export const USERNAME_PATTERN = /^[a-z][a-z0-9_.]{2,19}$/;
export const USERNAME_HINT = '3 à 20 caractères : lettres minuscules, chiffres, « _ » ou « . », en commençant par une lettre.';
/** Délai après la dernière frappe avant de demander au serveur si le pseudo est libre. */
export const USERNAME_CHECK_DEBOUNCE_MS = 400;

/** Saisie → forme enregistrée : espaces et « @ » initial retirés, minuscules. */
export function normalizeUsername(raw: string): string {
  return raw.trim().replace(/^@/, '').toLowerCase();
}

/** Erreur { usernameFormat } si le pseudo (une fois normalisé) ne respecte pas les règles. */
export const usernameFormat: ValidatorFn = (control: AbstractControl<string>): ValidationErrors | null => {
  const value = normalizeUsername(control.value ?? '');
  return !value || USERNAME_PATTERN.test(value) ? null : { usernameFormat: true };
};

/**
 * Validateur asynchrone : erreur { usernameTaken } si le pseudo est déjà pris.
 * Attend 400 ms après la dernière frappe ; Angular annule la vérification précédente à chaque frappe.
 * `current` : pseudo actuel de l'utilisateur (profil), qui n'est pas un doublon de lui-même.
 * Serveur injoignable : pas d'erreur ici, le serveur refusera de toute façon un doublon (409).
 */
export function usernameAvailable(auth: AuthService, current: () => string | null = () => null): AsyncValidatorFn {
  return (control: AbstractControl<string>) => {
    const value = normalizeUsername(control.value ?? '');
    if (!value || !USERNAME_PATTERN.test(value) || value === current()) return of(null);
    return timer(USERNAME_CHECK_DEBOUNCE_MS).pipe(
      switchMap(() => auth.usernameAvailable(value)),
      map((result) => (result.available ? null : { usernameTaken: true })),
      catchError(() => of(null)),
    );
  };
}
