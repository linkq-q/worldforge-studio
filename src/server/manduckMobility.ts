export function noStairs(prompt: string) {
  return /(?:不要|不设|不加|不用|无|移除|去掉|取消|不需要|避免|without|\bno\b)[^，。；,;\n]{0,12}(?:楼梯|阶梯|台阶|石阶|梯子|坡梯|stair)/i.test(prompt)
    || /(?:楼梯|阶梯|台阶|石阶|梯子|坡梯)[^，。；,;\n]{0,6}(?:去掉|不要|移除|禁止|取消)/.test(prompt)
    || /(?:只许|仅可|仅靠|只能|只靠|必须|仅限)[^，。；,;]{0,6}(?:飞|振翅)|flight[- ]only/i.test(prompt);
}

/** The gameplay profile supplies the creator's words only. Never use the
 * planner's own text as permission to force a walking connection. */
export function manduckAccess(prompt: string) {
  const stairs = /楼梯|阶梯|台阶|石阶|stair(?:case|way|s)?\b/i;
  const rejected = noStairs(prompt);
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
  '猎鸭与躲鸭都能跳跃、连续振翅上升并滑翔。原体身高1.8米，普通起跳约1.76米，空旷处再振一次约3.5米，两次约5.25米；头顶、航线与落脚面需留空，这些高度不保证必达。躲鸭消耗体力，可设计高消耗的高点。让普通玩家凭基本节奏在活动区间追逃，少量高难捷径。不要为步行连通补坡道、楼梯或脚手架。室外高差靠地形、可落脚的屋顶或设施，雪道和滑板起伏用地形。室内夹层外沿有连续实体栏杆，仅真楼梯、门和同高接桥留口。振翅越栏，栏杆上方和内侧落脚处留空。仅当楼上有明确活动且一座建筑梯能强化大厅构图时，可让一条跨层 cut 在板边垂直进出，留出约 2.5 米宽、两端各 2 米转身空间，程序择机试装一座同套楼梯。未留出位置时保持飞入。';
