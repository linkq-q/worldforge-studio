/** The optional editor text and API array describe the same per-scene limits. */
export function normalizeUniqueObjects(value: unknown): string[] {
  const names = new Map<string,string>();
  for (const part of Array.isArray(value) ? value : [value]) {
    if (typeof part !== 'string') continue;
    for (const raw of part.split(/[，,、;；\r\n]+/)) {
      const term = raw.normalize('NFKC').trim().replace(/\s+/g,' ');
      const key = term.toLowerCase();
      if (term && !names.has(key)) names.set(key,term);
    }
  }
  return [...names.values()];
}

export function uniqueObjectsPrompt(value: unknown): string {
  const names = normalizeUniqueObjects(value);
  return names.length ? '用户限制的物件名 ' + JSON.stringify(names) +
    '。每类全图最多出现一件，同款变体合并计数。让相应新模型保留该名称或同名标签，其余位置选其他物件。' : '';
}
