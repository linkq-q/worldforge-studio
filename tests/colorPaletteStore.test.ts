import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MapStore } from '../src/server/mapStore';
import { BUILTIN_RENDER_SCHEMES } from '../src/shared/renderScheme';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe('color palette store', () => {
  it('adds the three Mandala scene palettes to an existing library and embeds the one selected by the player', async () => {
    const rootDir = await mkdtemp(path.join(os.tmpdir(), 'worldforge-mandala-palette-'));
    tempDirs.push(rootDir);
    const existing = new MapStore({ rootDir });
    const custom = await existing.saveColorPalette({ name: '玩家色卡', colors: ['#692F81', '#F9B7EC'] });
    const store = new MapStore({ rootDir, starterDataDir: path.resolve('assets/starter-data') });

    const palettes = await store.listColorPalettes();
    expect(palettes).toContainEqual(custom);
    const references = [
      ['palette-mandala-room', '#8DBFA2', '#BF8259'],
      ['palette-mandala-alchemy', '#84583C', '#C09968'],
      ['palette-mandala-farm', '#5B8448', '#4C7C9F']
    ];
    for (const [id, first, second] of references) {
      const palette = await store.loadColorPalette(id);
      expect(palettes).toContainEqual(palette);
      const colors = palette.colors.map((color) => color.hex);
      expect(colors).toEqual(expect.arrayContaining([first, second]));
      expect(colors).not.toContain('#FFE265');
      expect(colors).not.toContain('#FFDF56');
    }
    const scheme = await store.saveRenderScheme({ ...BUILTIN_RENDER_SCHEMES[0], paletteId: 'palette-mandala-alchemy' });
    expect(scheme.paletteSnapshot).toEqual(await store.loadColorPalette('palette-mandala-alchemy'));
  });

  it('saves immutable palette versions and embeds a self-contained scheme snapshot', async () => {
    const rootDir = await mkdtemp(path.join(os.tmpdir(), 'worldforge-palette-'));
    tempDirs.push(rootDir);
    const store = new MapStore({ rootDir });
    const first = await store.saveColorPalette({ name: '街区色卡', colors: ['#E7C393', '#52362E', '#76D0F2'] });
    const second = await store.saveColorPalette({ ...first, name: '街区色卡 v2' });

    expect(second.id).not.toBe(first.id);
    expect((await store.listColorPalettes()).map((palette) => palette.id)).toEqual([second.id, first.id]);

    const scheme = await store.saveRenderScheme({
      ...BUILTIN_RENDER_SCHEMES[0],
      name: '街区套色',
      paletteId: first.id
    });
    expect(scheme.paletteId).toBe(first.id);
    expect(scheme.paletteSnapshot).toMatchObject({ id: first.id, name: '街区色卡' });

    await store.deleteColorPalette(first.id);
    expect((await store.loadRenderScheme(scheme.id)).paletteSnapshot?.id).toBe(first.id);
  });

  it('seeds starter color palettes for a new data directory', async () => {
    const rootDir = await mkdtemp(path.join(os.tmpdir(), 'worldforge-palette-data-'));
    const starterDataDir = await mkdtemp(path.join(os.tmpdir(), 'worldforge-palette-starter-'));
    tempDirs.push(rootDir, starterDataDir);
    const paletteDir = path.join(starterDataDir, 'color-palettes');
    await mkdir(paletteDir, { recursive: true });
    await Promise.all([
      writeFile(path.join(starterDataDir, 'manifest.json'), JSON.stringify({ kind: 'worldforge-starter-data' })),
      writeFile(path.join(paletteDir, 'palette-starter.json'), JSON.stringify({
        id: 'palette-starter',
        name: 'Starter palette',
        colors: ['#FFFDF6', '#76D0F2']
      }))
    ]);

    const store = new MapStore({ rootDir, starterDataDir });

    expect(await store.listColorPalettes()).toMatchObject([{
      id: 'palette-starter',
      name: 'Starter palette'
    }]);
  });
});
