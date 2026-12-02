import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { getMandalaMaterial, MANDALA_MATERIALS } from '../src/shared/mandalaMaterials';

const directory = new URL('../src/client/assets/mandala-materials/', import.meta.url);
const bytes = (filename: string) => readFileSync(new URL(filename, directory));

describe('Mandala remaster material catalog', () => {
  it('resolves every catalog entry to a packaged WebP and an unambiguous stable ID', () => {
    const files = readdirSync(directory).sort();
    expect(MANDALA_MATERIALS.map(material => material.url).sort()).toEqual(files);
    expect(new Set(MANDALA_MATERIALS.map(m => m.id)).size).toBe(MANDALA_MATERIALS.length);
    for (const material of MANDALA_MATERIALS) {
      expect(getMandalaMaterial(material.id)).toBe(material);
      expect(material.id).toMatch(/^mandala-(room|alchemy|farm)-[a-z0-9-]+$/);
      expect(material.url).toMatch(/^[a-z0-9-]+\.webp$/);
      const header = bytes(material.url);
      expect(header.toString('ascii', 0, 4)).toBe('RIFF');
      expect(header.toString('ascii', 8, 12)).toBe('WEBP');
      expect(material.source).toContain('map-');
      expect(material.colors.length).toBeGreaterThan(0);
      expect(material.colors.every(color => /^#[a-fA-F0-9]{6}$/.test(color))).toBe(true);
      expect(material.tileMeters.length).toBe(2);
      expect(material.tileMeters.every(metres => Number.isFinite(metres) && metres > 0)).toBe(true);
    }
    expect(getMandalaMaterial('__proto__')).toBeUndefined();
    expect(getMandalaMaterial(null)).toBeUndefined();
  });

  it('preserves the three authored workshop images byte for byte and their measured repeat', () => {
    for (const [key, hash, tileMeters] of [
      ['floorboards','5b99231fe527d96ab14e682727ef7ce0b6337cbe469a6d9219c057f9e68903e6',[6.90,3.78]],
      ['roof-boards','d58e0d956fe35a0e5040c244fd6bb85bb16cb2ffaf1d4c77c2dda1e8d14244cb',[6.81,3.01]],
      ['gallery-timber','41485b7cb1b9cb9d8416a8324acc775d8f8f3c09306369eab15ebada582d5213',[3.15,.92]],
    ] as const) {
      const material = getMandalaMaterial('mandala-alchemy-'+key)!;
      expect(material.tileMeters).toEqual(tileMeters);
      expect(material.method).toBe('原图');
      expect(createHash('sha256').update(bytes(material.url)).digest('hex')).toBe(hash);
    }
  });

  it('retains distinct day/sunset wall motifs and all three cumulative farm grass layers', () => {
    for (const [scene, keys] of [
      ['room', ['day-leaf','day-clover','sunset-leaf','sunset-clover']],
      ['farm', ['grass-patches','grass-clusters','grass-fine']],
    ] as const) {
      const digests = keys.map(key => {
        const material = getMandalaMaterial(`mandala-${scene}-${key}`)!;
        return createHash('sha256').update(bytes(material.url)).digest('hex');
      });
      expect(new Set(digests).size).toBe(keys.length);
    }
    expect(getMandalaMaterial('mandala-alchemy-element-paper')?.method).toBe('原程序烘焙');
    expect(getMandalaMaterial('mandala-alchemy-gold')).toMatchObject({ metalness: .72, roughness: .29 });
  });
});
