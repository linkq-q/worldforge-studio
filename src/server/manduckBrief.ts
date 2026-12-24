import knowledge from '../../docs/manduck-knowledge/knowledge.json';
import type { MapRoom } from '../shared/map';
import type { ManduckPlan } from '../shared/manduckPlan';
import type { Vec3 } from '../shared/protocol';
import { compositionBrief } from './manduckComposition';

// Never send source documents, tool proposals, or audit-only criteria into a planning call.
export function designCards(mode: 'indoor'|'outdoor', stage: 'plan'|'layout', vertical: boolean) {
  const ids = mode === 'indoor'
    ? (stage === 'plan' ? ['I03',vertical?'I05':'I04',vertical?'I07':'I11',vertical?'I08':'I13']
      : ['I09','I10','I13',vertical?'I02':'I11'])
    : (stage === 'plan' ? ['O02','O05','O08','O10'] : ['O04','O11','O12',vertical?'O09':'O13']);
  return knowledge.cards.filter(c => ids.includes(c.id)).map(c => c.id+' '+c.advice).join('\n');
}

export const upperIntent = /二[楼层]|两[层楼]|[2２][楼层]|楼上|上层|高台|夹层|挑台|挑廊|看台|露台|阳台|阁楼|廊桥|mezzanine|balcony|upper floor|two[- ]stor|2nd floor/i;

export function planCards(indoor:boolean, prompt:string) {
  return designCards(indoor ? 'indoor' : 'outdoor','plan',upperIntent.test(prompt));
}

// A prompt for the concept pass, not a prescribed plan. One spatial
// relationship at a time keeps the model's attention on the actual activity.
export function indoorStudy(room:MapRoom,seed:number,prompt:string) {
  if (room.openings.length || room.cuts?.length || room.size[0]*room.size[2]<900 ||
      /(?:[TLU回凹工口一矩]|十字)[字 ]?[形型]|中庭|对称|长廊|单层|一层|布局|轮廓|入口|入场|进门|直视|朝向|[东南西北正]门|出生|开场|entrance|spawn|floor plan|symmetr|[ltu]-shap|single[- ]stor/i.test(prompt)) return '';
  const ideas=[
    '从长墙一侧偏心入场。入口看见两处活动的正侧面，沿各自的深度展开，在共用区重遇。',
    '两块尺度不同的主场沿对角线错开。在其中一侧折入，有遮挡的内侧转角能串起两块场地。',
    '前后相连的两厅。近端宽、后场深，以偏门连接。来客在第一厅侧向绕回，另一端有独立活动。',
    '顺着长边展开，靠一侧留连续的工作面，对面伸进几段深浅不一的侧厅，能沿侧厅进出和横穿。'
  ];
  const key=(seed ^ (seed >>> 7) ^ (seed >>> 17)) >>> 0;
  const side=['东北','西南','东南','西北'][(key>>>2)%4];
  return '构图灵感，服从题面与用途。先从'+side+'侧设想入场，首眼借近处设施框出另一处活动。'+ideas[key%ideas.length]+
    '用一套设施的实际进深、排数和过道估算厅深，浅服务带让出空间给深主厅，邻厅的转角可错开。';
}

export function siteStudy(seed:number,prompt:string) {
  if (/布局|入口|[东西南北正]门|[东西南北][向侧]|东西向|西东向|南北|北南|中轴|对称|进门|出生|朝向|平面图|symmetr|entrance|spawn|layout|floor plan/i.test(prompt)) return '';
  const ideas=[
    '从一侧折入两处活动的共边，面向交接处组织前场，沿侧面深入后场。',
    '跨场地看斜对角的两处活动，中途在共享设施旁转折。近处留一条侧路。',
    '从东西向短街设想，两侧的服务带按用途一深一浅，街角展开一处主场。',
    '先找两组相邻活动围出的局部回路。回路一侧借较宽设施遮挡，另一侧对着远处的活动。'
  ];
  return '构图灵感，服从题面与用途，冲突时舍弃。'+ideas[(seed ^ (seed>>>7) ^ (seed>>>17)) & 3]+
    '按设施组合与操作空间定分区长宽，交接的边可局部共用，地块跟着活动转折。';
}

export const planShape = [
  '用 lead 填最能体现题意的活动区 ID，和它自然交接的第一个 open 邻区共用一个具体作业面。可以有多个中心，平级时省略 lead。先估算主件的长、宽、高和绕行净空，再划分区域。大型载体按可用甲板与支撑层组织，展品按轮廓和观看距离组织。',
  '在顶层附 "tones":{"main":"jade","a":"honey"}，main 为全图主色，可用分区ID指定少量点缀。按题面选 jade松石 marine海蓝 ink黛青 coral砖红 honey蜜黄 moss苔绿 plum浆果 cream奶油，全图共用不超过两种点缀。要求保持原色时省略。',
  '格式 {"idea":"本图独特抉择、地标与层间连接","zones":[["a","区名",[中心X,中心Z,宽,深],地面标高,[小件数,中件数,大件数],模型覆盖百分数]],"routes":[["rush","fast","a","b",[]],["back","hide","a","b",["c"]]],"watch":[X,脚底标高,Z],"clear":[]}。每个区六列，单位米，北为负Z。',
  '可选 links:[["a","b","door"]]，仅列1–3处影响玩法的共边，按需省略。open相接、screen错位遮挡、door隔断留口，后两者用于室内。每对只写一次，只连同层、确有共同边的两区。区名用“活动+独有设施”短语，跨区共享环境语言，保留不同的局部动作线索。各区贴边过渡，除水面、地形或指定空场，不留一圈隔离带。不要逐件写意图。',
  '先选最值得记住的一两处大轮廓，其他区用较低、短些的成组设施衬托。选一两处确有交接的相邻活动共用一道服务面或前场，写入 links。idea 点明可同时看到的动作、主从轮廓和双方共用的设施。idea以120字为宜。除用户要求外，不做满场孤立道具，设施可成对成排。跨层视线只描述意图，不猜测任何测量数据。只规划粗略空间范围和关系，不写单件坐标或旋转。3–6区，短英文小写ID。路线末列只写途经区 ID，略去起点和终点。快线与绕行同分叉和汇合，走不同区域。可加 ["cut","cut","a","c",[]]，a 为 watch 所在区 ID，watch 是该区可站立点坐标。明确为何绕行、哪里断视、双方如何上下穿行。clear只列必须整块留空的区ID，目标全零，允许穿行。'
].join('\n');

export function briefForLayout(plan: ManduckPlan, size: Vec3) {
  const notes: string[] = [];
  const study=compositionBrief(plan,size);
  if(plan.lead) notes.push('主区 '+plan.lead+' 的第一组先占位，先放决定轮廓的实体，再用较低的一组延续到相邻活动。跨区的交接放在同一开口两侧，留可穿过的中段。巨型静态主体单独 api.place 给足实寸，长列可拆为共轴首节和重复标准段，悬挂品用绝对高度。可走楼面要有实际支撑和可达入口。');
  if(plan.ground) notes.push('全场地表套装 '+plan.ground+'。地块只为一组设施服务，沿街留出开敞的共用前场。道路和设施地块分别绘制，工具自动分配材质。');
  if(study) notes.push(study);
  // A cheap, shared frame of reference before the one-shot script. This is
  // a sample of the brief's extents, not a claim about built or walkable space.
  if (plan.zones.length > 1 && plan.zones.length <= 26) {
    const key = (i:number) => String.fromCharCode(65+i);
    const rows = Math.max(5,Math.min(11,Math.round(11*size[2]/size[0])));
    const grid = Array.from({length:rows},(_,j)=>Array.from({length:11},(_,i)=>{
      const x=((i+.5)/11-.5)*size[0], z=((j+.5)/rows-.5)*size[2];
      const hits=plan.zones.flatMap((a,k)=>Math.abs(x-a.x)<=a.width/2 && Math.abs(z-a.z)<=a.depth/2 ? [key(k)] : []);
      return hits.length>1 ? '+' : hits[0] ?? '.';
    }).join('')).join('/');
    notes.push('分区俯视粗采样，左上为−X−Z，/换行，+重叠，.未划区 '+grid+' '+
      plan.zones.map((z,i)=>key(i)+'='+z.id+(plan.clear?.includes(z.id)?'(留白)':'')).join(' ')+
      '。跨区一起看，入口相接，活动可向内展开；以实际尺寸和净空为准');
  }
  // Before terrain exists this is an extent warning, never a request to fill water or protected space.
  const uncovered = new Array<number>(4).fill(0);
  for (let i=0;i<20;i++) for (let j=0;j<20;j++) {
    const x=((i+.5)/20-.5)*size[0], z=((j+.5)/20-.5)*size[2];
    if (!plan.zones.some(a=>Math.abs(x-a.x)<=a.width/2 && Math.abs(z-a.z)<=a.depth/2))
      uncovered[(i>=10?1:0)+(j>=10?2:0)]++;
  }
  if (uncovered.some(n=>n>=12)) notes.push('西北、东北、西南、东南四象限未规划面积比例% '+uncovered.join('/')+
    '。在地形阶段为未分区边缘交代自然过渡或主题边界，别把设施全赶到外沿。水和故意留白不填。');
  const budgets = plan.zones.filter(z=>!plan.clear?.includes(z.id) && z.target[1]>0)
    .map(z=>z.id+':'+Math.max(0,Math.floor(z.width*z.depth*z.cover-z.target[2]*25)));
  if (budgets.length) notes.push('各区扣除大件后，家具投影预算（㎡） '+budgets.join(' ')+
    '。把预算除以整套占地估算组数，逐区对照中件下限。大区分给不同使用面或多排，各面都放得下整套。主件占地不足时在另一侧组织第二组活动。跨区复用同款主件的各组都声明 series:true 和同一 signature。留出通道');
  for (const z of plan.zones) {
    if (Math.abs(z.x)+z.width/2>size[0]/2 || Math.abs(z.z)+z.depth/2>size[2]/2)
      notes.push(z.id+' 部分越界，设施限于界内');
    if (z.target[1]*4+z.target[2]*25>z.width*z.depth) notes.push(z.id+' 主体最小面积已超区，按能放下的组数留缺口');
    if (plan.clear?.includes(z.id) && z.target.some(Boolean)) notes.push(z.id+' 留白与件数冲突，优先留白');
  }
  for (const r of plan.routes) {
    if (r.kind !== 'hide') continue;
    const near = plan.zones.find(z=>r.via?.includes(z.id) && Math.abs(plan.watch[0]-z.x)<=z.width/2
      && Math.abs(plan.watch[2]-z.z)<=z.depth/2);
    if(near) notes.push(r.id+' 途经观察位所在区 '+near.id+'，需要可靠遮挡，避免把登高默认当作隐蔽');
  }
  if (!plan.routes.some(f=>f.kind==='fast'&&plan.routes.some(h=>h.kind==='hide'&&f.from===h.from&&f.to===h.to)))
    notes.push('缺少同分叉与汇合的快慢线，保留原路线，不虚构比较');
  return notes.length?'布局前检查：'+notes.join('。'):'';
}

// The first message concerns spaces. Defer the API vocabulary and model handles
// to the layout pass. A count requested in the theme remains an explicit budget.
const activeFloor = '把可穿行的空间、指定留白和发生互动的场地分开。题面暗示正在进行的活动时，场内安排体现动作关系的参与者和器具，主体、同伴与目标互相呼应，计入分区预算。只留活动本身需要的空档，通路从组间穿过。安静、空场或无人环境按题意保留。';

export function activityPlan(indoor: boolean) {
  const common = [
    activeFloor,
    'idea 概括场所为什么这样组织。根据活动关系选择构图。并行活动可有多个活动中心，各有能认区的轮廓；有先后顺序就沿交接面展开；共同观看才围绕同一目标。入口可以先露出一部分，转角再见全貌。选一处近路暴露与绕行掩护的抉择。',
    '区名写“活动·主要设施 + 内含物”。用宽面大件界定空间，桌椅配套，商铺共壳。看哪里自然能混入玩家，如同伴之间、矮墙转角、棚下、树丛边或器具旁。留出相似轮廓旁的空档，别全靠柜格、桌面。按用途选3–5款能混搭的独立道具。尊重明确数量和限制。',
    '确有观众才预留座区。短台或互相观看可用扇形围合，宽讲台适合直排，分散交流用面向各自同伴的小组。大型观众区多排多列，参考净宽26–32米、深15–18米，短排模块16–24组，中间留过道。扇形给焦点前方留足完整纵深，穿行线放在排间或后沿。独立设施间留能错身的通道，沿场地各段展开，空档与成组设施交替。',
    '先按净面积估算设施。按实际宽×深分小<4㎡、中4至不足25㎡、大≥25㎡，小件含配套，中件允许上下浮动20%。地基与坡梯不计。footprintBudget 给出全图面积和中件典型占地。若有明确数量，把整组分配到可摆区域，核对分区净地、单元数量与覆盖是否相容。若没有明确总数，密度是参考。每组中件边留一个玩家变身后能站下、能转身的空位，过渡处留出反应距离。',
    'furnishing 给出候选[名称,宽,高,深]，mediumCandidates 是实测中件，uprightCandidates 是窄立面，availableModels 为其他候选。artistSizes 只补充美术指定的[名称,建议档,推荐宽,高,深]。库存缺什么，先用新建名额补本图特色建筑、生产装置和环境组，不跨题材凑数。'
  ];
  return [...common, ...(indoor ? [
    '墙饰呼应相邻活动。宽厅给最重要的作业或展示留一组长短搭配的宽面设施，主次区避免复制同一款阵列。只有题面强调巨大主体才为它留足空间，用 api.place 的 dimensions 等比放大，脚边可近身。普通家具保持原尺度，配套分别放置。宽厅的相邻活动尽量共用一次完整展陈或制作流程，主件与伴随设施在体量、朝向上拉开层次。优先给主活动足够纵深，窄于一套设施的小区融入邻区。',
    '先定各活动的宽深，再用合题的方式连接它们。入场与重逢处由用途决定，快慢线可构成局部回路，其他区有自己的出入口，避免默认从最左走到最右。组内对齐，组间可转向。用 links 描述共边的隔断或开口，不能塞住门窗。',
    '参考工坊，全厅底层陈设投影约占12–18%，按区分配。有成套作业或陈列的繁忙区可达20–25%，过渡区更疏，主要设施的尺度、数量要能支撑分区。先给最大两片净空分配不同用途。可用宽面活动岛分流，也可让几片活动相互呼应，通路与停留空间交替。主通道过活动组侧面，避免所有通路都把各区中心切碎。按题材用地毯标出一两块接待、展陈或休息区，湿区和炉边留素地。灯光有明确来源。',
    '默认单层。只有需要独立活动的侧厅才设局部夹层，给出楼上实际工位与用途，不能只放一块空观景板或复制一楼。尽量靠墙并与下方同区，检查上下净高。上层须有工位纵深、落脚点和俯瞰对象，工具能让L形或U形工作翼露出中庭。从下层通向二楼要有一架宽楼梯，楼板一侧朝向开敞空间，预留约4米宽、层高1.7倍的进深及两端转身位，避开主角和主通道。'
  ] : [
    '普通室外在 JSON 顶层写一个字符串，如 "ground":"garden"。按场地选 farm 浅草夯土，garden 林下草与细沙，market 草甸陶土街，square 冷绿草与赭石，quay 河岸草与褐石。按设施入口和共用服务面连通，交汇先合流，追逐路线可穿庭院、借用已有路，不必逐条铺地。运动面、水、雪和指定材料独立。',
    '先想象一张俯视草图，按活动选择路网形态。路网跟着活动走。先定入口与最大的一片活动面，让一条主街经过它的边缘；支路从交接处进入另一个目的地，允许错位相交。只有多排交易才用平行街，停留与树荫可直接接向公共前场。自然场地沿采集、歇脚与交付串成步道，先在场地内部留视线可达的林荫停留点。有树荫需求时，把一块林下活动区从内部交接处伸向外缘，名称体现内部树荫和活动。用进深不同的口袋区替代贯穿全边的狭长带。先想玩家平视从哪里看到地标，飞起后靠什么轮廓认区。分区框只限定活动范围。长条地形按用途局部收放，别用等宽带对半切图。沿街有门面和背场，沿岸或坡肩疏密成团。相邻分区共享交接设施，不刷分区底色，不把边界围成一圈摊位。墙内保留可绕行边距。中间分岔附近留能近身断视的中件，运动场和水面留给活动。',
    '室外先扣掉水面、雪坡、碗池、通道和陡坡。普通繁忙区设施占可用干地约23–32%，田垄可更紧凑，安静区更疏。60×60常规建成场景参考实装农庄的七件大件。在不同区搭配宽面主体，题材有棚或内院时优先让人能进去，宽棚或建筑可8–12米宽、5–8米深，留出入口和棚内可用空间，细高物不抵占地。无大件的繁忙区可参考中件约占总件数的 38–45%，按实占面积调整。小件依附用途，保留整组之间的空隙。',
    '按活动定地形。推车、装卸、排队、连续服务的相邻区和共享通路尽量同层，平地用棚、建筑和实背陈列产生层次。适合起伏时设计有活动的高低场地、落脚与回接。缆车沿同坡连接两站。'
  ])].join('\n');
}

export function activityTools(theme: string, indoor: boolean) {
  const sports=/羽毛球|排球|篮球|足球|badminton|volleyball|basketball|football|soccer/i.test(theme)
    ? '场线根据球网或正对的两座球架、两座球门自动绘制。球网做成独立横向模型，长边沿局部 X，放在场地正中。羽毛球场约6.1×13.4米，排球场约9×18米。保留两边活动纵深与场边缓冲，器材和观众在边线外。'
    : '';
  const disguise=activeFloor+sports+'先放场内互动组再布置外围。通过姿势、间距和朝向表现关系，缺少关键角色时可新建动作不同的静态造型。相邻区换藏法和轮廓，如混入同类、接在设备局部、靠墙挂、贴地或藏进开放格。关门的柜内只做自带陈列。成套主体可重复，小物跟活动走。多选池允许工具补同用途库存，指定款用单选池，留出能混入的空位。';
  const common='先用一两种主色和大轮廓认区，先放主活动的宽面设施，再让相邻活动共用它的另一面或前场。次区降低轮廓，留一段与主区相望的开口，换活动时换组形。通道两边的组共用一个朝向依据。弧排只给面向同一表演或讲解焦点的观众，朝向长活动带的座位沿侧边成短排，休息位跟桌、棚或视野配套。把大留白集中给确有用途的活动面，沿边接整组设施，其他区疏密交替。主通廊净宽至少2米，高柜夹道留2.4米，转角用矮件看清去向。按整套实寸和区域纵深定排数，count 是主体数上限。重复主体就选一款，内容可变，不为数量再发第二批填空或循环铺货。';
  if (indoor) return common+disguise+' 室内优先在腹地安排有轮廓的工作岛、展台或互动组，过道从侧边穿行。工位按套对齐，桌列间和两侧都能通行。背面封闭的展架靠墙摆，双面展示要留后廊。给围坐、共读等停留区留一块完整空心，工具按座位落点铺毯。若有二楼，先用 api.gallery 或 deck 安排楼板再布置家具。工具会自动装配宽梯，不用另画斜坡。';
  return [
    common+disguise+'室外用草地做连续底色。设施脚下铺局部活动面，留成片可用的绿地伸入场内。道路接向铺地的入口，同侧摊位共用街面和退距。通行和活动分用一到两种铺装，先沿客流画通路，再把服务面朝街打开。选两三段真正承接服务面的支街，和主路组成有主次的连通骨架。支路尽量以另一条路或建筑入口收尾。快慢线经过同一段街就共用同一条轴线。活动可借道相邻前场，追逐的近路和穿行院落的末段用 surface:"none"。紧邻地块直接共边，不用短线搭桥。分区靠错落的大中型设施识别，每个主要活动有一组成套大轮廓，树篱和零散小件只作陪衬。沿途检查各区可用座面、桌面和棚下，给相关物件声明 nest，留部分空位。',
    'api.compose 沿面成组。先画街面，同区的第二排优先面向另一段街。临街设施引用各自路段的 ID：{zone,pattern:"street",along:街面ID,sets:[{host,companions:[凳ID],backs:[柜ID]}],count:4}。along 是真实服务街的 path、细长 polygon 或顺街的导线，不要用横穿或只在此结束的追逐路线。不能和 face 并用。留出入口，整套摆不下就减组。',
    '需要连续阵列的同类单元用 {zone,pattern:"field",items:[可重复单元ID,变体ID],count:数量}，只用标了 repeatable 的单元，每排同款、排间换款留通道。田畦等用完整单元。成套家具用 island 或 aisle，棚下长椅用 island 配 series 和 signature，正面朝候用空间。货物随载体用 sets:[{host,goods:[物品ID]}]，避免给空架与内容物分别占地。车辆、工具车、售卖点不混入阵列。',
    '天然植被用 api.compose([{zone:"内侧停留区ID",share:["另一活动区ID","外区ID"],pattern:"grove",items:[单树ID,另一树ID],count:12}])，count 是总数，程序按面积和腹地分摊；先保留一片深入活动之间的草地，摆完主体再散植。单区省 share。沿线林带单独用 along:"路径、河道或活动道ID"。行道树或整齐种植才用 field。树用独立树干，树冠宽约2–3米，净干约1米，不带共用底板，树丛和成排作物可标 repeatable。',
    /滑雪|雪道|雪场|ski\b|snowboard/i.test(theme) ? '主坡先分宽缓与技术道。各条活动道声明不同的 id 和 ski。沿道用 grove 分片布置覆雪松，旗门只用 api.gates，索道和补给站单独布置，不在滑行面刷硬边条带。' : '',
    '室外无大件的繁忙区可参考中件比例38–45%。先看每区实际占地。设施与留白交替，少画地面贴片，沿用途改变材质。路线可以 surface:"none"，仅给真实道路铺面。朝向单位 rotationY 用弧度，api.spawn 的 yaw 用度数，0朝-Z，90朝-X。'
  ].filter(Boolean).join('\n');
}

export const moduleGuide = [
  '保留主题、地标、楼层、路线端点和必经区、clear留白。一个 plan(api) 分两段。先按人如何使用场地组织设施：服务排用 stall 的 face 指向相邻客区，工具沿共边定朝向；停留区让成套家具向内成组，给组间留通路。大区按一组的宽×深和覆盖预算安排多组，用实背设施分隔相邻活动，入口能看见下一处。最后声明小物附着位置。',
  '先定地形和室内外主要活动组，预留必经点、门口和观察位。每条动线在 compose 前画一次。api.connect({id}) 默认连各区中心，适合空通路；若会切穿活动组，用 api.route({id,points:[[x,z],...],width:2,surface:"none"}) 沿组侧偏折，经过必经区，快慢线共享实际起终点，cut从watch起。过道共用同一带，不让三条斜线割碎场地。室外可给实际道路选 surface。',
  '一次编排多个活动区（有夹层时先按区标高铺板） api.compose([{zone:"区ID",pattern,items:[主体资产ID,...],companions:[座椅或矮箱ID,...],count:主体数},...])。给 zone 和 items 或 sets。返回已放主体与配套物ID数组，可能为空。一批内交齐每个活动的备选。只在区内挑位置和朝向，可省次件，缺口不硬填。不要用一堆手写坐标覆盖已成组的地方。',
  '同款成组用 series:true，signature 选主体资产ID。成套用 sets:[{host:桌ID,companions:[椅ID],backs:[薄隔断ID]}]。每工位按主体和背板中较宽者留位，宽柜跨多组时单独沿墙摆。backs 只遮背面，需要包围的隔间优先用带侧板的成套单元。不同设施省略 series，各给配套。非功能性重复的车辆、个性道具和地标不成排。多区共用同款时，各组都写 series:true 和相同的 signature。其余 signature 专属本区。',
  '观众组用 {zone:"区ID",pattern:"aisle",series:true,signature:排座ID,items:[排座ID],face:舞台区ID或已放地标返回值,count:模块数}。按可用宽深与实际排座尺寸定模块数，每条连座算一组。混排用 items 列同用途款式，共用 face 与过道。短台围观、互见时加 arc:true 排扇形，宽台直排，散坐交流用围桌组。目标在座区外。多排多列，前方+Z，过半空座留给变身。两边各有目标就分组指定 face。',
  '按活动选择 pattern。并排工位 aisle，围桌交流或独立组 island，靠墙收纳 wall，不规则群落 yard。临街先选 street，室内或内院交付货物、接待顾客的交接面用 stall 配 face:客区ID，backs 在工作面后。中型主体占地4至不足25㎡，大件按区预算 ≥25㎡，薄高柜作 backs，companions 只收占地不足4㎡的地面配套，超过的长凳或副柜单作主体。组侧可用能挡视线的实心柜背、短屏风或器械形成转角空位。新模型 tags 标 role-anchor 地标单放、role-screen 遮挡、role-host 载体、role-seat 座位、role-detail 装饰或 role-prop 其他。稀有物加 rare。普通家具勿标 kit-*。',
  'api.assetSpace(库存ID) 可读模型本地范围与承载面。缺几何时按约定尺寸留位。按活动顺序组织设施，交接面相向，门前、上下客和操作侧连向通路。stocked 自带陈列，同款柜由工具变化疏密。新建展示类资产，把能认出用途的成组货品、工具或作品直接写进建模 prompt，错落占据几处连续陈列面。留一处玩家能混入的空位。nest 只作变化，不能承担主体陈列。作业面与通道保留净空。',
  '家具定稿后声明小物 api.nest([{host:[桌ID,柜台ID],at:"top",items:[托盘ID,工具包ID,杯ID]},{host:连座ID,at:"seat",items:[随身物甲ID,随身物乙ID,随身物丙ID]}])。host 是款式ID或放置返回值，可用 zone 限区。同区全选用 {zone:"作业区ID",at:"under",items:[货筐ID,工具箱ID]}。成片同款主体共享同一候选池，给3–5款用途相容、轮廓不同的配件，兼顾大小。只给一款会稀疏点缀；无需逐件指定位置或重复ID。sets 的 goods:[商品ID,...] 可代替台面 nest。工具会成簇陈列，也会空出一端和部分同款。',
  '不同活动选不同藏法。还能利用物体的局部，如动物背、器械托座、立面、悬梁。api.nest({host:主体ID,at:"mount",part:"节点ID",items:[配件ID]}) 在局部上承托；hang 贴在局部+Z面，suspend 挂在下方并留净高。库存用 api.assetSpace(id).parts 中实际 nodeId；新模型标 carry-mount、carry-hang 或 carry-suspend，省 part 用对应默认部位。配饰也可给单个角色，留部分同类空位。',
  '新载体 tags 加 carry-top 台面、carry-seat 座面、carry-inside 内槽或 carry-under 棚下，给对应 at 留真实水平面。可穿行建筑即使是地标也加 carry-under，给内部活动留出真实净空。用 compose 安排内部工位，under 配陈列，留中间过人。小装饰可 decor:true。车顶不放杂物。',
  '题面有成群站立的角色时，用单个或两三只一组的短模型，标 role-screen 和 standing-crowd，series:true 配 aisle 或 yard。工具会保留队形、略微错开站姿。有合适的头饰时角色另加 carry-head，留出扁平头顶并调用 api.nest({host:角色ID,at:"head",items:[配饰甲ID,配饰乙ID,配饰丙ID]})，工具只给部分角色佩戴。座椅和固定队列不标 standing-crowd。'
].join('\n');
