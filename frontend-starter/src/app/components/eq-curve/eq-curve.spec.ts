import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { AudioGraphService } from '../../shared/services/audio-graph.service';
import { presetGains } from '../../shared/utils/equalizer';
import { EqCurveComponent } from './eq-curve';

describe('EqCurveComponent', () => {
  it('réponse demandée pour 256 fréquences de 20 Hz à 20 kHz, recalculée quand les gains changent', () => {
    const response = new Float32Array(256);
    const graphMock = { frequencyResponse: vi.fn<AudioGraphService['frequencyResponse']>(() => response) };
    TestBed.configureTestingModule({ providers: [{ provide: AudioGraphService, useValue: graphMock }] });
    const fixture = TestBed.createComponent(EqCurveComponent);
    fixture.componentRef.setInput('gains', presetGains('flat'));
    fixture.detectChanges();

    const [frequencies, gains] = graphMock.frequencyResponse.mock.lastCall!;
    expect(frequencies).toHaveLength(256);
    expect(frequencies[0]).toBeCloseTo(20);
    expect(frequencies[255]).toBeCloseTo(20_000, -1);
    expect(gains).toEqual(presetGains('flat'));
    expect(fixture.componentInstance.response()).toBe(response);

    fixture.componentRef.setInput('gains', presetGains('bass'));
    fixture.detectChanges();
    expect(graphMock.frequencyResponse).toHaveBeenLastCalledWith(frequencies, presetGains('bass'));

    // Décoratif : les valeurs sont portées par les sliders.
    expect(fixture.nativeElement.querySelector('canvas').getAttribute('aria-hidden')).toBe('true');
  });
});
