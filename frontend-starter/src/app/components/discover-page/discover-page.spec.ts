import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting, TestRequest } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { convertToParamMap, provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Page } from '../../shared/models/page.model';
import { Track } from '../../shared/models/track.model';
import { AuthService } from '../../shared/services/auth.service';
import { PlayerService } from '../../shared/services/player.service';
import { DiscoverPageComponent, SEARCH_DEBOUNCE_MS, searchParamsFrom } from './discover-page';

const blues: Track = {
  id: 't1',
  ownerId: 'u2',
  ownerName: 'Léa',
  title: 'Blues en La',
  originalName: 'blues.mp3',
  mimeType: 'audio/mpeg',
  size: 2048,
  visibility: 'public',
  createdAt: '2026-11-01T10:00:00.000Z',
} as Track;
const funk: Track = { ...blues, id: 't2', title: 'Funk en Mi', ownerName: 'Tom' };

function page(items: Track[], total = items.length): Page<Track> {
  return { items, page: 1, limit: 12, total, pages: Math.max(1, Math.ceil(total / 12)) };
}

describe('searchParamsFrom (URL → paramètres valides)', () => {
  it('valeurs par défaut et valeurs invalides corrigées', () => {
    expect(searchParamsFrom(convertToParamMap({}))).toEqual({ q: '', scope: 'all', page: 1, limit: 12 });
    expect(searchParamsFrom(convertToParamMap({ q: '  blues ', scope: 'mine', page: '3' }))).toEqual({
      q: 'blues',
      scope: 'mine',
      page: 3,
      limit: 12,
    });
    expect(searchParamsFrom(convertToParamMap({ scope: 'partout', page: '-2' })).scope).toBe('all');
    expect(searchParamsFrom(convertToParamMap({ page: 'abc' })).page).toBe(1);
    expect(searchParamsFrom(convertToParamMap({ q: 'x'.repeat(150) })).q).toHaveLength(100);
  });
});

describe('DiscoverPageComponent', () => {
  let harness: RouterTestingHarness;
  let httpMock: HttpTestingController;
  let component: DiscoverPageComponent;

  const query = (selector: string) => harness.routeNativeElement!.querySelector(selector) as HTMLElement | null;
  const queryAll = (selector: string) => Array.from(harness.routeNativeElement!.querySelectorAll(selector));
  const searchRequest = () => httpMock.expectOne((req) => req.url === '/api/search');
  const recentRequest = () => httpMock.expectOne((req) => req.url === '/api/discover/recent');

  /** Ouvre la page à l'URL donnée ; répond aux requêtes initiales (récents et recherche). */
  async function open(url = '/discover', results: Track[] = [blues, funk], recent: Track[] = [funk]) {
    component = await harness.navigateByUrl(url, DiscoverPageComponent);
    const search = searchRequest();
    recentRequest().flush(recent);
    search.flush(page(results));
    harness.detectChanges();
    return search;
  }

  /**
   * Saisie dans le champ, puis attente du délai anti-rebond et de la navigation.
   * Avec les fausses horloges, on fait avancer le temps (whenStable attendrait un minuteur figé).
   */
  async function type(text: string): Promise<void> {
    component.query.setValue(text);
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
    await vi.advanceTimersByTimeAsync(50);
  }

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: 'discover', component: DiscoverPageComponent }]),
        { provide: AuthService, useValue: { token: signal('jeton') } },
      ],
    });
    httpMock = TestBed.inject(HttpTestingController);
    vi.spyOn(console, 'debug').mockImplementation(() => undefined);
    harness = await RouterTestingHarness.create();
  });

  afterEach(() => {
    httpMock.verify();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('ouverture : récemment ajoutés et tous les morceaux, avec l’auteur de chaque piste', async () => {
    const search = await open();
    expect(search.request.params.get('scope')).toBe('all');
    expect(search.request.params.has('q')).toBe(false);
    expect(query('h2')?.textContent).toContain('Récemment ajoutés');
    const tiles = queryAll('app-track-tile');
    expect(tiles).toHaveLength(3);
    expect(tiles[1].textContent).toContain('par Léa');
    expect(query('[aria-live="polite"]')?.textContent?.trim()).toBe('2 morceaux trouvés');
  });

  it('recherche pendant la frappe : une seule requête 300 ms après la dernière touche, écrite dans l’URL', async () => {
    await open();
    vi.useFakeTimers();
    component.query.setValue('bl');
    await vi.advanceTimersByTimeAsync(100);
    component.query.setValue('blu');
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS - 1);
    httpMock.expectNone((req) => req.url === '/api/search');

    await vi.advanceTimersByTimeAsync(1);
    await vi.advanceTimersByTimeAsync(50);
    const req = searchRequest();
    expect(req.request.params.get('q')).toBe('blu');
    expect(TestBed.inject(Router).url).toBe('/discover?q=blu');
    req.flush(page([blues]));
    harness.detectChanges();

    // Pendant une recherche, « récemment ajoutés » laisse la place aux résultats.
    expect(query('h2')?.textContent).toContain('Résultats pour « blu »');
    expect(queryAll('app-track-tile')).toHaveLength(1);
  });

  it('nouvelle recherche avant la réponse : la requête précédente est annulée', async () => {
    await open();
    vi.useFakeTimers();
    await type('blues');
    const first: TestRequest = searchRequest();
    await type('funk');
    const second = searchRequest();
    expect(first.cancelled).toBe(true);
    second.flush(page([funk]));
    harness.detectChanges();
    expect(component.results()).toEqual([funk]);
  });

  it('filtres : bouton actif (aria-pressed), retour page 1, scope dans l’URL', async () => {
    await open('/discover?page=2');
    const mine = queryAll('.chip').find((chip) => chip.textContent?.trim() === 'Mes fichiers') as HTMLButtonElement;
    mine.click();
    await harness.fixture.whenStable();
    const req = searchRequest();
    expect(req.request.params.get('scope')).toBe('mine');
    expect(req.request.params.get('page')).toBe('1');
    req.flush(page([]));
    harness.detectChanges();
    expect(mine.getAttribute('aria-pressed')).toBe('true');
    expect(TestBed.inject(Router).url).toBe('/discover?scope=mine');
    expect(query('.empty')?.textContent).toContain('Aucun morceau ici');
  });

  it('URL partagée : le champ et le filtre reprennent la recherche ; aucun résultat : message explicite', async () => {
    await open('/discover?q=jazz&scope=public', []);
    expect(component.query.value).toBe('jazz');
    expect(query('.chip[aria-pressed="true"]')?.textContent?.trim()).toBe('Publics');
    expect(query('.empty')?.textContent).toContain('Aucun morceau ne correspond à « jazz »');
    expect(query('[aria-live="polite"]')?.textContent?.trim()).toBe('Aucun morceau trouvé');
  });

  it('erreur réseau : message, puis la recherche suivante fonctionne', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    component = await harness.navigateByUrl('/discover', DiscoverPageComponent);
    recentRequest().flush([]);
    searchRequest().error(new ProgressEvent('error'));
    harness.detectChanges();
    expect(query('[role="alert"]')?.textContent).toContain('Recherche impossible');

    vi.useFakeTimers();
    await type('rock');
    searchRequest().flush(page([blues]));
    harness.detectChanges();
    expect(query('[role="alert"]')).toBeNull();
    expect(queryAll('app-track-tile')).toHaveLength(1);
  });

  it('bouton « Effacer » : recherche vidée, retour aux morceaux récents', async () => {
    await open('/discover?q=funk', [funk]);
    (query('button[aria-label="Effacer la recherche"]') as HTMLButtonElement).click();
    await harness.fixture.whenStable();
    searchRequest().flush(page([blues, funk]));
    harness.detectChanges();
    expect(component.query.value).toBe('');
    expect(query('h2')?.textContent).toContain('Récemment ajoutés');
  });

  it('bouton lecture d’une tuile : lecteur global', async () => {
    await open();
    const player = TestBed.inject(PlayerService);
    const play = vi.spyOn(player, 'playOrToggle').mockImplementation(() => undefined);
    (query('app-track-tile button.play') as HTMLButtonElement).click();
    expect(play).toHaveBeenCalledWith(funk);
  });
});
