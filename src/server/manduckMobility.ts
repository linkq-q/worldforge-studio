/** The gameplay profile supplies the creator's words only. Never use the
 * planner's own text as permission to force a walking connection. */
export function manduckAccess(prompt: string) {
  const stairs = /楼梯|阶梯|台阶|石阶|stair(?:case|way|s)?\b/i;
  const rejected = /(?:不要|不设|不加|不用|无|移除|去掉|取消|不需要|避免|without|\bno\b)[^，。；,;\n]{0,12}(?:楼梯|阶梯|台阶|石阶|梯子|坡梯|stair)/i.test(prompt)
    || /(?:楼梯|阶梯|台阶|石阶|梯子|坡梯)[^，。；,;\n]{0,6}(?:去掉|不要|移除|禁止|取消)/.test(prompt);
  const requested = stairs.test(prompt);
  let landmark = false;
  return (steps: boolean, name?: string, purpose?: string) => {
    if (!steps || rejected) return false;
    if (requested) return true;
    if (purpose !== 'landmark' || landmark || !name?.trim()) return false;
    landmark = true;
    return true;
  };
}

export const flightBrief =
  '猎鸭与躲鸭都能跳跃、连续振翅上升并滑翔。原体身高1.8米，普通起跳约1.76米，空旷处再振一次约3.5米，两次约5.25米；头顶、航线与落脚面需留空，这些高度不保证必达。躲鸭消耗体力，可设计高消耗的高点。让普通玩家凭基本节奏在活动区间追逃，少量高难捷径。不要为步行连通补坡道、楼梯或脚手架。室外高差靠地形、可落脚的屋顶或设施，雪道和滑板起伏用地形。普通室内二层同样不设梯，留出飞入和落下的缺口。';
