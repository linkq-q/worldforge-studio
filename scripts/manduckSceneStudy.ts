import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { needsBays } from '../src/server/manduckSelection';
import { ribbonWindows } from '../src/server/manduckRibbonWindows';
import type { EditableMap, MapAsset } from '../src/shared/map';
import type { MapCodePlannerOptions } from '../src/server/mapCodePlanner';
import { roomLookBrief } from '../src/shared/roomFinishLibrary';

// Isolated two-call study. The same case has one locked inventory for all arms.
type Study = NonNullable<MapCodePlannerOptions['sceneStudy']>;
type Sketch = {
  boxes: {id:string; center:number[]; size:number[]; min:number[]; max:number[]}[];
  lines: {id:string; points:number[][]; length:number}[];
  issues:string[];
};
const round = (v:number) => Math.round(v*100)/100;
const point = (v:unknown, n:number): v is number[] =>
  Array.isArray(v) && v.length===n && v.every(a=>Number.isFinite(a) && Math.abs(a)<1000);

// Closed drawing vocabulary. Parse literal geometry only, never evaluate planner text.
export function drawSketch(brief:string, [w,h,d]:number[]): Sketch {
  const result:Sketch = {boxes:[],lines:[],issues:[]};
  const names = new Set<string>();
  const inside = (x:number,z:number) => Math.abs(x)<=w/2 && Math.abs(z)<=d/2;
  for (const row of brief.split('\n')) {
    const match = /^\s*(box|line)\((.*)\);?\s*$/.exec(row);
    if (!match) continue;
    try {
      const [id,c,s] = JSON.parse('['+match[2]+']');
      if (typeof id!=='string'||!id.trim()||names.has(id)||names.size>=24) throw Error();
      if (match[1]==='box') {
        if (!point(c,3)||!point(s,3)||s.some(v=>v<=0)) throw Error();
        const min=c.map((v,i)=>round(v-s[i]/2)),max=c.map((v,i)=>round(v+s[i]/2));
        if (!inside(min[0],min[2]) || !inside(max[0],max[2]) || min[1]<0 || max[1]>h)
          result.issues.push(id+' 越出场地包围盒');
        result.boxes.push({id,center:c,size:s,min,max});
      } else {
        if (!Array.isArray(c)||c.length<2||c.length>48||!c.every(p=>point(p,2))) throw Error();
        if (c.some(([x,z])=>!inside(x,z))) result.issues.push(id+' 线越界');
        const length=c.slice(1).reduce((n,p,i)=>n+Math.hypot(p[0]-c[i][0],p[1]-c[i][1]),0);
        result.lines.push({id,points:c,length:round(length)});
      }
      names.add(id);
    } catch {result.issues.push('未识别草图指令 '+row.slice(0,64));}
  }
  if (!names.size) result.issues.push('未取得可计算的白盒');
  for(const [i,a] of result.boxes.entries()) for(const b of result.boxes.slice(i+1)) {
    const overlap=a.min.map((v,j)=>Math.min(a.max[j],b.max[j])-Math.max(v,b.min[j]));
    if (overlap.every(n=>n>0)) result.issues.push(a.id+' 与 '+b.id+' 体块相交，确认是否刻意');
  }
  return result;
}

const questions = `你负责曼德鸭派对游戏的关卡策划与建筑空间设计。猎鸭和躲鸭都能跳和短飞，玩家可自由变身为环境物件。收到的是一项具体的场景委托。
先从玩家的第一眼和移动过程、场所里的人怎样使用它、追逃与伪装能发生在哪里，挑出决定这张图成败的尖锐问题。每个问题要能改变空间设计，舍去换个题目也成立的空话。
用简短自然语言提问，再给出一个鲜明的核心构思，让不同活动借同一个空间关系彼此呼应，指出最值得留空和最值得做丰富的地方及原因。把具体解法交给下一位写程序的设计师。题面中的关系优先。只用库存。中文，约300字。`;
const sketch = `
另用轻量白盒表达你最重要的空间判断。在文末每行写一条可计算指令，参数用 JSON 字面量，示例 box("短名",[0,2,1],[6,4,3]) 表示中心 XYZ 和宽高深；line("短名",[[0,0],[4,2],[8,3]]) 表示 XZ 折线。自行选择少量主形体和线，不列家具清单。水平原点在场地中心，北是 -Z，Y 向上，米。留意不同高度的体块。白盒是给下一轮的设计参照。`;

const build = `你负责用一段可执行场景程序回答策划问题。直接输出 function plan(api) { ... }，内部可自由定义局部函数、数组、循环、分支和数学公式。使用有界的同步 JavaScript，不访问外部环境，不引用未列出的接口。
让同一条空间规律管住多种活动。用自定义函数把相关对象组织在一起，实际摆放后用返回值继续推导周围设施。以玩家平视、转身和短飞时的画面检验设计。视觉主次、建筑轮廓、动线和不同的藏身机会都靠具体空间表达。完整布置题目所需的各处，通道留够转身和搜查的余量，独立设施不要挤出难走的窄缝。重复有意义的组合，陈列有疏密差异。只输出一次完整脚本。
房间或场地水平中心为原点，北 -Z，Y 向上。尺寸和位置用米，rotationY 弧度，默认朝 +Z。Math.random 已按种子固定。
api.place({assetId,position:[x,y,z],rotationY?,dimensions?:[宽,高,深],facing?:{target:已放实例ID或路线ID}}) 用物件底面中心放置，通常沿用库存尺寸，返回实例ID字符串，未放下可能为空。assetId 按下方目录原样复制，款式可以多次使用。
api.inspect(实例ID) 返回当前已摆物件在世界中的可见包围盒 {center,min,max,size}，每项为 XYZ 三个数的数组，找不到返回 null。用大件的实际范围推导伴随设施。仅为脚本执行此刻的几何，不含之后自动陈列。
api.route({id,points:[[x,z],...],width,curve?:"catmull-rom",surface:"none"}) 记录动线，返回路线ID。按场所选择数量。
普通设施也可以直接 place。若想省去一排设施的局部排布，先 api.area("短ID",[中心X,中心Z,宽,深],"活动名") 声明作业范围，返回短ID，再 api.compose([{zone:短ID,pattern,items:[款式ID],count:主体数,companions?:[配套款式ID],face?:实例ID,series?:true}])，返回落下的主体和配套实例ID数组。pattern 选 aisle 成排、island 成组、stall 工位、wall 靠墙、yard 散布、street 临街(加 along:路线ID)、grove 树丛。弧形座椅用 aisle 加 arc:true 和 face。自己定义排列时可完全省略 area 与 compose。
api.nest([{host:款式ID或实例ID,at:"top",items:[小物款式ID,...]}]) 后置陈列，可选 top/seat/inside/under 真实接触面，尽量多种备选，留给玩家混入的位置。api.assetSpace(款式ID) 返回局部支撑面 supportSurfaces 和部件 parts。api.stock("组名") 返回款式ID数组。
游戏默认 8 人，站姿高 1.8m、半径 0.45m。只用下方目录，不申请新模型。`;
const indoor = `室内普通落地用 api.place({assetId,position:[x,z]})，需要高度才用 [x,y,z]，Y=0 为地面。api.roomPoint(x,z,高度=0) 返回室内 XYZ。api.ceilingPoint(x,z,物高,顶下距离) 返回吊挂物底面 XYZ。先选 api.roomFinishes({look:"套装ID"})。门窗用 api.opening({id,kind:"window"或"door",wall:"north"或"south"或"west"或"east",offset,bottom,width,height}) 返回洞口ID，offset 是沿墙坐标。门扇用 api.place({assetId,roomOpeningId:洞口ID})，窗引入天光。站在楼板下和最远处检查光从哪里来，保证阴影里能辨认人和物。api.hang({wall,assetId,count}) 布置墙挂。若需切角，在开门窗和放物前一次 api.roomShape([{corner:"nw",kind:"chamfer",x:3,z:3}])，角可用 nw/ne/sw/se，kind 也可 notch。主题单层。`;
const outdoor = `室外围墙自动生成，留出边距。api.spawn([x,z],yaw度数) 设置出生点。api.place 的 position:[x,z] 自动贴地。先处理场地，再在实际地面上组织活动。api.water("id",{type:"lake"或"river"或"ocean",points:[[x,z],...],level:0,depth:2,width:6})，海与湖用多边形，河用中心线。api.environmentSample([x,z],{footprint:[宽,深]}) 返回 height,slope,waterDistance,insideBounds,heightRange，结合采样选择位置。重要道路用 api.route 的 surface:"soil"。api.surface({id,surface:"paving"或"grass"或"sand",region:{kind:"polygon",points:[[x,z],...]}}) 绘地块，也可 region:{kind:"circle",center:[x,z],radius}。路、地面和设施共用几何依据，交接自然。`;

// Choose the empty shell before either call. Existing constructions and
// explicit dimensions are preserved, and both designers see the same height.
export function prepareStudyRoom(map:EditableMap, prompt:string, footprint?:[number,number]):EditableMap {
  if(!map.room || map.objects.length || map.room.openings.length || /(?:层高|高[度约]?\s*\d+\s*[米m])/.test(prompt))return map;
  if(!footprint && /小型|迷你|街角小|袖珍|小店|小馆|小厅/.test(prompt) && !/大型|巨型|宏大|开阔/.test(prompt))
    footprint=[Math.min(28,map.room.size[0]),Math.min(18,map.room.size[2])];
  const height=/(三|3)\s*(层|楼)/.test(prompt)?21.6:/(两|二|2)\s*(层|楼)/.test(prompt)?14.4:0;
  // A creator can choose a smaller empty site. A sized or occupied
  // building already has a brief; never resize it to match its category.
  const fit=footprint && !/(宽|进深|长|深度)\s*\d+|\d+\s*(?:米|m)?\s*[x×*]\s*\d+/i.test(prompt) &&
    !map.room.cuts?.length && !map.guides.length && !map.paintStrokes.length &&
    map.room.position.every(n=>n===0) && footprint.every((n,i)=>Number.isFinite(n) && n>=12 && n<=map.room!.size[2*i]);
  if(!fit && height<=map.room.size[1])return map;
  const next=structuredClone(map);
  next.box.size[1]=Math.max(height,next.box.size[1]);
  next.room!.size[1]=Math.max(height,next.room!.size[1]);
  if(fit && footprint) {
    if(!height && !/挑高|复式|夹层|回廊|楼上|多层|楼梯|楼台|中庭|空中/.test(prompt))
      next.box.size[1]=next.room!.size[1]=Math.min(next.room!.size[1],Math.max(7.2,Math.min(9,footprint[1]*.42)));
    next.box.size[0]=next.room!.size[0]=footprint[0];
    next.box.size[2]=next.room!.size[2]=footprint[1];
  }
  return next;
}

// Keep mechanisms and inventory distinct. Raw inventory is also needed for
// replays. Expose only relevant, standalone candidates to the layout author.
// Shortlist components, never the archived buildings, placements or scripts.
let parts:MapAsset[]|undefined;
export function studyParts(brief:string) {
  parts??=JSON.parse(gunzipSync(readFileSync(new URL('../assets/manduck/study-parts.json.gz',import.meta.url))).toString('utf8')) as MapAsset[];
  const stone=/石|堡垒|古典|欧陆|古堡|宫殿|竞技场|斗兽场|城堡|欧式|西式|神庙|遗址|拱廊|罗马|看台|剧场|引水渠/.test(brief);
  const masonry=/长城|古墙|防御|垛墙|堡垒|要塞|边关|关隘|城防|烽火|石墙|城堡/.test(brief);
  const east=/中式|宫城|长城|关隘|烽火台|古风|园林|皇家|国风|城门|宫墙|城楼|楼阁|寺庙|古镇|水乡|楼台|飞檐/.test(brief) || (!stone && /古城/.test(brief));
  return parts.filter(a=>{
    if(a.tags?.includes('masonry'))return masonry;
    if(a.tags?.includes('heritage-east'))return east && !(masonry && /朱红城墙|皇家观礼/.test(a.name));
    if(a.tags?.includes('heritage-stone'))return stone && (!east || /西式|罗马/.test(brief));
    if(/跑|队|举牌/.test(a.name))return /赛|运动队|运动|体育|训练|跑|球场|看台|举牌|助威/.test(brief);
    if(/餐/.test(a.name))return /食|餐|吃|咖啡/.test(brief);
    if(/园丁/.test(a.name))return /公园|园林|花|植物|农/.test(brief);
    return true;
  }).map(a=>({...a,createdAt:0,updatedAt:0,prompt:a.name}));
}
export function studyStock(assets:MapAsset[],indoor:boolean,brief:string):MapAsset[]{
  const result=new Map<string,MapAsset>();
  for(const asset of [...(indoor?ribbonWindows():studyParts(brief)),...assets]){
    const tags=asset.tags??[];
    const name=asset.name;
    if(!indoor && /水草|海草岩|海藻丛|水藻|碎石堆|水底碎石|卵石丛/.test(name))continue;
    if(!indoor && /举牌鸭|白石阶梯看台/.test(name) && !/赛|运动|演出|看台|剧场|观众|助威|举牌/.test(brief))continue;
    if(!indoor && !brief.includes(name) && /毛巾车|贯通冲洗|泳圈|救生岗|遮阳伞组|浴巾篮|沙滩伞|浅海浮标/.test(name) &&
      !/海|水上|水边|泳|沙滩|救生|浴|浮|漂|戏水|码头|河|岸|湖|溪|池塘|港湾|漂流|beach|water/i.test(brief))continue;
    if(tags.includes('exterior') && tags.includes('door') && !indoor)continue;
    if(/外围栏|外围护墙|环场围栏/.test(name) && !brief.includes(name))continue;
    const purpose=name.match(/篮球|羽毛球|排球|足球|滑板|冰球|网球|棒球|保龄球|晾衣|晾晒|鞋柜|衣帽|洗衣|种植|畜牧/);
    if(purpose && !(/百货|试穿|衣服/.test(brief) && purpose[0]==="衣帽") && !brief.includes(purpose[0]) && !/综合运动|多种球类|各类球场/.test(brief))continue;
    const heads=(asset.modelJson as {nodes?:{id?:string}[]})?.nodes;
    const wearable=Array.isArray(heads) && heads.some(n=>/^head(_[0-9]+)?$/i.test(n.id??'')) &&
      /鸭|队员|团员|学生|游客|客人/.test(name) && !tags.some(t=>t==='no-carry'||t==='carry-head');
    result.set(asset.id,wearable?{...asset,tags:[...tags,'carry-head']}:asset);
  }
  return [...result.values()];
}

const guided = `
库存只是节选。设计一个正在使用的地方，写清谁正在做什么，哪些实物的相对位置能让人一眼认出这件事。明确区分“有活动需要腾出空间”和“只供通行”。前者要让动作或参与者可见，后者留得出横穿和搜查的路。走过每处重要空间，想象靠近时能混入什么，另一个人能从哪侧看见并找到他。固定设备按操作和归还方式组织，移动物与自然生长可以有变化。先判断同时发生多少不同的事，多少人围绕它们。让一次事件中不同角色的处境留下可以辨认的痕迹。`;
const arrange = `
先落实委托的主体和每项核心活动，沿用策划里人和实物的位置关系。优先为活动本身写可调用的函数，落地后再让通行和陪衬适应它。路线和空地本身不能表现正在发生的活动。用已成功放下的实例作依据，必要物件放不下就在同一活动空间换一个可用位置。主件没放成时，同伴仍可独立开展什么活动？避免一个落位失败导致整层退出。每层也要看得出用途。用实际服务人数与操作方式估算设施数量。高辨识度的独立物，重复时要能说出每一件为何在这里。先布每处活动的关键道具、使用者和配套组，再按实际同时使用人数定组数。按可容纳人数计算坐席，一件多人连座已经能坐几个人。让不同组处在不同使用阶段，给玩家留空位。用楼面尺寸检验是否放得下，别用长度反推要摆多少组。哪些活动彼此需要看见、来往或共享东西，哪些需要隔开？用可辨认的大小轮廓和视线纵深表现它们。以 api.spawn([脚下x,z],[想看到的x,z]) 选地面首视点，确认视线能穿过已有设施。局部秩序服从各自用途，交接处用共享活动衔接。站在实际使用者的位置看，给8人留出看清场面、穿行和折返的空间。自写布置函数优先，compose 适合规则中型设施，返回为空就用实测尺寸直接摆必要主体。小座位、参与者、悬挂展品优先用 place。普通家具尺寸用米，调整外形注意保持比例。成群展示需要不同体量和轮廓时，主动在库里找到多种独立中件，错开剪影，别用一堆微小复制品代替。固定物服从所在空间的方位和操作面。可移动物按刚才发生的事留下痕迹，自然物随生长条件形成疏密。只放能说出用途的组合，建筑构件应有实体归属。以转过之后的世界占地决定排距，旋转90度时宽深交换。成组设施之间留出至少1.5米的横穿口，给变身留自然空位。小物在目录写 carry-top/seat/inside/under/head 的承载位用 nest，批量用同一款式ID作host，提供几个尺寸合适的备选，本地按组留空。脚本辅助函数建议解构命名参数，避免资产ID与坐标错位。款式ID从目录完整照抄。球类场地会按球网或正对的一对球门/篮架自动画线，球网横跨短边，以其中心和朝向留出整场，球门或篮架本地 +Z 对着场中央。`;
const interiors = `
从下面选一套墙面地板呼应主要家具的材质和光色，控制大面积底色。真实采光窗会自动装框，门窗合计不超过32个，开口不可交叠。墙挂要用 wall-mounted。用 api.rug([中心X,中心Z,宽,深],"amber"或"pine"或"red"或"compass") 在一楼铺地毯，返回成功与否。用一两块建立主次。根据用途选择，围坐、听讲、休息和阅读区可以铺足以托住一组座席的大毯，主通道可用长毯，比赛场与湿区保留原地面。
需要多层时，自行用局部函数设计楼板的实际轮廓。先调用 const floors=api.tiers({plan:[二楼板组,三楼板组]})，两层则只传二楼板组。每层板组是矩形数组，每片为 [全楼唯一名称,x0,z0,x1,z1]，用平面两对角世界坐标，名字可按用途取。楼板轮廓和各层之间的关系自行决定，按实际用途给足面积。需要斜向视线或转身处切角时可在 tiers 传 bevels:{板名:切角米数}，只削临空角，不动接缝和梯口。相接的片共享至少2米的边。分离的板组分别需要落梯空间。默认每段上升约7米，供人长时间活动的空间优先留足约6至7米。楼板下和挑空一侧都要容得下灯具和仰视，不必把高度都留给屋顶。空间不受限时优先用默认值。需要不同净高时各段层高可以不同，在 tiers 参数内传 rises:[逐段上升米数]，每段4至8米，最上层到顶至少留4.5米。程序自找梯位并装护栏，梯长约为上升高度的两倍，宽3米。给楼梯起步、转身、观察都留空间。
返回每层 {y,from,to,parts,stairs,access}，stairs 列出所有楼梯，access 是梯口转身矩形 {x,z,width,depth}，floors[0] 是二楼，from、to 为楼梯下上端 XYZ。检查返回值，未接通会返回空数组，可在脚本内调整几何重试。程序会按家具实测能否绕行，直接试放，勿再把整条直线预判为禁区。按返回的实测 parts 数组 {name,source,x,z,width,depth} 布置各层，x,z 是中心。楼梯可能切分楼面，按 source 原名查看同区所有片，最大片保留原名，按各片实际 name 摆放。沿原来规划的整层关系看一遍，组装件要确认关键部件是否都在，不能因为被切成几片就只用第一片。api.up(区.name,款式ID,u,v,朝向弧度) 返回实例ID或空串，u,v 从西到东、从北到南各0到1。为保留侧向通道，up 可在本板内小幅侧移或等比微调默认尺寸，用返回的实例查询实际位置，返回空串表示未落地。大件先验尺寸，检查落地结果，为同一活动选备选站位。用楼面宽深判断每一段实际可用的空间，留出穿行和折返余量。楼面随活动所需的纵深收放，比较闲的看台可以收窄，留出挑空。楼层上下共用一处挑空时可共用一个采光中心。站在各层的落脚处考虑眼前能看懂什么活动，怎样自然混进去。
高位模型含标本、吊灯优先 api.suspend(款式ID,x,z,顶下净距米数,朝向弧度)，按真实高度吊挂，大中小组错落穿插，给视线留出前后深度，主体离顶足够远。
站在夹层下、楼梯出口和各层工作面看，明暗有别且暗处能辨物。按视线与受光位置反推开窗方向、形状和高度。检查光会不会被楼板挡住。侧窗能照亮活动时保留原顶。有明确采光或建筑用途才需要以下屋顶接口。
api.roof({shape:"classic"平窗 | "dome"穹顶 | "octagon"八角 | "vault"筒拱,center:[x,z],size:[宽,深],angle:平面旋转度数,rise:起拱米数0至6})，可用 {shape:"polygon",points:[[x,z],...],rise:2} 画凸多边形。开口完全在室内且互不重叠，返回成功与否。通透建筑优先用库存里的可拼曲顶 api.roof({shape:"assembly",assetId:拱顶建筑件ID})，程序按真实尺寸拼完整屋面，自动取消盒盖，勿重复摆架。已有自搭屋面用 {shape:"open"}，没有合适构件才用 {shape:"glass",rise:4} 做整片弧形玻璃顶。立面用连续长窗，门窗不可重叠。`;
const grounds = `
室外按人从哪来、去哪儿组织空间。先定义活动入口与路口的共享坐标。真实行走的主路及通往重要设施的支路用 api.route 的 surface:"soil"，surface:"none" 只是不可见的参考线。开放线路的两端使用已放入口、真实路口或能看见的停靠设施的位置。只有围界或空旷铺地时，在最近的真实路口收束，终点留减速和转身余地。路网可用 api.routeNetwork({id,nodes:[{id,point:[x,z]}],edges:[{id,from:节点ID,to:节点ID,via:可选转弯点数组,width,surface:"soil"}]}) 让相邻段共用路口，返回路线ID数组。分清穿行的路与停留的场地，避免铺成一片。先放主体再接路，api.approach(实例ID) 按实际尺寸与朝向取门前站点，返回 {front?:[x,z],back?:[x,z],through:boolean} 或 null。取 front 或 back 为真实路端，through 为真才可直穿。然后布置家具，堵住已画路中线、相接门洞或穿入实体的地面摆件会返回空串。把工作、排队和休息放在路旁的加宽处。室外落地 position:[x,z]。position:[x,y,z] 的 y 是底面海拔，dimensions[1] 只改变物件本身的高度。球场与缓冲在同一平地，对向设备 rotationY=Math.atan2(对面x-自己x,对面z-自己z)。`;
const building = `
顺着建筑画一段有代表性的剖面，按策划的承托关系在同一轮廓上延续，决定哪里开门、转角、断开或改变高低。可自由写函数。推荐对每段 s 调一次 const ids=api.bay({...s,layers})，按从下到上叠放本段，返回每件实例ID数组。s 含 x,z,width,rotationY，可选起点海拔 y，默认地表。layers 是数组，每项 [款式ID,构件高度,进深,可选沿正面偏移米数,可选替换宽度]。程序按实测承托平面累加高度。对返回的实例，api.inspect(id).max[1] 即承托高度，visualMax 为含饰边外沿。段数和层次由空间决定。用 api.spans 的弦长及 depth 转角补量拼出连续立面。只有顶面能承托的构件才向上叠。线性部件沿同一根轴线逐段接到下一个转角、洞口或收边。与楼身一体的高差交通需要真实的上下落点。独立放置的装饰门墙不能代替一栋可进入的建筑。
给可停留的台面、台阶看席放人或物用 api.perch({host:已放实例ID,assetId:单人或物品款式ID,u,v,rotationY?})，u 从左到右，v 从后到前，均为 0 到 1 的相对位置，自动测这里的真实高度。优先单人、单件，踏面太窄返回空串，改选占地较小的物件或留空。交错选择有生活感的几处，保留空席与通行面，避开楼梯。`;
const waterside = `需要水域时用 api.water("id",{type:"lake",points:[[x,z],...],level:0.45,depth:2,carveTerrain:true})，适用于湖与有纵深的海湾。先让水塑造两岸空间。河溪用 type:"river" 加 width 和不闭合中心线，先取场内的内弯、外弯，再接两端的入水出水口。将岸路和驿站从河道推算出来，让两岸都能容下人和设施。海岸从水陆活动推导凹湾。岸边建筑宜让轮廓随水势转向，取岸线相邻点的切向、陆侧与净深来推算。默认平地高0.5，海拔淹没模式不会自动挖出水。用真实水陆交界组织岸线，涉水小物可显式指定 [x,水面高度,z]。在可接近的水面组织有遮挡、有缝隙的活动，让变身后的人能混入相似物。玩家在水底走，从岸上往下看，水下哪里真能遮住身形，怎样从岸边进去再出来？开挖后用 api.shore(水域ID) 实测水岸，返回沿岸站点数组。河流按 bank 为 "left" 或 "right" 分成顺流的两岸，适合定位驿站、渡口和桥头。通行路按实际地面采样，转弯与两端也要复查，留出离水退距。跨水用 api.bridge({waterId,crossingCenter:[水中x,z],direction:[跨水方向dx,dz],dimensions:[宽,高,长]})，成功返回 {ends:[[x,z],[x,z]],walkY}。两岸接路取实际 ends，桥头对准通行开口，留出转身空间。自行拼接步行板面时，给 api.place 传 walkY:目标行走面海拔（与实测岸面齐平），会按实际板面反推底脚，position 用 [x,z]。每站 land、edge、wade、deep 均为[x,z]，依次是陆侧、岸线、约1米水深、较深水域，depth 是深处水深。access 为真表示该段保留上下岸通道。其余站点的 wade 适合能让玩家站在水底变身混入的浮物，深处配鱼和远景。水底干净。水上的东西只选有用途的，避免把岸边活动变成整排浮具。结合不同尺度的水上生命或浮具，在水域内部不同岸段留出能变成同伴的空隙。鱼类 position:[x,z] 在可见底面上方，选 float 时分布在不同水深。浮具停在水面，用 api.place({assetId,position:[x,z],contact:"float",waterId:"已建水域id"})。`;


export function sceneStudy(arm:'A'|'B'|'C'|'D', map: EditableMap, prompt:string, capture:(v:Sketch)=>void): Study {
  if (arm==='A') return {};
  const size=map.room?.size ?? map.box.size;
  const enhanced=arm==='D';
  const roomGuide=enhanced || /(?:[23二三两]层|[23二三]楼)/.test(prompt) ? indoor.replace('主题单层。','') : indoor;
  const oneStorey=enhanced && size[1]<10;
  const roomTools=oneStorey ? interiors.replace(/需要多层时[^\n]*/,'本场地按单层安排，保留窗前视线。') : interiors;
  const topic=prompt.split('本次库存')[0];
  const water=/水上|泳|海|岸|河|溪|湖|池塘|水域|水边|桥|沙滩|码头|湿地|滨水|水鸟|江畔|水乡|池边|港湾|water|river|lake|beach/i.test(topic);
  let landGuide=outdoor;
  if(enhanced) {
    const athletic=/田径|运动场|接力|跑步|跑道|运动会|校运会|慢跑|夜跑|running track/i.test(topic);
    const assemble=needsBays(topic);
    const drawing='同一条折线或曲线能同时控制铺色、建筑和活动。path={points:[[x,z],...],closed:true或false,curve:"polyline"或"catmull-rom"}，已有道路或跑道直接用 path={routeId:路线ID}。api.stripe({...path,id:"唯一名",width:米,color:"#ad5334",edge:"#fff2c2",dash:米}) 只画地面色带，边线和虚线可省，后画的覆盖前面的。适合场地界线、步道镶边、导视、装饰图案。api.spans({...path,step:建议每跨米数}) 返回连续段数组，每段 {a,b,x,z,width,rotationY,normal:[nx,nz]}，a、b 为端点，x,z 为跨中，width 是精确弦长，rotationY 让构件的宽沿路径，normal 是正面方向。拼接时加 depth:构件进深，width 含转角补量。遇坡道和急弯用 followGround:true 自适应短跨，返回每跨实测 low、high 海拔，底部压入低处、高处留净高，连续直段尽量共檐。直线逐边均分保留拐角，曲线按弧长，也可传 count 指定总跨数。可用来布置连续墙、成排行进的人、沿途设施或分段留口。';
    const landscape=/山岭|长城|山地|山脊|丘陵|半山|山坡|山脚|山谷|峰顶|山路|高低起伏|坡地/.test(topic) && !/平地|平坦|无高差/.test(topic);
    const relief=landscape?'地势起伏用 api.relief({baseY:0.5,forms:[{kind:"ridge",points:[[x,海拔y,z],...],width:山脊总宽米}]})，先于水和所有建筑，只调一次，points 取界内至少两点、相邻间距至少1米，宽度不少于2米，中间四成是脊顶。以这条平面轴线计算实际标高和建筑分段，让高低变化沿路可见。坡上墙基向下埋到较低端，顶面相邻跨的高差要能迈步或跳跃。高架通路走在构件顶面，地面引导路只画到入口。':'';
    const site=grounds+relief+drawing+(assemble || athletic ? building:'')+(athletic?'田径跑道用 const loop=api.track({id:"loop",center:[x,z],size:[外宽,外深],lanes:4,laneWidth:1.2,color:"red"或"blue"}) 自动绘制闭合弯道、白色分道线与终点。返回 {id,inner:[净宽,净深],points,width,center}，越出场地返回 null。以 points 取样安排跑者，以 inner 定内场。非标准路线可用 api.route({id,points,width,curve:"catmull-rom",closed:true,surface:"track",lanes:2})。':'')+(water?waterside:'');
    landGuide=outdoor.replace(/api.water.*?中心线。/,'').replace('api.spawn([x,z],yaw度数) 设置出生点。','')+site;
  }
  return {
    studioTools:enhanced,
    plan:questions+(enhanced && !map.room && /河|溪|运河|江畔/.test(topic)?'先设计水系再考虑道路。水从哪里进，怎样穿入场地腹地形成内外弯，怎样从另一处离开？两岸各发生什么，哪里能过河？':'')+(enhanced && !map.room && needsBays(topic)?'先想象从场地走进主体，再从里面望回入口。什么地方真的开放？哪道边界应该连续，哪里需要开口？选择同一建造体系的部件，考虑其承托和接缝。利用现场地势自然抵达有人活动的高度，让交通融入建筑自身。':'')+(arm==='C'?sketch:enhanced?guided+(map.sceneMode==='indoor'?
      '上楼之后体验发生什么变化，值得专程跑上去吗？按实际所需的开间设计楼面，活动只用一角就做一角。'+(oneStorey?'单层小场地。':'')+'写出入场那一眼最想让玩家看清的东西。按平面和剖面一起想象：每层哪里值得停留，能与哪里互相看见？外轮廓和净高如何配合这些视线和活动？光源的方向、形状和影子怎样引导这一眼？':
      '从场所特有的事件推导现场需要哪些真实设施。想象入场者一路走到每处活动，如何辨认目的地？重要线路两端让人看到什么、下一步走到哪里？一整片铺地里，靠什么辨认入口和去向？围绕建筑与顺势延伸的空间，哪种更能表现这里的尺度？把需要遮蔽或停留的活动组织在能走进去的设施里，外轮廓和入口如何让人从远处认出它的用途？横跨水域的行程怎样走完？从场地中心回望，哪里有遮挡、哪里能看得远？') :''),
    layout(brief,catalog) {
      const info=[prompt,'场地宽高深 '+size.join(' × ')+' 米', '策划交接',brief];
      if (arm==='C') {
        const drawing=drawSketch(brief,size);
        capture(drawing);
        info.push('本地计算的白盒，按实物调整。体块与折线仍需你用场景程序落实。',JSON.stringify(drawing));
      }
      const program=enhanced?build.replace('让同一条空间规律管住多种活动。',''):build;
      return [[program+(enhanced?arrange:''),map.sceneMode==='indoor'?roomGuide+(enhanced?roomTools:'')+'\n'+roomLookBrief(map.seed):landGuide,
        '库存行依次为款式ID、名称、宽、高、深、分类与标签。',catalog].join('\n'),info.join('\n')];
    }
  };
}
