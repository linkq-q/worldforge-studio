"""Sync unlit game finishes. Run with Python (Pillow, NumPy), Node and Chromium.

python scripts/syncMandalaMaterials.py --game ../hAIde-seek [--chromium PATH]
The source checkout is read-only. No game textures or dependencies are needed at build time.
"""
import argparse
import base64
import io
import json
from pathlib import Path
import re
import shutil
import subprocess
import tempfile

import numpy as np
from PIL import Image


ROOT = Path(__file__).resolve().parents[1]
DEST = ROOT / 'src/client/assets/mandala-materials'
ROOMS = ['map-e1e967df-2e1b-433e', 'map-c131ec2e-0354-4d1c',
         'map-ce3aecec-6688-48b9', 'map-06ed9e4a-68ca-4af7']
FARM = 'map-0c71bd9e-2018-4672'
ALCHEMY = 'map-ff627f67-c402-40b2'


def read(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))


def material_pixels(hex_color):
    return np.frombuffer(bytes.fromhex(hex_color[1:]), dtype='uint8')/255


def linear(rgb):
    return np.where(rgb <= .04045, rgb / 12.92, ((rgb + .055) / 1.055) ** 2.4)


def image(linear_rgb):
    color = np.maximum(linear_rgb, 0)
    srgb = np.where(color <= .0031308, color*12.92, 1.055*color**(1/2.4)-.055)
    return Image.fromarray((np.clip(srgb, 0, 1)*255).round().astype('uint8'))


def smooth(a, b, x):
    t = np.clip((x-a)/(b-a), 0, 1)
    return t*t*(3-2*t)


def grid(w, h, width=384, height=256):
    return np.meshgrid((np.arange(width)+.5)*w/width, (np.arange(height)+.5)*h/height)


def room_grain(x, y):
    phase = x*5.2 + np.sin(y*1.7+x*2.3)*.21 + np.sin(y*.65)*.30
    line = 1-smooth(.022, .093, abs(phase % 1-.5))
    return np.sin(x*8+.9*np.sin(y*1.3))*.027-line*.095


def wallpaper(base, clover, strength):
    x, y = grid(.70, 1.46, 160, 320)
    x = ((x/.70 + (y//.73 % 2)*.5) % 1-.5)*.70
    y = (.5-y/.73 % 1)*.73
    if clover:
        def oval(x, y, w, h):
            return 1-smooth(.86, 1.05, np.hypot(x/w, y/h))
        mask = np.maximum.reduce([oval(x, y-.07, .065, .082),
                                  oval(x+.064, y+.006, .068, .06),
                                  oval(x-.064, y+.006, .068, .06)])
    else:
        def leaf(x, y):
            return 1-smooth(.88, 1.06, abs(x/.060)+abs(y/.105))
        l, r, h = x+.07, x-.07, y+.02
        mask = np.maximum.reduce([leaf(x, y-.07), leaf(.78*l+.63*h, -.63*l+.78*h),
                                  leaf(.78*r-.63*h, .63*r+.78*h)])
    return image(linear(material_pixels(base))*(1+strength*mask[..., None]*np.array([.34,.29,.17])))


def room_floor(palette):
    x, y = grid(5.6, 2.52, 640, 288)
    gx, gy = x/2.8 + (np.floor(y/.42) % 3)/3, y/.42
    row, col = np.floor(gy), np.floor(gx) % 2
    edge = np.minimum(np.minimum(gx % 1, 1-gx % 1)*2.8, np.minimum(gy % 1, 1-gy % 1)*.42)
    joint = 1-smooth(.004, .017, edge)
    hash_value = np.sin(col*127.1 + row*311.7)*43758.5453 % 1
    base = np.array([linear(material_pixels(c)) for c in palette])
    color = base[(hash_value*len(base)).astype(int)]
    gain = 1+room_grain(y, x*.55)*.65 + (hash_value-.5)*.10-joint*.16
    return image(color*gain[..., None])


def farm_bricks(base, roof):
    w, h = (.78, .46) if roof else (.72, .30)
    x, y = grid(4*w, 4*h)
    gx, gy = x/w+np.floor(y/h) % 2*.5, y/h
    dx = np.minimum(gx % 1, 1-gx % 1)*w
    dy = np.minimum(gy % 1, 1-gy % 1)*h
    seam = 1-smooth(.006, .023, np.minimum(dx, dy))
    lip = (1-smooth(.016, .038, dy))*(1-seam)
    variation = (np.sin(np.floor(gx)%4*127.1 + np.floor(gy)*311.7)*43758.5453 % 1-.5)*(.16 if roof else .11)
    tint = (1 + variation-seam*.25+lip*.12)[..., None]
    if roof:
        tint = tint*np.array([.90,.83,.81])
    else:
        s = seam[..., None]*.55
        tint = tint*(1-s)+np.array([1.14,1.20,1.24])*s
    return image(linear(material_pixels(base))*tint)


def prop_wood(base, scene, bark=False):
    # Reflect a non-periodic projected grain at both edges so reusable UV tiles join.
    y, x = grid(3, 1.5)
    x, y = .75-abs(x-.75), 1.5-abs(y-1.5)
    color = linear(material_pixels(base))
    if scene == 'room':
        tint = (1+room_grain(x, y))[..., None]
        tint = tint*(1+np.array([0,-.17,-.22])*smooth(.22,.55,color[0]-color[2]))
    else:
        phase = x*13+.24*np.sin(y*1.7+x*5)+.12*np.sin(y*4.2)
        lines = 1-smooth(.025,.12,abs(phase % 1-.5))
        hi = 1-smooth(0,.08,abs((phase+.14) % 1-.5))
        gain = 1+np.sin(x*7+.35*np.sin(y*1.5))*.025+hi*.035-lines*.12
        if bark:
            gain *= .98-(.5+.5*np.sin(x*19+.8*np.sin(y*2.4)))**12*.09
        tint = gain[..., None]*np.array([.88,.64,.60])
    return image(tint*color)


def baked_canvases(game, chromium, wall_palette):
    # Run the game's actual Canvas painters. Spatial road masks are replaced with
    # homogeneous grass/earth to obtain portable samples with no lighting or layout.
    source = (game/'src/client/alchemyWorkshopTextures.ts').read_text('utf-8')
    source = source.replace("import * as THREE from 'three';", """
      const THREE = {CanvasTexture: class { constructor(public image: HTMLCanvasElement) {} }};
    """)
    farm = (game/'src/client/farmSurfacePattern.ts').read_text('utf-8')
    painter = farm[farm.index('let seed = 16387;'):farm.index('const priorBump')]
    painter = painter[:painter.index('const paintEarth')] + '''
      snap('grass-fine');ctx.fillStyle=road('#D1965A');ctx.fillRect(0,0,2048,2048);
    ''' + painter[painter.index('const earthPixels='):]
    painter = painter.replace('for(let i=0;i<330;i++)', "snap('grass-patches'); for(let i=0;i<330;i++)")
    painter = painter.replace('for(let i=0;i<850;i++)', "snap('grass-clusters'); for(let i=0;i<850;i++)")
    source += """
    const output: Record<string,string> = {};
    const save = (name, canvas) => output[name] = canvas.toDataURL('image/png').split(',')[1];
    save('paper', createAlchemyWallpaper(PALETTE).image);
    save('rug', createAlchemyRugEmbroidery().image);
    save('glass', createAlchemyLampGlass().image);
    const canvas = document.createElement('canvas'); canvas.width=canvas.height=2048;
    const ctx=canvas.getContext('2d'), sample=document.createElement('canvas');
    sample.width=sample.height=256;
    function snap(name) {
      sample.getContext('2d').drawImage(canvas, 820,565,256,256,0,0,256,256);
      save(name,sample);
    }
    const map={box:{size:[60,0,60]}}, px=2048/60, pz=px, roads=[];
    const point=(x,z)=>[(x+30)*px,(30-z)*pz];
    const ground=(c)=>c, road=ground;
    """.replace('PALETTE', json.dumps(wall_palette)) + painter + """
      snap('earth'); document.querySelector('pre').textContent=JSON.stringify(output);
    """
    transformed = subprocess.run(['node','-e',
        "let s=require('fs').readFileSync(0,'utf8'); process.stdout.write(require('esbuild').transformSync(s,{loader:'ts',format:'iife'}).code)"],
        cwd=ROOT, input=source, capture_output=True, text=True, check=True).stdout
    with tempfile.TemporaryDirectory() as tmp:
        page = Path(tmp)/'bake.html'
        page.write_text('<meta charset="utf-8"><pre></pre><script>'+transformed+'</script>', encoding='utf-8')
        result = subprocess.run([chromium,'--headless','--disable-gpu','--disable-extensions','--disable-background-networking',
                                 '--no-first-run','--user-data-dir='+str(Path(tmp)/'profile'),'--dump-dom',page.as_uri()],
                                capture_output=True, timeout=60, encoding='utf-8', errors='replace')
        match = re.search(r'<pre>(\{[^<]+\})</pre>', result.stdout)
        if not match:
            raise RuntimeError('Chromium failed to bake the game textures: '+result.stderr[-700:])
        return {k: Image.open(io.BytesIO(base64.b64decode(v))).copy() for k,v in json.loads(match[1]).items()}


def mirror_crop(tile):
    x, y = tile.size
    out = Image.new('RGB', (2*x,2*y))
    out.paste(tile,(0,0))
    out.paste(tile.transpose(Image.Transpose.FLIP_LEFT_RIGHT),(x,0))
    out.paste(out.crop((0,0,2*x,y)).transpose(Image.Transpose.FLIP_TOP_BOTTOM),(0,y))
    return out


def first_tagged_models(map_data, folder):
    """Keep exact part colour and asset attribution of a placed, tagged instance."""
    used = {o.get('assetId') for o in map_data['objects']}
    result = {}
    for asset in map_data['assets']:
        if asset['id'] not in used:
            continue
        model = asset['modelJson']
        if '$ref' in model:
            model = read(folder/model['$ref'])
        nodes = {n['id']:n for n in model['nodes']}
        for node in nodes.values():
            if 'mesh' not in node:
                continue
            parent = node
            while parent:
                tag = next((t for t in parent.get('tags',[]) if t['tag']=='base'), None)
                if tag:
                    key = (tag['value'], tag.get('variant',''))
                    part = (asset['name'],node['id'],'#%06X'%node['mesh']['color'])
                    # Pick visible representative parts where tag variants share the
                    # same starter colour or a prop uses deliberately painted wood.
                    preferred = {
                        (FARM,'wood','walnut'):('深木柴棚','m0'),
                        (FARM,'wood','birch'):('鸡窝','m11'),
                        (ALCHEMY,'glass','purple'):('圆底瓶','m7'),
                        (ALCHEMY,'fabric','red'):('秘术桌椅 2','m13'),
                    }
                    if key not in result or part[:2] == preferred.get((map_data['id'], *key)):
                        result[key] = part
                    break
                parent = nodes.get(parent.get('parent'))
    return result


def room_rug(base):
    x, y = grid(2.6, 1.8, 480, 336)
    x, y = x-1.3, y-.9
    inside = -np.maximum.reduce([abs(x)-1.30, abs(y)-.90, (abs(x)+abs(y)-2.10)*.7071])
    border = 1-smooth(.09,.115,inside)
    along = np.where(1.30-abs(x)<.90-abs(y), y, x)
    stitches = (1-smooth(.20,.32,abs((along*18) % 1-.5)))*(1-smooth(.008,.016,abs(inside-.057)))
    stripe = ((x*7)+abs(y*7 % 1-.5)*1.7) % 1
    chevron = smooth(.44,.55,stripe)-smooth(.88,.97,stripe)
    patch = np.sin(np.floor(x*7*.65)*127.1+np.floor(y*7*.65)*311.7)*43758.5453 % 1
    weave = (chevron-.5)*.055+(patch-.5)*.06
    tint = (1-border[...,None])*np.array([.98,.98,.97])*(1+weave[...,None])+border[...,None]*[1.04,1.02,.98]
    return image(linear(material_pixels(base))*tint*(1-stitches[...,None]*.13))


def sync(game, chromium):
    maps = game/'data/map-editor/maps'
    room = [read(maps/(key+'.json')) for key in ROOMS]
    farm = read(maps/(FARM+'.json'))
    workshop_map = maps/'炼金工坊新/map.json'
    workshop = read(workshop_map)
    if workshop['id'] != ALCHEMY:
        raise ValueError('Expected the remastered alchemy workshop')
    workshop_assets = game/'src/client/assets/alchemyWorkshop'
    surfaces = workshop['interiorArtDirection']['surfaces']
    canvases = baked_canvases(game, chromium, surfaces['north']['palette'])
    catalog = []
    DEST.mkdir(parents=True, exist_ok=True)

    def add(scene, key, name, category, colors, size, texture, method, source, roughness=None, metalness=None):
        filename = f'{scene}-{key}.webp'
        if isinstance(texture, Path):
            shutil.copyfile(texture, DEST/filename)
        else:
            texture.convert('RGB').save(DEST/filename, 'WEBP', quality=93, method=6, lossless=method=='原模型基色')
        row = dict(id=f'mandala-{scene}-{key}', name=name, scene=scene, category=category,
                   colors=list(dict.fromkeys(c.upper() for c in colors)), url=filename,
                   tileMeters=size, method=method, source=source)
        if roughness is not None:
            row['roughness'] = roughness
        if metalness is not None:
            row['metalness'] = metalness
        catalog.append(row)

    def origin(m, detail):
        return f"{m['name']} v{m['version']} · {m['id']} · {detail}"

    for i, m in enumerate(room):
        finishes = m['interiorArtDirection']['surfaces']
        key, label = ('day','日间') if i < 2 else ('sunset','夕阳')
        wall = finishes['north']
        clover = i % 2 == 1
        motif, motif_name = ('clover','三叶草') if clover else ('leaf','尖叶')
        add('room',f'{key}-{motif}',label+motif_name+'墙纸','墙纸',wall['palette'],[.70,1.46],
            wallpaper(wall['palette'][0],clover,.65 if i<2 else .16),'平铺转译',
            origin(m,'interiorArtDirection.surfaces.north / roomReferenceAppearance.roomMotif'),wall['roughness'])
        if clover:
            continue
        floor, ceiling = finishes['floor'], finishes['ceiling']
        add('room',f'{key}-floor',label+'错缝木地板','木地板',floor['palette'],[5.6,2.52],
            room_floor(floor['palette']),'平铺转译',origin(m,'surfaces.floor / roomReferenceAppearance.roomGrain'),floor['roughness'])
        add('room',f'{key}-ceiling',label+'哑光顶漆','涂料',ceiling['palette'],[1,1],
            Image.new('RGB',(16,16),ceiling['palette'][0]),'原模型基色',origin(m,'interiorArtDirection.surfaces.ceiling'),ceiling['roughness'])

    farm_palette = ['#5B8448','#74974A','#6E9047','#5D8243']
    grass_layers = [('patches','斑块草地',[]),('clusters','带叶簇草地',['#91AE50','#83A44A']),
                   ('fine','细叶混生草地',['#91AE50','#83A44A','#78994E','#668944'])]
    for key, name, extra in grass_layers:
        add('farm','grass-'+key,name,'草地',farm_palette+extra,[15,15],
            mirror_crop(canvases['grass-'+key]),'平铺转译',origin(farm,'farmSurfacePattern · 地表渐次叠绘图层的镜像采样'))
    add('farm','earth','细砾夯土路','泥土与砂砾',['#D1965A','#C78A49','#EAB76B','#CDA374','#F4C68C'],[15,15],
        mirror_crop(canvases['earth']),'平铺转译',origin(farm,'farmSurfacePattern · 夯土与双色砂砾，无道路轮廓'))

    for key, face, name, size, stain in [('floorboards','floor','长板木地板',[6.90,3.78],'#af775c'),
                                          ('roof-boards','ceiling','屋顶木板',[6.81,3.01],'#97684e')]:
        finish = surfaces[face]
        roughness = .92 if face=='ceiling' else finish['roughness']
        original = workshop_assets/(key+'.webp')
        add('alchemy',key,name+'原图','木地板' if face=='floor' else '木纹',[stain],size,original,'原图',
            origin(workshop,'assets/alchemyWorkshop/'+original.name),roughness)
        scan = np.asarray(Image.open(original).convert('RGB'))/255
        color = linear(material_pixels(finish['palette'][0]))/linear(material_pixels(stain))
        add('alchemy',key+'-stained',name+' · 工坊染色','木地板' if face=='floor' else '木纹',finish['palette'],size,
            image(linear(scan)*color),'平铺转译',origin(workshop,f'alchemyWorkshopAppearance · {face} 染色倍率'),roughness)
    add('alchemy','element-paper','四元素纹章墙纸','墙纸',surfaces['north']['palette'],[10.75,10.75*2/3],
        canvases['paper'],'原程序烘焙',origin(workshop,'alchemyWorkshopTextures.createAlchemyWallpaper'),surfaces['north']['roughness'])
    rug_base = '#52362E'
    rug = Image.new('RGBA',canvases['rug'].size,rug_base)
    rug.alpha_composite(canvases['rug'].convert('RGBA'))
    add('alchemy','rug-embroidery','符文毯刺绣布面','织物',[rug_base,'#895C46','#C49A45'],[5,3.2],rug,
        '平铺转译',origin(workshop,'符文毯 m0 + createAlchemyRugEmbroidery 刺绣层'),1)
    add('alchemy','lamp-glass','琥珀色灯罩','灯饰',['#FFF0B1','#FFE29A','#F6BD6B','#C98746'],[.25,.27],
        canvases['glass'],'原程序烘焙',origin(workshop,'alchemyWorkshopTextures.createAlchemyLampGlass · 灯面色图'))

    timber_path = workshop_assets/'gallery-timber.webp'
    add('alchemy','gallery-timber','廊架刨木 · 中性纹理原图','木纹',['#7C7C7C'],[3.15,.92],
        timber_path,'原图',origin(workshop,'gallery-timber.webp / alchemyWorkshopRelief · 原始调制图，124 灰度对应单位倍率'),.93)
    timber = np.asarray(Image.open(timber_path).convert('RGB'))/124
    kinds = {'wood':'木纹','gold':'金属','silver':'金属','metal':'金属','stone':'砖石',
             'fabric':'织物','fur':'绒面','glass':'玻璃'}
    names = {'pine':'松木','oak':'橡木','birch':'桦木','walnut':'胡桃木','cork':'软木','dark':'深木',
             'bark':'树皮','brick':'砖砌','cobblestone':'卵石','marble':'大理石',
             'green':'绿','red':'红','purple':'紫','amber':'琥珀','blue':'蓝','pink':'粉'}
    for scene, m, folder in [('room',room[0],maps),('farm',farm,maps),('alchemy',workshop,workshop_map.parent)]:
        for (kind, variant),(asset,node,color) in first_tagged_models(m,folder).items():
            if kind not in kinds:
                continue
            key = kind+('-'+variant if variant else '')
            category = kinds[kind]
            description = origin(m,f'{asset} / {node} · base.{key}')
            method = '原模型基色'
            texture = Image.new('RGB',(16,16),color)
            size = [1,1]
            roughness = metalness = None
            finish_name = names.get(variant, '')+category if kind!='wood' else names.get(variant,'原木')
            if kind in ('gold','silver'):
                finish_name = '黄铜色金饰' if kind=='gold' else '银饰'
            if scene=='alchemy' and kind in ('metal','gold','silver'):
                roughness, metalness = {'metal':(.39,.50),'gold':(.29,.72),'silver':(.24,.72)}[kind]
                description += ' / tuneWorkshopReflectance'
            if kind=='wood' and scene in ('room','farm'):
                texture, size, method = prop_wood(color, scene, variant=='bark'), [3,1.5], '平铺转译'
                description += ' / '+('roomReferenceAppearance.roomGrain' if scene=='room' else 'farmReferenceMaterials')
            elif kind=='wood' and scene=='alchemy' and variant!='bark':
                texture = image(linear(material_pixels(color))*timber)
                size, roughness, method = [3.15,.92], .93, '平铺转译'
                description += ' / gallery-timber.webp · 宽板面木纹转译'
            elif kind=='stone' and scene=='farm' and variant!='cobblestone':
                roof = linear(material_pixels(color))[2] > linear(material_pixels(color))[0]*1.12
                texture = farm_bricks(color, roof)
                size, method = [3.12,1.84] if roof else [2.88,1.20], '平铺转译'
                finish_name = '蓝灰屋瓦' if roof else '砖砌墙面'
                description += ' / farmReferenceMaterials'
            elif kind=='fur' and scene=='room':
                texture, size, method = room_rug(color), [2.6,1.8], '平铺转译'
                finish_name = '人字纹缝边'
                description += ' / roomReferenceAppearance.roomCarpet'
            if method=='原模型基色':
                if kind in ('fabric','glass'):
                    # Some coloured glass/cloth stores dark brown underneath its
                    # overlaid shader. Here the selected finish is the part swatch.
                    finish_name = category
                if kind=='stone' and variant:
                    finish_name = names.get(variant,'石材')
                finish_name += '色样'
            add(scene,key,asset+' · '+finish_name,category,[color],size,texture,method,description,roughness,metalness)

    path = ROOT/'src/shared/mandalaMaterials.catalog.json'
    records = [json.dumps(row, ensure_ascii=False, separators=(', ', ': ')) for row in catalog]
    path.write_text('[\n  '+',\n  '.join(records)+'\n]\n',encoding='utf-8')
    print(f'{len(catalog)} materials, {sum((DEST/r["url"]).stat().st_size for r in catalog):,} bytes')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--game',type=Path,required=True)
    parser.add_argument('--chromium', default=shutil.which('chromium') or shutil.which('google-chrome')
                        or 'C:/Program Files/Google/Chrome/Application/chrome.exe')
    args = parser.parse_args()
    sync(args.game.resolve(), args.chromium)
