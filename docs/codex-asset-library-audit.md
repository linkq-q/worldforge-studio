# Codex 任务：从已实装地图盘点资产库缺口（细粒度）

把下面整段交给 Codex。它只读、只产出清单，不生成模型、不改任何地图或代码。

---

## 角色与边界

你在为 WorldForge 资产库（人工策展，不在运行时生成）列一份"需要补哪些资产"的清单。

- 只读：`C:/Users/31483/Documents/GitHub/hAIde-seek`（游戏仓库，禁止任何写入、提交、格式化）和 `C:/Users/31483/Documents/GitHub/worldforge-studio`。
- 不调用模型接口、不联网、不生成资产、不改 `data/`。
- 唯一产出：`output/asset-audit/<日期>/asset-needs.json` 与同目录 `asset-needs.md`（写在 worldforge-studio 下，`output/` 不提交）。

## 输入

1. 已实装地图（游戏仓库）：
   - `data/map-editor/maps/map-*.json`：农庄（室外）、房间-1/2（含夕阳版）、炼金工坊-1/2 等。用 `git grep map-<id> -- src` 判断是否被游戏代码引用；被引用的优先级更高。
   - `data/maps/*/map.json`（导入的样例地图）。
2. 这些地图引用的资产：`data/map-editor/assets/asset-*.json`（看 `name`、`tags`、`modelJson` 节点名与尺寸）。
3. WorldForge 现有资产库：`C:/Users/31483/Documents/GitHub/worldforge-studio/data/map-editor/asset-libraries/*.json` 与 `npm run map -- listAssets` 的输出。
4. 约定：`docs/architecture.md`、`src/shared/mapFoundation.ts`（foundation 的 `top`/`support`/`shape`）。

注意：很多结构**不是资产**，而是 `object.foundation`（程序化楼梯、坡道、高台、平台、路径）或地形（台地墙、水岸）。这些恰恰是最该补资产的地方，必须盘点，不要因为"没有 assetId"就跳过。

## 方法（按顺序做，每一步留证据）

1. **逐图盘点**：每张地图列出全部 objects，按 `assetId` / `foundation.top`+`support` / 名称归类，统计数量和典型尺寸（取 `transform.size`、foundation 的 `width/depth/thickness`、资产包围盒）。
2. **按结构功能归类**，不按名字归类：通行（楼梯、坡道、梯子、桥）、承托（高台、夹层、甲板、柱）、围护（栏杆、矮墙、围栏、扶手）、地形收边（台地竖墙、切角、岸线、台阶边沿）、建筑构件（门窗框、檐口、柱础）、陈设（家具、容器、灯具）、植被与地表装饰。
3. **拆成可拼装模块**（这是本任务的重点，见下节规则）。
4. **对照现有库去重**：每个模块标明"已有可直接用 / 已有但尺寸或接口不对 / 缺失"，引用具体 asset id。
5. **排优先级**：P0 = 已实装地图中出现且当前是程序化白盒或替代品；P1 = 出现但已有勉强可用的资产；P2 = 生成器常用但这些地图里未出现。

## 粒度规则（Codex 最容易做粗，务必遵守）

一个"整体件"必须同时给出它的**模块拆分**。整体件用于快速摆放，模块用于拼出任意长度/高度/转角。判断标准：凡是会随槽位尺寸变化而需要重复、拉伸或转角的部分，就拆成独立模块。

示例（照此粒度展开每一类）：

- **楼梯**：整体直跑楼梯（`slot:stairs`）＋ 单级踏步（踏板+踢板）、斜梁/侧帮（左/右）、起步柱、中间立柱、顶端柱、斜扶手段、直扶手段、栏杆竖条、转角平台、休息平台边沿。按踏步高 0.2/0.25 m 两档。
- **坡道**：整体坡道（`slot:ramp`）＋ 坡面板段、侧缘石、防滑条、坡底/坡顶过渡边。
- **高台 / 甲板**（`slot:deck`）：整体甲板＋甲板面板（单条木板）、主梁、次梁、立柱（三档高度）、斜撑、柱础、裙板、边缘收口条。
- **平台**（`slot:platform`）：实心台基块（1×1、2×1、转角、45° 切角）、台基顶边石、侧面贴面板。
- **栏杆 / 围栏**：直段（1 m、2 m）、端柱、中柱、转角柱（90°、45°）、门洞段、扶手顶条。
- **梯子**：整体梯（按高度 2/3/4 m）＋ 梯边杆段、横档、顶端扶手、墙面固定件。
- **地形台地收边**（体素台地，1 m 一级）：竖墙面模块 1 m 高（直段、45° 切角段、内角、外角）、顶沿压边、墙脚碎石/草丛条、2 m+ 悬崖墙段（需要连通件处）。
- **水岸**：直岸段、弯岸段、浅滩台阶、码头桩、码头板。
- **室内结构**：夹层边梁、夹层栏板、楼板洞口收边、门框（单/双）、窗框、踢脚线段、墙角护条。

每个模块必须写清：

- 尺寸（米）及哪个轴可拉伸、哪个轴必须保持；
- 原点与朝向：底面中心为原点，**楼梯/坡道沿局部 +Z 方向上升**，Y 向上；
- 拼接接口：与哪些模块相邻、接缝位置、是否需要成对（左/右）；
- 变体：材质风格（木/石/金属）只记为变体，不另起一条；
- 标签：整体件带 `slot:stairs|slot:ramp|slot:deck|slot:platform`，模块带 `part:<父类>/<部件>`（如 `part:stairs/tread`）。资产级标签与模型节点/材质标签分开写。

## 输出格式

`asset-needs.json`：数组，每项：

```json
{
  "id": "stairs.tread.025",
  "name": "楼梯单级踏步 0.25m",
  "category": "通行/楼梯",
  "kind": "module",
  "parent": "stairs.straight",
  "tags": ["part:stairs/tread"],
  "size": [1.0, 0.25, 0.3],
  "stretchAxes": ["x"],
  "origin": "底面中心，+Z 为上升方向",
  "joins": ["stairs.stringer.left", "stairs.stringer.right"],
  "variants": ["木", "石"],
  "seenIn": [{ "map": "map-0c71bd9e-2018-4672", "name": "农庄", "count": 13, "currently": "foundation top=steps 程序化" }],
  "libraryCoverage": "missing",
  "existingAssetIds": [],
  "priority": "P0",
  "evidence": "农庄 objects[87] 楼梯 foundation stepCount=13 stepHeight=0.2"
}
```

`asset-needs.md`：按优先级分组的表格（名称、kind、尺寸、出现次数、覆盖情况），开头列出读了哪些文件、各地图的对象数，结尾列出不确定项。

## 自检（提交前逐条核对）

- 每个 `kind: "whole"` 至少有 3 个 `kind: "module"` 子项；楼梯、甲板、栏杆、台地收边四类都已展开。
- 每条 P0 都有 `evidence` 指向具体地图与对象。
- 没有把"同一模块的不同材质"拆成多条。
- 没有写入游戏仓库；`git -C C:/Users/31483/Documents/GitHub/hAIde-seek status` 与开始时一致。
- 推断（例如"这里应该有栏杆"）与地图里实际存在的对象分开标注。
