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
export function prepareStudyRoom(map:EditableMap, prompt:string):EditableMap {
  if(!map.room || map.objects.length || map.room.openings.length || /(?:层高|高[度约]?\s*\d+\s*[米m])/.test(prompt))return map;
  const height=/(三|3)\s*(层|楼)/.test(prompt)?21.6:/(两|二|2)\s*(层|楼)/.test(prompt)?14.4:0;
  if(height<=map.room.size[1])return map;
  const next=structuredClone(map);
  next.box.size[1]=Math.max(height,next.box.size[1]);
  next.room!.size[1]=height;
  return next;
}

// Keep mechanisms and inventory distinct. Raw inventory is also needed for
// replays. Expose only relevant, standalone candidates to the layout author.
export function studyStock(assets:MapAsset[],indoor:boolean,brief:string):MapAsset[]{
  const result=new Map<string,MapAsset>();
  for(const asset of [...(indoor?ribbonWindows():[]),...assets]){
    const tags=asset.tags??[];
    const name=asset.name;
    if(tags.includes('exterior') && tags.includes('door') && !indoor)continue;
    if(/外围栏|外围护墙|环场围栏/.test(name) && !brief.includes(name))continue;
    const purpose=name.match(/篮球|羽毛球|排球|足球|滑板|冰球|网球|棒球|保龄球|晾衣|晾晒|鞋柜|衣帽|洗衣|种植|畜牧/);
    if(purpose && !brief.includes(purpose[0]) && !/综合运动|多种球类|各类球场/.test(brief))continue;
    const heads=(asset.modelJson as {nodes?:{id?:string}[]})?.nodes;
    const wearable=Array.isArray(heads) && heads.some(n=>/^head(_[0-9]+)?$/i.test(n.id??'')) &&
      /鸭|队员|团员|学生|游客|客人/.test(name) && !tags.some(t=>t==='no-carry'||t==='carry-head');
    result.set(asset.id,wearable?{...asset,tags:[...tags,'carry-head']}:asset);
  }
  return [...result.values()];
}

const guided = `
库存只是节选。设计一个正在使用的地方，写清谁正在做什么，哪些实物的相对位置能让人一眼认出这件事。明确区分“有活动需要腾出空间”和“只供通行”。前者要让动作或参与者可见，后者留得出横穿和搜查的路。走过每处重要空间，想象靠近时能混入什么，另一个人能从哪侧看见并找到他。固定设备按操作和归还方式组织，移动物与自然生长可以有变化。建筑轮廓与每层的高度、面积和朝向由视线、用途和委托推导。`;
const arrange = `
先落实委托的主体和每项核心活动，沿用策划里人和实物的位置关系。优先为活动本身写可调用的函数，落地后再让通行和陪衬适应它。路线和空地本身不能表现正在发生的活动。用已成功放下的实例作依据，必要物件放不下就在同一活动空间换一个可用位置。主件没放成时，同伴仍可独立开展什么活动？避免一个落位失败导致整层退出。每层也要看得出用途。用实际服务人数与操作方式估算设施数量。高辨识度的独立物，重复时要能说出每一件为何在这里。成排设施按同时发生的活动定组数，先给最有意义的几组配上不同使用痕迹和可混入的空档。剩余空间如何服务另一种动作，和前一组有什么联系？哪些活动彼此需要看见、来往或共享东西，哪些需要隔开？用可辨认的大小轮廓和视线纵深表现它们。以 api.spawn([脚下x,z],[想看到的x,z]) 选地面首视点，确认视线能穿过已有设施。局部秩序服从各自用途，交接处用共享活动衔接。站在实际使用者的位置看，给8人留出看清场面、穿行和折返的空间。自写布置函数优先，compose 适合规则中型设施，返回为空就用实测尺寸直接摆必要主体。小座位、参与者、悬挂展品优先用 place。物件尺寸是米，dimensions 三轴同比变化。成群展示需要不同体量和轮廓时，主动在库里找到多种独立中件，错开剪影，别用一堆微小复制品代替。固定物服从所在空间的方位和操作面。可移动物按刚才发生的事留下痕迹，自然物随生长条件形成疏密。只放能说出用途的组合，建筑构件应有实体归属。成组设施之间留出至少1.5米的横穿口，给变身留自然空位。小物在目录写 carry-top/seat/inside/under/head 的承载位用 nest，批量用同一款式ID作host，提供几个尺寸合适的备选，本地按组留空。脚本辅助函数建议解构命名参数，避免资产ID与坐标错位。款式ID从目录完整照抄。球类场地会按球网或正对的一对球门/篮架自动画线，球网横跨短边，以其中心和朝向留出整场，球门或篮架本地 +Z 对着场中央。`;
const interiors = `
从下面选一套墙面地板呼应主要家具的材质和光色，控制大面积底色。真实采光窗会自动装框，门窗合计不超过32个，开口不可交叠。墙挂要用 wall-mounted。用 api.rug([中心X,中心Z,宽,深],"amber"或"pine"或"red"或"compass") 在一楼铺地毯，返回成功与否。用一两块建立主次。根据用途选择，围坐、听讲、休息和阅读区可以铺足以托住一组座席的大毯，主通道可用长毯，比赛场与湿区保留原地面。
需要多层时，自行用局部函数设计楼板的实际轮廓。先调用 const floors=api.tiers({plan:[二楼板组,三楼板组]})，两层则只传二楼板组。每层板组是矩形数组，每片为 [全楼唯一名称,x0,z0,x1,z1]，用平面两对角世界坐标，名字可按用途取。楼板轮廓和各层之间的关系自行决定，按实际用途给足面积。需要斜向视线或转身处切角时可在 tiers 传 bevels:{板名:切角米数}，只削临空角，不动接缝和梯口。相接的片共享至少2米的边。分离的板组分别需要落梯空间。默认每段上升约7米，供人长时间活动的空间优先留足约6至7米。楼板下和挑空一侧都要容得下灯具和仰视，不必把高度都留给屋顶。空间不受限时优先用默认值。需要不同净高时各段层高可以不同，在 tiers 参数内传 rises:[逐段上升米数]，每段4至8米，最上层到顶至少留4.5米。程序自找梯位并装护栏，梯长约为上升高度的两倍，宽3米。给楼梯起步、转身、观察都留空间。
返回每层 {y,from,to,parts,stairs,access}，stairs 列出所有楼梯，access 是梯口转身矩形 {x,z,width,depth}，floors[0] 是二楼，from、to 为楼梯下上端 XYZ。检查返回值，未接通会返回空数组，可在脚本内调整几何重试。程序会按家具实测能否绕行，直接试放，勿再把整条直线预判为禁区。按返回的实测 parts 数组 {name,source,x,z,width,depth} 布置各层，x,z 是中心。楼梯可能切分楼面，按 source 原名查看同区所有片，最大片保留原名，按各片实际 name 摆放。沿原来规划的整层关系看一遍，组装件要确认关键部件是否都在，不能因为被切成几片就只用第一片。api.up(区.name,款式ID,u,v,朝向弧度) 返回实例ID或空串，u,v 从西到东、从北到南各0到1。为保留侧向通道，up 可在本板内小幅侧移或等比微调默认尺寸，用返回的实例查询实际位置，返回空串表示未落地。大件先验尺寸，检查落地结果，为同一活动选备选站位。用楼面宽深判断每一段实际可用的空间，留出穿行和折返余量。楼面随活动所需的纵深收放，比较闲的看台可以收窄，留出挑空。楼层上下共用一处挑空时可共用一个采光中心。站在各层的落脚处考虑眼前能看懂什么活动，怎样自然混进去。
高位模型含标本、吊灯优先 api.suspend(款式ID,x,z,顶下净距米数,朝向弧度)，按真实高度吊挂，大中小组错落穿插，给视线留出前后深度，主体离顶足够远。
站在夹层下、楼梯出口和各层工作面看，明暗有别且暗处能辨物。按视线与受光位置反推开窗方向、形状和高度。检查光会不会被楼板挡住。侧窗能照亮活动时保留原顶。有明确采光或建筑用途才需要以下屋顶接口。
api.roof({shape:"classic"平窗 | "dome"穹顶 | "octagon"八角 | "vault"筒拱,center:[x,z],size:[宽,深],angle:平面旋转度数,rise:起拱米数0至6})，可用 {shape:"polygon",points:[[x,z],...],rise:2} 画凸多边形。开口完全在室内且互不重叠，返回成功与否。通透建筑优先用库存里的可拼曲顶 api.roof({shape:"assembly",assetId:拱顶建筑件ID})，程序按真实尺寸拼完整屋面，自动取消盒盖，勿重复摆架。已有自搭屋面用 {shape:"open"}，没有合适构件才用 {shape:"glass",rise:4} 做整片弧形玻璃顶。立面用连续长窗，门窗不可重叠。`;
const grounds = `
室外普通落地一律 position:[x,z]，默认半米台地上 [x,0,z] 也会贴地。地块与路在入口接合，支路与主路宽度有别。把自然物当成有用途的空间元素，和使用它们的活动一起布置。围墙已自动生成，勿再用外围组件作内场隔墙。先定各处活动的实际前沿与所需纵深，选择能看懂主要活动的入场视角。从人要去哪里推导路线，面向街道的设施和道路用同一组坐标与方向计算。铺地只托起对应活动，路段止于入口。留出横穿口和自然地表。球场连同缓冲必须在同一块平地。成对器材互相正对，旋转用 Math.atan2(对面x-自己x,对面z-自己z)。比赛参与者和器材在场内，配套在场外。`;
const waterside = `需要水域时用 api.water("id",{type:"lake",points:[[x,z],...],level:0.45,depth:2,carveTerrain:true})，适用于海湾、河口以外的片状水域以及延伸到边界的海面，边线贴场地边即可，河用 type:"river" 加 width 和一条不闭合的中心线。默认平地高0.5，海拔淹没模式不会自动挖出水。用真实水陆交界组织岸线，涉水小物可显式指定 [x,水面高度,z]。在可接近的水面组织有遮挡、有缝隙的活动，让变身后的人能混入相似物。玩家在水底走，从岸上往下看，水下哪里真能遮住身形，怎样从岸边进去再出来？沿着能进出的水下空间安排大小参照物和留给玩家的空档。结合不同尺度的水上生命或浮具，在水域内部不同岸段留出能变成同伴的空隙。鱼类 position:[x,z] 在可见底面上方，选 float 时分布在不同水深。浮具停在水面，用 api.place({assetId,position:[x,z],contact:"float",waterId:"已建水域id"})。`;
const reliefGuide = `凹地仅用于适合滑行或起伏的区域，独立避开球场。先于水和放物调用 api.relief({baseY:0.5,forms:[{kind:"bowl",center:[x,z],size:[宽,深],profile:"bank"}]}) 塑造连续碗池。让程序按尺度计算落差，仅在用户指定标高时传 y。让人能从池外看清内壁，保持完整滑行面。`;

export function sceneStudy(arm:'A'|'B'|'C'|'D', map: EditableMap, prompt:string, capture:(v:Sketch)=>void): Study {
  if (arm==='A') return {};
  const size=map.room?.size ?? map.box.size;
  const enhanced=arm==='D';
  const roomGuide=enhanced || /(?:[23二三两]层|[23二三]楼)/.test(prompt) ? indoor.replace('主题单层。','') : indoor;
  const topic=prompt.split('本次库存')[0];
  const water=/水上|泳|海|岸|河|溪|湖|池塘|水域|水边|桥|沙滩|码头|湿地|滨水|水鸟|江畔|水乡|池边|港湾|water|river|lake|beach/i.test(topic);
  const sculpt=/滑板|碗池|越野|坡地|山地|地形|滑雪|高差|洼地|起伏|skate|bowl/i.test(topic);
  let landGuide=outdoor;
  if(enhanced) {
    const site=grounds+(sculpt?reliefGuide:'')+(water?waterside:'');
    landGuide=outdoor.replace(/api.water.*?中心线。/,'').replace('api.spawn([x,z],yaw度数) 设置出生点。','')+site;
  }
  return {
    studioTools:enhanced,
    plan:questions+(arm==='C'?sketch:enhanced?guided+(map.sceneMode==='indoor'?
      '写出入场那一眼最想让玩家看清的东西。按平面和剖面一起想象：每层哪里值得停留，能与哪里互相看见？外轮廓和净高如何配合这些视线和活动？光源的方向、形状和影子怎样引导这一眼？':
      '从入口到最远的一项活动，怎样让人在途中停留，产生下一处想去的地方？从场地中心回望，哪里有遮挡、哪里能看得远？') :''),
    layout(brief,catalog) {
      const info=[prompt,'场地宽高深 '+size.join(' × ')+' 米', '策划交接',brief];
      if (arm==='C') {
        const drawing=drawSketch(brief,size);
        capture(drawing);
        info.push('本地计算的白盒，按实物调整。体块与折线仍需你用场景程序落实。',JSON.stringify(drawing));
      }
      const program=enhanced?build.replace('让同一条空间规律管住多种活动。',''):build;
      return [[program+(enhanced?arrange:''),map.sceneMode==='indoor'?roomGuide+(enhanced?interiors:'')+'\n'+roomLookBrief(map.seed):landGuide,
        '库存行依次为款式ID、名称、宽、高、深、分类与标签。',catalog].join('\n'),info.join('\n')];
    }
  };
}
