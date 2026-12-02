# 《曼达拉效应》场景色卡

WorldForge 的色卡库提供房间、炼金工坊和农庄三张独立色卡。生成模型时可指定对应的 `paletteId`，地图确认后也可在渲染方案里选择。每个色样的“用途”记录其取色位置。角色头身的默认黄为 `#FFE265`，炼金工坊将默认黄微调为 `#FFDF56`。两色仅列在说明里，方便玩家选环境色时对照。

以下路径相对游戏仓库 `hAIde-seek`，取自版本 `4839a4c2`。

| 色卡 | 实装来源 | 取色范围 |
| --- | --- | --- |
| 房间 · `palette-mandala-room` | `data/map-editor/maps/map-e1e967df-2e1b-433e.json`、`data/map-editor/render-schemes/render-689ea313-fa47-4f05.json`、`data/scene-render-tuning/map-e1e967df-2e1b-433e.json` | 日间版的室内设计色、六面配方、双层床和地毯模型基色、雾色，以及游戏调校后的光源与明暗部色调。 |
| 炼金工坊 · `palette-mandala-alchemy` | `data/map-editor/maps/炼金工坊新/map.json`、`data/map-editor/assets/worldforge/libraries/map-ff627f67-c402-40b2.json`、`src/client/alchemyWorkshopTextures.ts` | v12 场景的墙纸三色、地板和顶板配方、符文毯、药瓶、卷蕨模型色、灯罩渐变和冷暖灯光参数。木板另叠加游戏纹理。 |
| 农庄 · `palette-mandala-farm` | `data/map-editor/maps/map-0c71bd9e-2018-4672.json`、`src/client/farmSurfacePattern.ts`、`data/map-editor/render-schemes/render-ac4973f4-ca33-4733.json` | 手绘草皮、斑块、细叶与土路的校准色，农宅、田埂和番茄模型基色，以及水体、雾、背景与日光参数。 |

角色参照来自 `src/client/assets/duckConceptLook.json` 与 `src/client/alchemyWorkshopAppearance.ts`。场景色卡保留美术输入的 sRGB 数值。光照、HDRI、纹理细节及后处理会影响最终画面。色卡的主辅色等用途分组是给工坊玩家的搭配建议。
