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

export const moduleGuide = [
  '数据是设计意图。保留主题、地标、楼层关系、路线端点和必经区、clear留白。让画面有前中后景、不同方向与不等距的层次。先组织大轮廓和地标，再成组排布，最后只给少数焦点加小件。不要手排一堆散件。',
  '先做地形、必要地标和可落脚的高低活动面，区域中心与路线端点预留给玩家，不能摆地标。放组团之前每条路线调用 api.connect({id})。按策划区中心自动串联起点、必经区、终点，返回ID，默认宽1.6米。可加 width 或室外 surface。需精确对齐桥面、转角、观察点时改用 api.route({id,points:[[x,z],...],width:1.6,surface:"none"})，通过所有必经区，快慢线共享实际起终点，cut从watch起。不要重复画线。门口、落点和视点前后留净空。',
  '一次编排多个活动区（有夹层时先按区标高铺板） api.compose([{zone:"区ID",pattern:"island",items:[主体资产ID,...],companions:[座椅或矮箱ID,...],count:主体数},...])，单组等价 api.furnish({...})。给 zone 和 items 或 sets。返回已放主体与配套物ID数组，可能为空。按实落件数分配剩余预算。只在区内挑位置和朝向，可省次件，缺口不硬填。不要用一堆手写坐标覆盖已成组的地方。',
  '不同设施各自带配套就用 sets:[{host:工作桌ID,companions:[矮凳ID],backs:[工具柜ID],goods:[工具盒ID]},{host:货架ID,companions:[周转箱ID]}]。工具负责位置、朝向和留空，配套不会串组。观演、比赛、集中授课等需统一观看方向的整排主体，在组上写 face:目标分区ID或已放地标返回值。共用配套放组外的 companions。每个活跃分区指定 signature 为最能体现活动的其中一个 host。不要给普通家具标建筑套装 kit-*。',
  'pattern: island围合中岛或桌椅，wall沿房间实体墙（内区请用aisle），stall摊组，aisle货架，yard错落群落。优先挑连续轮廓的大中件，主体至少含一种宽×深 4–25㎡的主体，生成新模型按整套设施设计，保留大面积连续颜色和统一体素粗细，不要把薄片、灯具、楼板当主体。companions限地面配套，仅stall/aisle可加 backs?:[浅高柜ID,...]（不使用门框、建筑隔断）和 maxBackings（?表示选填，写JS时省略问号），goods:[小物ID,...] 可给有台面的单个 host，或给 stall 整组。陈列品随台面，轮换挑选，留出操作位。单放地标，已铺板的上层工位也使用 compose。不要在全区铺开独立装置，用不同规模的设施组和一到两处连贯立面形成空间。新资产 requireAsset 的 tags 给一个空间角色：role-anchor 唯一焦点单独放，role-screen 高柜或成组遮挡，role-host 台面主体，role-seat 独立座椅，role-detail 装饰，role-prop 其它。辨识度高的特色道具另加 rare，只用少量。普通设施优先做能组合的单元。每个繁忙区的候选里，至少3种实心中件 host 实际占地4–10㎡、宽深各至少1.5米。窄柜只作 backs，别拿小件充主件；大型设施独立放或单列 signature，留足场地。摊位和机器不连排同款，只给田垄、林带和连续围栏等标 repeatable。只提供一种中件会因重复而缺件。compose 同一批内可给每区 signature:专属主体ID，工具自动加入 items 并留给该区，勿把它用作配套。'
].join('\n');
