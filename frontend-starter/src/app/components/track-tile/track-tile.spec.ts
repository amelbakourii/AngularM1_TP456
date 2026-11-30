import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Track } from '../../shared/models/track.model';
import { PlayerService } from '../../shared/services/player.service';
import { TrackTileComponent } from './track-tile';

const track: Track = {
  id: 't1',
  ownerName: 'Léa',
  title: 'Blues en La',
  originalName: 'blues.mp3',
  mimeType: 'audio/mpeg',
  size: 3 * 1024 * 1024,
  visibility: 'public',
  createdAt: '2026-11-01T10:00:00.000Z',
};

describe('TrackTileComponent', () => {
  let fixture: ComponentFixture<TrackTileComponent>;
  // Lecteur simulé : seul l'état utile à la tuile.
  const playerMock = {
    currentTrack: signal<Track | null>(null),
    playing: signal(false),
    audioLoading: signal(false),
    playOrToggle: vi.fn(),
  };
  const host = () => fixture.nativeElement as HTMLElement;

  beforeEach(() => {
    playerMock.currentTrack.set(null);
    playerMock.playing.set(false);
    playerMock.playOrToggle.mockClear();
    TestBed.configureTestingModule({ providers: [{ provide: PlayerService, useValue: playerMock }] });
    fixture = TestBed.createComponent(TrackTileComponent);
    fixture.componentRef.setInput('track', track);
    fixture.detectChanges();
  });

  afterEach(() => vi.restoreAllMocks());

  it('affiche titre, auteur, visibilité et format', () => {
    expect(host().querySelector('h3')?.textContent).toBe('Blues en La');
    expect(host().querySelector('.owner')?.textContent).toBe('par Léa');
    expect(host().querySelector('.badge')?.textContent).toContain('Public');
    expect(host().textContent).toContain('MP3 · 3,0 Mo');
    expect(host().classList).toContain('track-card');
  });

  it('piste privée d’un ami partagée avec moi : badge « Partagé avec vous »', () => {
    fixture.componentRef.setInput('track', { ...track, visibility: 'private', access: 'shared' });
    fixture.detectChanges();
    expect(host().querySelector('.badge.shared')?.textContent).toContain('Partagé avec vous');
  });

  it('auteur masqué si demandé', () => {
    fixture.componentRef.setInput('showOwner', false);
    fixture.detectChanges();
    expect(host().querySelector('.owner')).toBeNull();
  });

  it('bouton lecture : lecteur global ; morceau en cours : carte active, libellé « Mettre en pause »', () => {
    const button = host().querySelector<HTMLButtonElement>('button.play')!;
    expect(button.getAttribute('aria-label')).toBe('Lire Blues en La');
    button.click();
    expect(playerMock.playOrToggle).toHaveBeenCalledWith(track);

    playerMock.currentTrack.set(track);
    playerMock.playing.set(true);
    fixture.detectChanges();
    expect(host().classList).toContain('active');
    expect(button.getAttribute('aria-label')).toBe('Mettre en pause Blues en La');
  });
});
