/**
 * 服务端载荷校验与规范化（纯函数，无副作用——node 回归测试可直接导入本模块）。
 * 阵容统一口径：数组逐项 String+trim 后必须为 5 个非空且互不重复的名字；
 * 校验与落库使用同一规范化结果（'a' 与 'a ' 是同一身份，首尾空格不落库）。
 *
 * 逐局阵容的省略/null 契约（勿混用，见 CHANGELOG 2026-10-26）：
 * - POST 系列赛 / PUT series games（整体/尾部替换）：省略或 null → SQL NULL（回退系列赛阵容）；
 *   显式数组必须合法（此处 validGameRoster）。
 * - PUT 系列赛 元数据：系列赛 roster 省略=保持原值；null 非法（该端点内部处理）。
 * - PUT 单局 draft：省略=保持该局原值；null=回退系列赛；显式数组=本局阵容。
 */

/** 真实日历日期校验：YYYY-MM-DD 且年月日真实存在（2026-02-31 / 空串 / 其他格式都拒绝） */
export function okDate(d) {
  if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const [y, m, day] = d.split('-').map(Number);
  const dt = new Date(y, m - 1, day);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === day;
}

/** 阵容规范化：非数组原样返回（由调用方决定语义）；数组逐项 String+trim */
export const normRoster = (r) => (Array.isArray(r) ? r.map((x) => String(x ?? '').trim()) : r);

/** 系列赛阵容合法性：数组 5 项，全部为字符串且 trim 后非空、互不重复。
 *  拒绝非字符串（如数字）——absorbPlayers 直接调 n.trim()，混入会 500（R3） */
export function validSeriesRoster(r) {
  if (!Array.isArray(r) || r.length !== 5) return false;
  if (!r.every((x) => typeof x === 'string')) return false;
  const names = normRoster(r);
  return names.every(Boolean) && new Set(names).size === 5;
}

/** 逐局阵容合法性：与系列赛同口径（显式数组必须合法；省略/null 语义由调用方分支处理） */
export const validGameRoster = validSeriesRoster;

/** 新建系列赛整包载荷校验。返回错误文案或 null（合法） */
export function validateSeriesPayload(p) {
  const need = ['eventId', 'stage', 'date', 'bo', 'team1Id', 'team2Id', 'roster1', 'roster2', 'games'];
  for (const k of need) if (p[k] === undefined || p[k] === null) return `缺少字段 ${k}`;
  if (p.team1Id === p.team2Id) return '两队不能相同';
  if (!okDate(p.date)) return '日期需为真实存在的 YYYY-MM-DD';
  if (![1, 3, 5, 7].includes(p.bo)) return 'BO 只能为 1/3/5/7';
  // 阵容需 5 名非空且互不重复（同队重名会让选手归属/整队锁定全部错位，前后端同口径）
  if (!validSeriesRoster(p.roster1)) return '队伍1阵容需为 5 名非空且不重复的选手';
  if (!validSeriesRoster(p.roster2)) return '队伍2阵容需为 5 名非空且不重复的选手';
  if (!Array.isArray(p.games) || p.games.length === 0) return '至少需要 1 局比赛';
  for (const g of p.games) {
    if (!['blue', 'red'].includes(g.winner)) return '胜方字段不合法';
    if (![1, 2, true, false].includes(g.blue1)) return '本局蓝方字段不合法';
    if (!Array.isArray(g.draft)) return 'draft 数据不合法';
    // 逐局阵容：省略/null → 回退系列赛阵容（合法）；显式数组必须为合法 5 人
    for (const [r, label] of [[g.roster1, '队伍1'], [g.roster2, '队伍2']]) {
      if (r === undefined || r === null) continue;
      if (!validGameRoster(r)) return `第 ${g.gameNo ?? '?'} 局${label}阵容需为 5 名非空且不重复的选手`;
    }
  }
  return null;
}
