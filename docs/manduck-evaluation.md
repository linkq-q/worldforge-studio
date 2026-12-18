# 曼德鸭室外首轮评测

从 WorldForge Studio 根目录运行。评测只读取本地 JSON 和策划文本，不请求模型、不执行生成的 JS、不修改地图。命令将 JSON 写到标准输出，便于保存到忽略的 `output/` 目录或接入本地报告。

## 固定输入

```sh
npm run --silent eval:manduck -- --manifest
```

`scripts/manduckCases.ts` 导出相同的 `manduckCases`。第 1 组复用旧对照的种子，第 2、3 组分别加 1、2，各组内依次为农庄、夜市、滑雪站。这里固定的是地图 PCG 种子，模型返回仍有随机性。

| 主题 | 第一组种子 | 底图宽、高、深（米） | 模型来源 |
|---|---:|---|---|
| 丰收农庄 | 1171851993 | 60 × 16 × 60 | 固定农庄库 |
| 魔药夜市 | 2878792640 | 60 × 16 × 60 | 固定工坊库 |
| 高山滑雪站 | 1416801179 | 68 × 22 × 64 | 新制，题目要求 20 种，入口保留原有的 16 至 20 范围 |

只有实际生成需要调用服务。外部执行器可逐条读取 `{key, seed, size, request}`，在隔离数据目录用 `MapStore` 创建空的室外体素台地底图，通过 `saveMap` 保存指定种子并重新读取确认。农庄和夜市给 `request` 补上本机的 `assetLibraryId`，每对前后实验使用相同资产包。把请求发给项目现有的地图生成入口，每题每种子只收一次，保留所有失败记录。不要把 `seed` 当作生成请求的附加字段。模型固定为两次 `gpt-6.3-astra`（策划和布局），新制资产用 `gpt-6-sol`。

## 读取记录

```sh
npm run --silent eval:manduck -- output/ugc/farm-v3/preview.json
npm run --silent eval:manduck -- output/ugc/v4 --baseline output/ugc/farm-v3 output/ugc/market-v3 output/ugc/ski-v3
```

支持一次运行的目录、其中的 `preview.json`，或包含多次独立运行子目录的父目录，仅扫描一层。每份运行至少提供 `request.json` 和含实际模型的 `preview.json`。旧请求允许省略 `codeRevisionMode`，但验证仍要求以下证据。

| 文件 | 依据 |
|---|---|
| `base.json` | 空地图，ID、种子、场景类型和尺寸与预览一致 |
| `plan-1-request.json` | 首个 user 消息的 JSON 含相同的 `theme`、`seed` |
| `plan-1.txt`、`plan-2.txt` | 原始策划、布局文本 |
| `result.json` | 入口返回的 `suggestion.generationTraceId`、`codePlan.repairAttempts` 为 0，未被阻断 |
| `ledger.json` | 每次调用的 `id`、`model`、`status`、`finish`，可带 `returned`、`usage`。两次规划命名为 `plan-1`、`plan-2`，建模命名为 `asset-1` 起连续编号，数量应与 `generatedAssets` 相同 |

缺少原始证据的图只可观察几何，`verified` 为 false，缺项列在 `missingEvidence`。错题、种子不符、复核请求、额外规划或失败记录进入 `errors`，退出码为 1。两组独立按题目和种子匹配，重复结果整对排除，资产库 ID 不同不做比较。工具无法证明同 ID 下的资产内容从未修改，也无法发现被删除的失败重试，保留原始运行目录和库快照仍然重要。

## 读结果

- `runs`、`baseline` 为本次和基线各图，`comparisons[].delta` 为符合条件的本次减基线。比率用 0 到 1 表示，差值乘 100 得百分点。`missing` 列出本次未读到有效记录的题目和种子。无基线的新增题可看单图，不能做配对结论。
- `verified` 表示首轮证据齐全。`assetBudget.met` 单独记录建模调用数是否达到约定范围，低于下限的图仍保留并计入比较。
- `stats.small/medium/large` 使用模型实际局部宽深乘世界缩放后的面积，4 和 25 平方米为分界。资产建议档位只指导摆放。模型总数排除地基、坡梯及隐形物体。
- 每 0.5 米采样，`coverage` 为干地上普通模型世界轴对齐包围盒的平面投影并集。`mediumCoverage` 为中件投影占干地比例，`mediumShare` 为中件投影占模型覆盖比例，模型覆盖为零时记 0。重叠投影只计算一次。`withFoundations` 再计入结构。`far` 为距模型超过 3 米的干地比例，包含有意留白与人行道，树冠投影也可能夸大遮挡。
- `largestFarM2` 是全图距普通模型投影边缘严格超过 3 米的最大连片干地面积。只连接网格上下左右的相邻点，每点 0.25 平方米。水域会截断连片区域，坡梯和地台不计为普通模型。指标只看平面距离，高低落差仍需另测通行。
- `centerDryM2`、`centerCoverage`、`centerFar` 分别记录地图原点周围 20 × 20 米的干地面积、模型覆盖比例和距模型超过 3 米的比例。两项比例都以中心干地为分母，中心全为水域时返回 null，对应的基线差值也返回 null。
- `largestEmptyRadius` 以每个干地采样点为圆心，取不越界、不碰普通模型和湖河岸线的最大圆半径，单位为米。若海面淹没部分地形，海岸线随地形变化，此项及其差值返回 null。
- 阅读时先对照中心与全图的覆盖，再看大块留白是否正好位于有意保留的滑道、广场或追逃路线。以上估计沿用包围盒，旋转物件、镂空棚架和树冠都会扩大投影。评测不读取游戏碰撞三角面，不能用这些比例推断站姿眼高的实际遮挡。
- `dominantMeter` 为整个地形按 1 米分档的最大样点占比，含水下，`terrainRange` 为地形最大高差。架空平台单独看 `access`。
- `gameplay` 估算站姿眼高视距及同款邻近关系。`manduckReport` 用实际预览和可解析策划重测分区中件数量、眼高遮挡、路线端点与暴露。旧文本策划无结构化分区时返回 null。
- `access` 是 WorldForge 的局部几何诊断。使用站姿高 1.80 米、半径 0.45 米、眼高 1.55 米，不执行游戏胶囊移动。`continuousFlights` 统计使用连续通行面的坡梯。旧图没有这个标志，`access.unsafeLandings` 为空也不代表通过。路线端点落区、中心线无遮挡不能证明全程走得通，仍应在游戏碰撞中逐段试走，再交给玩家判断路线的可发现性和追逃价值。
