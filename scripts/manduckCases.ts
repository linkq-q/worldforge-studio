// Freeze the prompts and base seeds of the first three outdoor runs. Library IDs are installation-specific.
const topics = [
  {
    key: 'farm', seed: 1171851993, size: [60, 16, 60],
    prompt: '做一张丰收农庄躲猫猫地图。西北高粮仓有可穿行的装卸平台和两种上下路线，东南低处是果园与沟渠，中部田垄沿弯路长短错落，维修装车区和牲畜棚可绕行。地形有自然高差，避免对称排成方格。约 220–260 件。只用现有资产。'
  },
  {
    key: 'market', seed: 2878792640, size: [60, 16, 60],
    prompt: '做一张露天魔药夜市躲猫猫地图。绕着下沉广场是高低错落的药水摊、草药货栈与小书市，有两条可以交叉绕行的巷道，铺面上方有能互相看见的露台。小瓶和书摆在台面上。约 200–240 件。只用现有资产。'
  },
  {
    key: 'ski', seed: 1416801179, size: [68, 22, 64],
    prompt: '做一张露天高山滑雪站的躲猫猫关卡。暴雪刚停，缆车站、租板小屋和休息区很热闹，有滑雪者忘在雪地里的装备。全部用新模型，20 种，每种一个版本，按真实比例摆放。全图约 205–235 件。'
  }
] as const;

export const manduckCases = [0, 1, 2].flatMap(offset => topics.map(({ key, seed, size, prompt }) => ({
  key, seed: seed + offset, size,
  request: {
    prompt, provider: 'gpt', assetProvider: 'gpt', reuseExistingAssets: key !== 'ski',
    minNewAssets: key === 'ski' ? 16 : 0, maxNewAssets: key === 'ski' ? 20 : 0,
    sceneAgent: true, codePromptMode: 'main', gameplayProfile: 'manduck',
    codeRevisionMode: 'first-pass', codeSpatialPolicy: 'diagnose', objectsPer100m2: 7
  }
})));
