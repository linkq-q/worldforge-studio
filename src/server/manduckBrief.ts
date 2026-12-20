import knowledge from '../../docs/manduck-knowledge/knowledge.json';
import type { MapRoom } from '../shared/map';
import type { ManduckPlan } from '../shared/manduckPlan';
import type { Vec3 } from '../shared/protocol';

// Never send source documents, tool proposals, or audit-only criteria into a planning call.
export function designCards(mode: 'indoor'|'outdoor', stage: 'plan'|'layout', vertical: boolean) {
  const ids = mode === 'indoor'
    ? (stage === 'plan' ? ['I03',vertical?'I05':'I04',vertical?'I07':'I11',vertical?'I08':'I13']
      : ['I09','I10','I13',vertical?'I02':'I11'])
    : (stage === 'plan' ? ['O02','O05','O08','O10'] : ['O04','O11','O12',vertical?'O09':'O13']);
  return knowledge.cards.filter(c => ids.includes(c.id)).map(c => c.id+' '+c.advice).join('\n');
}

// A prompt for the concept pass, not a prescribed plan. One spatial
// relationship at a time keeps the model's attention on the actual activity.
export function indoorStudy(room:MapRoom,seed:number,prompt:string) {
  if (room.openings.length || room.cuts?.length || room.size[0]*room.size[2]<900 ||
      /(?:[TLU回凹工口一矩]|十字)[字 ]?[形型]|中庭|对称|长廊|单层|一层|二层|二楼|布局|轮廓|入口在|入[口场]朝|floor plan|symmetr|[ltu]-shap|single[- ]stor/i.test(prompt)) return '';
  const ideas=[
    '一道折转。入口从较长的一侧进入，先看到遮挡，转过交接工位才露出主场；上层若有用途可在转角做 L 形翼。',
    '一个围观焦点。让两片不同的活动从侧面包住通高的主场，留一侧直通；需要俯瞰时用 U 形侧廊面向核心。',
    '前后两座相连的小厅。一个面向来客，一个服务后台，用偏置的宽门洞和柜组形成两道视线；先考虑单层。',
    '两端一高一低。侧面进入，短边端部为纵深较大的工作间，俯瞰邻区，另一端通高。两端用横向交接设施接起来。'
  ];
  return '本次构图灵感，服从用户意图和场景用途，冲突时舍弃。'+ideas[Math.abs(Math.trunc(seed))%ideas.length];
}

export const planShape = [
  '格式 {"idea":"本图独特抉择、地标与层间连接","zones":[["a","区名",[中心X,中心Z,宽,深],地面标高,[小件数,中件数,大件数],模型覆盖百分数]],"routes":[["rush","fast","a","b",[]],["back","hide","a","b",["c"]]],"watch":[X,脚底标高,Z],"clear":[]}。每个区六列，单位米，北为负Z。',
  '可选 links:[["a","b","door"]]，仅列1–3处影响玩法的共边，按需省略。open相接、screen错位遮挡、door隔断留口，后两者用于室内。每对只写一次，只连同层、确有共同边的两区。区名用“活动+独有设施”短语，跨区共享环境语言，保留不同的局部动作线索。各区贴边过渡，除水面、地形或指定空场，不留一圈隔离带。不要逐件写意图。',
  '用简短文字确定一个一眼能认出的剪影、次要建筑群与近景遮挡；让两侧活动有不同尺度和方向。idea以120字为宜。除用户要求外，不做镜像复制、围墙式陈列、满场孤立道具。跨层视线只描述意图，不猜测任何测量数据。只规划粗略空间范围和关系，不写单件坐标或旋转。3–6区，短英文小写ID。路线末列是有序必经区ID数组。快线与绕行同分叉和汇合，走不同区域；可加从watch出发的cut拦截线。watch在可到达的实体表面。明确为何绕行、哪里断视、双方如何上下穿行。clear只列必须整块留空的区ID，目标全零，允许穿行。'
].join('\n');

export function briefForLayout(plan: ManduckPlan, size: Vec3) {
  const notes: string[] = [];
  // Before terrain exists this is an extent warning, never a request to fill water or protected space.
  const uncovered = new Array<number>(4).fill(0);
  for (let i=0;i<20;i++) for (let j=0;j<20;j++) {
    const x=((i+.5)/20-.5)*size[0], z=((j+.5)/20-.5)*size[2];
    if (!plan.zones.some(a=>Math.abs(x-a.x)<=a.width/2 && Math.abs(z-a.z)<=a.depth/2))
      uncovered[(i>=10?1:0)+(j>=10?2:0)]++;
  }
  if (uncovered.some(n=>n>=12)) notes.push('西北、东北、西南、东南四象限未规划面积比例% '+uncovered.join('/')+
    '。在地形阶段为未分区边缘交代自然过渡或主题边界，别把设施全赶到外沿。水和故意留白不填。');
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
export function activityPlan(indoor: boolean) {
  const common = [
    'idea 用一句话串起用途和节奏，例如卸货→清洗→展卖。入口看见一个有辨识度的主轮廓，经过开阔处、半遮蔽处再到焦点。选一处近路暴露与绕行掩护之间的抉择，写清从高处能看见什么。',
    '短题面先找一个从出生点就能读懂的反差，再顺着谁在使用、如何收拾、留下什么，想出3–5种能独立变身的中小道具。写进所属区已有描述。主体重复或指定数量时仍留配套名额，除非明确禁止其他物品。独立道具贴近活动，保留玩家能混入的空位。',
    '先按净面积估算设施。按实际宽×深分小<4㎡、中4至不足25㎡、大≥25㎡，小件含配套，中件允许上下浮动20%。地基与坡梯不计。footprintBudget 给出全图面积和中件典型占地。若没有明确总数，密度是参考。每组中件边留一个玩家变身后能站下、能转身的空位，过渡处留出反应距离。',
    'furnishing 给出候选[名称,宽,高,深]，mediumCandidates 是实测中件，uprightCandidates 是窄立面，availableModels 为其他候选。artistSizes 只补充美术指定的[名称,建议档,推荐宽,高,深]。库存缺什么，先用新建名额补本图特色建筑、生产装置和环境组，不跨题材凑数。'
  ];
  return [...common, ...(indoor ? [
    '入口到地标沿途选一两处有用的墙面陈设，形成竖向节奏。巨型主体考虑可站的宽沿或可利用的脚边，勿把全套道具合在一件模型里。',
    '在给定外壳内做一处通高主场和相通的侧厅。用 links 指定必要的开口、屏风或门，保留门窗；单层可用成组的中岛和柜面界定区域。组内共用一条轴，组间可以转向。面向来客的一侧看得见入口，服务侧有操作空间。',
    '参考工坊，底层陈设投影约占12–18%，繁忙处与安静处有差别。不要沿每面墙排满或压住厅心天光。按题材用地毯标出一两块接待、展陈或休息区，湿区和炉边留素地。灯光有明确来源。',
    '仅在确实有二层活动时设置夹层，覆盖约20–40%，按剖面判断上下层共用的范围。上层须有工位纵深、落脚点和俯瞰对象，工具能让L形或U形工作翼露出中庭。保留层间通道。'
  ] : [
    '先想玩家平视从哪里看到地标，飞起后靠什么轮廓认区。分区框只限定活动范围。长条地形按用途局部收放，别用等宽带对半切图。沿街有门面和背场，沿岸或坡肩疏密成团。相邻分区共享交接设施，不刷分区底色，不把边界围成一圈摊位。墙内保留可绕行边距。中间分岔附近留能近身断视的中件，运动场和水面留给活动。',
    '室外先扣掉水面、雪坡、碗池、通道和陡坡。普通繁忙区设施占可用干地约18–25%，田垄可更紧凑，安静区更疏。大件少时参考中件约占总件数的 38–45%，按每区实际占地核算。中件承担主体轮廓，小件依附用途，保留整组之间的空隙。',
    '随题材规划剖面，适合起伏时设计有活动的高低场地、落脚与回接，平坦场地用建筑层次或遮挡。缆车沿同坡连接两站。'
  ])].join('\n');
}

export function activityTools(theme: string, indoor: boolean) {
  const common='每区先选一组能看出用途的整体。中件与关联小件交错，在遮挡旁留变身空位，进出区有一段可反应的净空。按整套的真实尺寸算，组数 count 是上限。将同一活动的备选一次交给工具，物件不足可留白，不为数量再发第二批填空或循环铺货。';
  if (indoor) return common+' 主厅用 island 组织一组围合关系，工位用 aisle 或 stall 对齐，次厅短排可转向。接待与展陈可由系统依据实际落点加地毯。按题材挑有建筑意义的楼梯，留出天光落地面。';
  return [
    common,
    'api.compose 沿面成组。先画街面，再让沿街设施引用同一个 ID：{zone,pattern:"street",along:街面ID,sets:[{host,companions:[凳ID],backs:[柜ID]}],count:4}。along 是实际铺装 path、细长 polygon 或顺街的导线，不要用横穿或只在此结束的追逐路线。不能和 face 并用。留出入口，整套摆不下就减组。',
    '需要连续阵列的同类单元用 {zone,pattern:"field",items:[可重复单元ID,变体ID],count:数量}，只用标了 repeatable 的单元，每排同款、排间换款留通道。田畦、候车长椅、连续展架等优先用完整模块。货物随载体用 sets:[{host,goods:[物品ID]}]，避免给空架与内容物分别占地。车辆、工具车、售卖点不混入阵列。',
    '林缘用 {zone,pattern:"grove",along:"路径、河道或活动道ID",items:[单树ID,另一树ID,矮岩ID],count:6}，无需逐株给坐标。沿线只指一条，避免重名。树用独立树干，树冠宽约2–3米，净干约1米，不带共用底板。树丛和成排作物可标 repeatable。',
    /滑雪|雪道|雪场|ski\b|snowboard/i.test(theme) ? '主坡先分宽缓与技术道。各条活动道声明不同的 id 和 ski。沿道用 grove 分片布置覆雪松，旗门只用 api.gates，索道和补给站单独布置，不在滑行面刷硬边条带。' : '',
    '室外无大件的繁忙区可参考中件比例38–45%。先看每区实际占地。设施与留白交替，少画地面贴片，沿用途改变材质。路线可以 surface:"none"，仅给真实道路铺面。朝向单位 rotationY 用弧度，api.spawn 的 yaw 用度数，0朝-Z，90朝-X。'
  ].filter(Boolean).join('\n');
}

export const moduleGuide = [
  '数据是设计意图。保留主题、地标、楼层关系、路线端点和必经区、clear留白。让画面有前中后景、不同方向与不等距的层次。先组织大轮廓和地标，再成组排布，最后只给少数焦点加小件。不要手排一堆散件。',
  '先做地形、必要地标和可落脚的高低活动面，区域中心与路线端点预留给玩家，不能摆地标。放组团之前每条路线调用 api.connect({id})。按策划区中心自动串联起点、必经区、终点，返回ID，默认宽1.6米。可加 width 或室外 surface。需精确对齐桥面、转角、观察点时改用 api.route({id,points:[[x,z],...],width:1.6,surface:"none"})，通过所有必经区，快慢线共享实际起终点，cut从watch起。不要重复画线。门口、落点和视点前后留净空。',
  '一次编排多个活动区（有夹层时先按区标高铺板） api.compose([{zone:"区ID",pattern:"island",items:[主体资产ID,...],companions:[座椅或矮箱ID,...],count:主体数},...])，单组等价 api.furnish({...})。给 zone 和 items 或 sets。返回已放主体与配套物ID数组，可能为空。一批内交齐每个活动的备选。只在区内挑位置和朝向，可省次件，缺口不硬填。不要用一堆手写坐标覆盖已成组的地方。',
  '不同设施各自带配套就用 sets:[{host:工作桌ID,companions:[矮凳ID],backs:[工具柜ID],goods:[工具盒ID]},{host:货架ID,companions:[周转箱ID]}]。工具负责位置、朝向和留空，配套不会串组。观演、比赛、集中授课等需统一观看方向的整排主体，在组上写 face:目标分区ID或已放地标返回值。共用配套放组外的 companions。每个活跃分区指定 signature 为最能体现活动的其中一个 host。不要给普通家具标建筑套装 kit-*。',
  'pattern: island围合中岛或桌椅，wall沿房间实体墙（内区请用aisle），stall摊组，aisle货架，yard错落群落。优先挑连续轮廓的大中件，主体至少含一种宽×深 4–25㎡的主体，生成新模型按整套设施设计，保留大面积连续颜色和统一体素粗细，不要把薄片、灯具、楼板当主体。companions限地面配套，stall/aisle/街铺可加 backs?:[浅高柜ID,...]（不使用门框、建筑隔断）和 maxBackings（?表示选填，写JS时省略问号），goods:[小物ID,...] 可给有台面的单个 host，或给 stall 整组。陈列品随台面，轮换挑选，留出操作位。单放地标，已铺板的上层工位也使用 compose。不要在全区铺开独立装置，用不同规模的设施组和一到两处连贯立面形成空间。新资产 requireAsset 的 tags 给一个空间角色：role-anchor 唯一焦点单独放，role-screen 高柜或成组遮挡，role-host 台面主体，role-seat 独立座椅，role-detail 装饰，role-prop 其它。辨识度高的特色道具另加 rare，只用少量。普通设施优先做能组合的单元。每个繁忙区的候选里，至少3种实心中件 host 实际占地4–10㎡、宽深各至少1.5米。窄柜只作 backs，别拿小件充主件；大型设施独立放或单列 signature，留足场地。摊位和机器不连排同款，只给功能上成排连续的单元标 repeatable。只提供一种中件会因重复而缺件。compose 同一批内可给每区 signature:专属主体ID，工具自动加入 items 并留给该区，勿把它用作配套。'
].join('\n');
