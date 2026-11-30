import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DiscoverService } from './discover.service';

describe('DiscoverService', () => {
  let service: DiscoverService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(DiscoverService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  it('search() : GET /api/search avec q, scope, page et limit', () => {
    service.search({ q: 'blues', scope: 'public', page: 2, limit: 12 }).subscribe();
    const req = httpMock.expectOne((r) => r.url === '/api/search');
    expect(req.request.method).toBe('GET');
    expect(req.request.urlWithParams).toBe('/api/search?scope=public&page=2&limit=12&q=blues');
    req.flush({ items: [], page: 2, limit: 12, total: 0, pages: 1 });
  });

  it('search() sans texte : q n’est pas envoyé', () => {
    service.search({ q: '', scope: 'all', page: 1, limit: 12 }).subscribe();
    const req = httpMock.expectOne((r) => r.url === '/api/search');
    expect(req.request.params.has('q')).toBe(false);
    req.flush({ items: [], page: 1, limit: 12, total: 0, pages: 1 });
  });

  it('recent() : GET /api/discover/recent?limit=8 par défaut', () => {
    service.recent().subscribe();
    httpMock.expectOne('/api/discover/recent?limit=8').flush([]);
  });
});
