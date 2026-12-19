/** Construction slots share the same local axes in the editor and the generator. */
const geometry: Record<string,string> = {
  stairs:'从 -Z 低端沿 +Z 抬升，12级等步高水平整块踏板，踏板首尾紧密接续，最后一级顶面正好接高端。两边外侧各10%宽内做连续扶手，节点名 handrail_left、handrail_right，沿坡逐级上升；端点不外伸，中央无横挡。侧下方保持镂空。',
  ramp:'从 -Z 低端沿 +Z 抬升的一整段连续光滑斜面，端点无凸起，无平台。',
  deck:'可在 X/Z 两方向无缝拼接的矩形楼板，板面、外沿、板底都要能看出主题。顶面用几块大板拼色，铺满且严格齐平，嵌线不外凸。侧面用简洁封边与包角，板下用清晰粗横梁或井格托梁。不带楼梯、立柱、装饰物和围栏。',
  platform:'可横向拼接的平整台面，四周无突出，绝不附赠楼梯、围栏、支柱。',
  rail:'沿 X 轴展开的单段直栏，窄而低的立杆连接一根平齐的顶横杆，两端可直接拼接。无地面。',
  post:'独立竖直支柱，上下端平齐可直接搭接，脚座柱头不得超出给定宽深。'
};
export function architecturePrompt(description: string, tags: readonly string[]) {
  const key = tags.filter(t=>typeof t==='string').map(t=>t.toLowerCase()).find(t=>t.startsWith('slot:') && Object.hasOwn(geometry,t.slice(5)));
  if (!key) return description;
  return [description,'只生成一个可复用建筑构件。尺寸用米，X宽 Y高 Z深，XZ居中，底面Y=0，严格遵守给定包围尺寸，不自动补场景、人物、底板或支撑架。',
    geometry[key.slice(5)],'用少量大色块、清楚的榫接和统一粗细表达结构，分开标注木材、金属等材质。避免碎花纹、散落零件、文字、透明片和极细重复刻线。'].join('\n');
}
