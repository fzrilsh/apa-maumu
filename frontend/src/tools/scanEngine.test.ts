import { describe, expect, it } from 'vitest';
import {
  applyHomography,
  detectDefaultCorners,
  solveHomography
} from './index';
import type { ScanCorner } from '../types/tools';

describe('scanEngine', () => {
  it('returns 6% inset default corners', () => {
    const corners = detectDefaultCorners();
    expect(corners).toEqual([
      { x: 0.06, y: 0.06 },
      { x: 0.94, y: 0.06 },
      { x: 0.94, y: 0.94 },
      { x: 0.06, y: 0.94 }
    ]);
  });

  it('solves an exact planar homography mapping a tilted quad back to an upright rectangle', () => {
    const dstRect: [ScanCorner, ScanCorner, ScanCorner, ScanCorner] = [
      { x: 0, y: 0 },
      { x: 800, y: 0 },
      { x: 800, y: 1000 },
      { x: 0, y: 1000 }
    ];
    const tiltedSrc: [ScanCorner, ScanCorner, ScanCorner, ScanCorner] = [
      { x: 120, y: 80 },
      { x: 740, y: 110 },
      { x: 790, y: 950 },
      { x: 60, y: 910 }
    ];

    const h = solveHomography(dstRect, tiltedSrc);
    expect(h).toHaveLength(9);

    for (let i = 0; i < 4; i++) {
      const mapped = applyHomography(h, dstRect[i].x, dstRect[i].y);
      expect(mapped.x).toBeCloseTo(tiltedSrc[i].x, 4);
      expect(mapped.y).toBeCloseTo(tiltedSrc[i].y, 4);
    }

    // Center point must land strictly inside the quadrilateral bounds
    const center = applyHomography(h, 400, 500);
    expect(center.x).toBeGreaterThan(200);
    expect(center.x).toBeLessThan(650);
    expect(center.y).toBeGreaterThan(250);
    expect(center.y).toBeLessThan(750);
  });
});
