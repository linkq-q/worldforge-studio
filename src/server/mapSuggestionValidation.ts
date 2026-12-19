import { lintMap, type MapLintIssue } from '../shared/mapLint';
import {
  applyMapOperations,
  type MapAiSuggestion
} from '../shared/mapOperations';
import type { EditableMap } from '../shared/map';

export interface ValidatedMapSuggestion {
  suggestion: MapAiSuggestion;
  previewMap: EditableMap;
  issues: MapLintIssue[];
  repairCount: number;
}

// A simulation may propose a move. In diagnosis mode nothing was applied.
const symptoms: Partial<Record<MapLintIssue['code'],string>> = {
  'object.overlap':'检测到实体重叠，未移动物体。',
  'interior.operational-clearance':'门或柜体开启面可能被挡，未移动物体。',
  'room.path-blocked':'出生点至门口可能断路，未移动物体。',
  'object.off-ground':'物体可能离地，未调整。',
  'object.scale-mismatch':'物体尺度可能不匹配，未调整。',
  'spawn.unsafe':'出生位置可能无法站立，未调整。',
  'object.duplicate':'存在重复物体，未删除。',
  'object.invalid-support':'物体缺少有效支撑，未调整。',
  'interior.style-drift':'室内材质与整体风格可能不一致，未调整。'
};

export function validateMapSuggestion(
  map: EditableMap,
  suggestion: MapAiSuggestion,
  options: { repairableObjectIds?: ReadonlySet<string>; repair?: boolean } = {}
): ValidatedMapSuggestion {
  const candidate = applyMapOperations(map, suggestion.operations);
  const lint = lintMap(candidate, {
    repairableObjectIds: options.repairableObjectIds, planRoomRelocations:options.repair!==false
  });
  const repairOperations = options.repair === false ? [] : lint.repairOperations;
  const operations = [...suggestion.operations, ...repairOperations];
  const lintIssues = options.repair === false
    ? lint.issues.map((issue) => issue.repaired
      ? { ...issue, repaired:false, message:symptoms[issue.code] ?? ('仅模拟以下修复，未应用：'+issue.message) }
      : issue)
    : lint.issues;
  const issues = [...(suggestion.diagnostics ?? []), ...lintIssues];
  return {
    previewMap: repairOperations.length > 0 ? applyMapOperations(map, operations) : candidate,
    suggestion: { ...suggestion, operations, diagnostics: issues },
    issues,
    repairCount: repairOperations.length
  };
}
