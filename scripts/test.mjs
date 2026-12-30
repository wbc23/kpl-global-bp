/**
 * 纯函数回归测试（node scripts/test.mjs / npm test）
 *
 * 覆盖 BP 校验与统计口径的关键回归点。被测模块均为纯 JS，node 可直接导入：
 * src/record/checks.js、src/record/recording.js（reducer；经 `with { type: 'json' }`
 * 属性引入 src/data/heroes.json，供 QUICK_COMPLETE 用）、src/bp/{rules,validate,store}.js、
 * src/analysis/compute.js。覆盖面以纯函数/reducer 为主，不含异步请求、保存生命周期
 * 与页面交互行为的端到端验证。
 * 改动 BP 规则、录入校验或分析口径后跑一遍；新增修复时请把回归场景补进来。
 */
import { getFlow, winsNeeded, isBlindDecider } from '../src/bp/rules.js';
import fs from 'node:fs';
import { usedHeroesByPlayer, usedHeroGroups } from '../src/bp/store.js';
import { heroMatch } from '../src/data/heroSearch.js';
import {
  sideUsedFromGames, blueFlipConflicts, editSaveConflicts, effRoster, perspectiveGames,
} from '../src/record/checks.js';
import { recordingReducer } from '../src/record/recording.js';
import { lineupSuggestion, outsideRoster } from '../src/record/lineup.js';
import { rosterEvents, rosterChanges, playerCareers } from '../src/rosters.js';
import { okDate, validSeriesRoster, validateSeriesPayload } from '../server/validate.mjs';
import {
  seriesRoundKeys, groupByRound, allTeamStats, comboStats, roundDefs, customStageDefs, floorShiftRows,
  comboShiftRows, trioShiftRows, heroRivalStats, heroTrendRows, heroGameLog, heroStats, matchupStats,
  flattenGames, allPlayerStats,
} from '../src/analysis/compute.js';

let failed = 0;
let count = 0;
const ok = (name, cond, extra = '') => {
  count += 1;
  if (!cond) { failed += 1; console.log(`FAIL ${name}${extra ? ` :: ${extra}` : ''}`); }
  else console.log(`PASS ${name}`);
};

/* ================= BP 整体校验（checks.js） ================= */

// 构造一份合法的常规局 20 步（英雄用 900+ 假 id，校验只做集合比较）
function validFlowActions({ bluePickOverride = {} } = {}) {
  const acts = [];
  const picked = { blue: 0, red: 0 };
  let next = 900;
  const used = new Set();
  for (const step of getFlow(false)) {
    if (step.type === 'ban') {
      while (used.has(next)) next += 1;
      acts.push({ type: 'ban', side: step.side, hero: next, player: undefined });
      used.add(next);
      next += 1;
    } else {
      const hero = bluePickOverride[picked[step.side]] ?? next;
      acts.push({ type: 'pick', side: step.side, hero, player: picked[step.side] });
      picked[step.side] += 1;
      used.add(next);
      next += 1;
    }
  }
  return acts;
}

{
  const used = sideUsedFromGames([{ blueFirst: 2, actions: [{ type: 'pick', side: 'blue', hero: 105, player: 0 }] }], 2);
  ok('[checks] sideUsed：队伍2执蓝的历史pick在blue桶', used.blue.has(105) && !used.red.has(105));
}
{
  const actions = validFlowActions({ bluePickOverride: { 0: 105 } }); // 蓝方第1个pick=105
  const rec = {
    games: [{ blueFirst: 2, blind: false, actions: [{ type: 'pick', side: 'blue', hero: 105, player: 0 }] }],
    current: { blueFirst: 1, blind: false, actions: actions.slice(0, 5) },
  };
  const bad = blueFlipConflicts(rec, 2);
  ok('[checks] blueFlip：换向后撞整队锁定被检出', bad.length === 1 && bad[0].hero === 105, JSON.stringify(bad));
  ok('[checks] blueFlip：不换向无冲突', blueFlipConflicts(rec, 1).length === 0);
  ok('[checks] blueFlip：盲选局不检查', blueFlipConflicts({
    games: rec.games,
    current: { blueFirst: 1, blind: true, actions: [{ type: 'pick', side: 'blue', hero: 105, player: 0 }] },
  }, 2).length === 0);
}
{
  ok('[checks] editSave：合法流程通过', editSaveConflicts(
    { blueFirst: 1, blind: false, actions: validFlowActions() },
    [{ blue1: true, draft: [{ type: 'pick', side: 'red', hero: 800, player: 0 }] }],
  ).length === 0);
  ok('[checks] editSave：与后续局重复英雄被拦（含锁定文案）', (() => {
    const errs = editSaveConflicts(
      { blueFirst: 1, blind: false, actions: validFlowActions({ bluePickOverride: { 0: 105 } }) },
      [{ blue1: true, draft: [{ type: 'pick', side: 'blue', hero: 105, player: 2 }] }],
    );
    return errs.length === 1 && errs[0].includes('整队锁定');
  })());
  ok('[checks] editSave：流程顺序非法被拦', (() => {
    const acts = validFlowActions();
    acts[1] = { type: 'pick', side: acts[1].side, hero: 700, player: 0 };
    const errs = editSaveConflicts({ blueFirst: 1, blind: false, actions: acts }, []);
    return errs.length === 1 && errs[0].includes('不符合 BP 规则');
  })());
  ok('[checks] editSave：换向后撞后续局被拦', (() => {
    const acts = validFlowActions();
    const idx = acts.findIndex((a) => a.type === 'pick' && a.side === 'red');
    acts[idx] = { ...acts[idx], hero: 800 };
    const errs = editSaveConflicts(
      { blueFirst: 2, blind: false, actions: acts },
      [{ blue1: true, draft: [{ type: 'pick', side: 'blue', hero: 800, player: 0 }] }],
    );
    return errs.length === 1 && errs[0].includes('整队锁定');
  })());
  ok('[checks] editSave：盲选局不查锁定（流程仍校验）', (() => {
    const acts = Array.from({ length: 10 }, (_, i) => (
      { type: 'pick', side: i % 2 === 0 ? 'blue' : 'red', hero: 950 + i, player: Math.floor(i / 2) }
    ));
    return editSaveConflicts(
      { blueFirst: 1, blind: true, actions: acts },
      [{ blue1: true, draft: [{ type: 'pick', side: 'blue', hero: 950, player: 0 }] }],
    ).length === 0;
  })());
  ok('[checks] editSave：盲选局不产生锁定（编辑打满BO7的前几局不被盲选阵容误拦）', (() => {
    // 第 1 局常规局（合法流程，蓝方 pick 904,907,908,917,918）；others 含第 7 局盲选，
    // 盲选蓝方复用了第 1 局的招牌英雄 904/907 —— 不应误报整队锁定冲突
    const acts = validFlowActions();
    const blueHeroes = acts.filter((a) => a.type === 'pick' && a.side === 'blue').map((a) => a.hero);
    const blind7 = { blue1: true, blind: true, draft: [
      { type: 'pick', side: 'blue', hero: blueHeroes[0], player: 0 },
      { type: 'pick', side: 'red', hero: 950, player: 0 },
      { type: 'pick', side: 'blue', hero: blueHeroes[1], player: 1 },
      { type: 'pick', side: 'red', hero: 951, player: 1 },
    ] };
    return editSaveConflicts(
      { blueFirst: 1, blind: false, actions: acts },
      [{ blue1: true, blind: false, draft: [{ type: 'pick', side: 'red', hero: 960, player: 0 }] }, blind7],
    ).length === 0;
  })());
  ok('[checks] sideUsed：盲选局的 pick 不计入锁定集合', (() => {
    const used = sideUsedFromGames([
      { blueFirst: 1, blind: false, actions: [{ type: 'pick', side: 'blue', hero: 100, player: 0 }] },
      { blueFirst: 1, blind: true, actions: [{ type: 'pick', side: 'blue', hero: 101, player: 0 }] },
    ], 1);
    return used.blue.has(100) && !used.blue.has(101);
  })());
}

/* ================= 阵容 null 语义（#7） ================= */

{
  const A = ['p1', 'p2', 'p3', 'p4', 'p5'];
  const B = ['sub', 'p2', 'p3', 'p4', 'p5'];
  const Q = ['q1', 'q2', 'q3', 'q4', 'q5'];
  ok('[roster] effRoster：null 回退系列赛阵容', effRoster(null, A) === A);
  ok('[roster] effRoster：显式阵容原样返回', effRoster(B, A) === B);
  // 历史局 null（=首发A）0号位 p1 用过 105；当前局 p1 已被 sub 换下 → 归属 p1、下标 -1、不锁任何当前选手
  const out = perspectiveGames(
    [{ blueFirst: 1, blind: false, winner: 'blue', roster1: null, roster2: null,
      actions: [{ type: 'pick', side: 'blue', hero: 105, player: 0 }] }],
    1, B, Q, A, Q,
  );
  const pick = out[0].bluePicks[0];
  ok('[roster] perspective：null局选手取自系列赛阵容（非当前局）', pick.name === 'p1' && pick.player === -1, JSON.stringify(pick));
  ok('[roster] perspective：不锁定当前局任何选手位', usedHeroesByPlayer(out).blue.every((s) => !s.has(105)));
  // 翻转映射：历史局队伍2执蓝(blueFirst=2)→红方=队伍1，其1号位 p2；当前局队伍1执蓝 → 出现在当前蓝方
  const out2 = perspectiveGames(
    [{ blueFirst: 2, blind: false, winner: 'red', roster1: null, roster2: null,
      actions: [{ type: 'pick', side: 'red', hero: 106, player: 1 }] }],
    1, A, Q, A, Q,
  );
  const pick2 = out2[0].bluePicks[0];
  ok('[roster] perspective：翻转映射+null回退（p2）', pick2.name === 'p2' && pick2.player === 1, JSON.stringify(pick2));
}

/* ================= 已用英雄分组（换人后含被换下选手） ================= */
{
  const mkGame = (roster1, hero, player) => ({
    blueFirst: 1, blind: false, winner: 'blue', roster1, roster2: ['q1', 'q2', 'q3', 'q4', 'q5'],
    actions: [{ type: 'pick', side: 'blue', hero, player }],
  });
  const A = ['p1', 'p2', 'p3', 'yisheng', 'p5'];
  const B = ['q1', 'q2', 'q3', 'q4', 'q5'];
  const cur = ['p1', 'p2', 'p3', 'tao', 'p5']; // 换人：pos4 一笙→涛
  const games = perspectiveGames([
    mkGame(A, 105, 3),    // 第1局：一笙(pos4) 用 105
    mkGame(A, 107, 0),    // 第2局：p1 用 107
    mkGame(cur, 106, 3),  // 第3局：涛(pos4) 用 106
  ], 1, cur, B, A, B);
  const groups = usedHeroGroups(games, 'blue', cur);
  ok('[used-groups] 换下选手保留、同位置组内当前选手在前', (() => {
    const g3 = groups.find((g) => g.slot === 3);
    return groups.length === 2
      && g3.rows.length === 2
      && g3.rows[0].name === 'tao' && g3.rows[0].current && g3.rows[0].heroes.has(106)
      && g3.rows[1].name === 'yisheng' && !g3.rows[1].current && g3.rows[1].heroes.has(105);
  })(), JSON.stringify(groups));
  ok('[used-groups] 无 name/slot 的模拟器历史局回退 player 下标', (() => {
    const simGames = [{ bluePicks: [{ player: 0, hero: 200 }, { player: 2, hero: 201 }] }];
    const g = usedHeroGroups(simGames, 'blue', ['s1', 's2', 's3', 's4', 's5']);
    return g.length === 2 && g[0].rows[0].name === 's1' && g[0].rows[0].current
      && g[1].rows[0].name === 's3';
  })());
}

/* ================= 保存会话竞态（B01） ================= */
{
  const mk = (sid) => ({ phase: 'done', meta: { sessionId: sid }, games: [], current: null });
  ok('[save-race] 空状态收到迟到的 SAVED 不崩且保持 null', recordingReducer(null, { type: 'SAVED', sessionId: 's1' }) === null);
  ok('[save-race] 空状态收到其他迟到 action 同样忽略', recordingReducer(null, { type: 'ACT', kind: 'ban', side: 'blue', hero: 1 }) === null);
  ok('[save-race] sessionId 不匹配的 SAVED 被忽略（保护另一录入会话的草稿不被误清）', (() => {
    const st = mk('s1');
    const out = recordingReducer(st, { type: 'SAVED', sessionId: 's2' });
    return out === st && out.phase === 'done';
  })());
  ok('[save-race] 匹配的 SAVED 置 saved（不带 sessionId 的旧调用兼容）', (() => {
    const out1 = recordingReducer(mk('s1'), { type: 'SAVED', sessionId: 's1' });
    const out2 = recordingReducer(mk('s1'), { type: 'SAVED' });
    return out1.phase === 'saved' && out2.phase === 'saved';
  })());
  ok('[save-race] @@RESET 在空状态上仍可建立新会话', (() => {
    const out = recordingReducer(null, { type: '@@RESET', recording: mk('s9') });
    return out?.meta.sessionId === 's9';
  })());
}

/* ================= 服务端载荷校验（C03，server/validate.mjs 纯函数） ================= */
{
  ok('[sv-validate] okDate：真实日历校验', okDate('2026-10-26') && okDate('2024-02-29')
    && !okDate('2026-02-31') && !okDate('') && !okDate('2026-10-26T00:00') && !okDate(20261026));
  ok('[sv-validate] validSeriesRoster：空名/空格名拒绝、trim 判重', (() => {
    const ok5 = [' 一诺 ', 'b', 'c', 'd', 'e']; // trim 后合法（首尾空格允许，落库规范化）
    return validSeriesRoster(ok5)
      && !validSeriesRoster(['', 'b', 'c', 'd', 'e'])
      && !validSeriesRoster(['  ', 'b', 'c', 'd', 'e'])
      && !validSeriesRoster(['a', 'a ', 'b', 'c', 'd'])
      && !validSeriesRoster(['a', 'b', 'c', 'd'])
      && !validSeriesRoster('invalid')
      && !validSeriesRoster([null, 'b', 'c', 'd', 'e']);
  })());
  const mkPayload = (over = {}) => ({
    eventId: 1, stage: '常规赛', date: '2026-10-26', bo: 5, team1Id: 1, team2Id: 2,
    roster1: ['a', 'b', 'c', 'd', 'e'], roster2: ['f', 'g', 'h', 'i', 'j'],
    games: [{ gameNo: 1, winner: 'blue', blue1: 1, draft: [] }],
    ...over,
  });
  ok('[sv-validate] 系列赛载荷：空名阵容被拒', validateSeriesPayload(mkPayload({ roster1: ['', 'b', 'c', 'd', 'e'] })) !== null);
  ok('[sv-validate] 系列赛载荷：逐局显式非法阵容被拒', (() => {
    const g = mkPayload().games[0];
    const bad = [
      { roster1: [] },
      { roster1: [''] },
      { roster1: ['x', 'x', 'x', 'x', 'x'] },
      { roster1: 'invalid' },
      { roster1: [123, 'b', 'c', 'd', 'e'] },
    ];
    // 每个坏 roster 都铺在"其余字段完整合法"的单局上，断言错误确实来自阵容校验
    //（第一版测试的首分支缺 winner/blue1/draft，恒先报"胜方字段不合法"短路，属假阳性——R4）
    return bad.every((over) => {
      const err = validateSeriesPayload(mkPayload({ games: [{ ...g, ...over }] }));
      return err !== null && err.includes('阵容');
    });
  })());
  ok('[sv-validate] 系列赛阵容：非字符串项被拒（防 absorbPlayers 的 n.trim 500）', (() => {
    return validateSeriesPayload(mkPayload({ roster1: [123, 'b', 'c', 'd', 'e'] })) !== null
      && !validSeriesRoster([123, 'b', 'c', 'd', 'e'])
      && validSeriesRoster([' a ', 'b', 'c', 'd', 'e']); // 合法 trim 名仍通过
  })());
  ok('[sv-validate] 系列赛载荷：逐局省略/null 合法（回退语义）、合法载荷通过', (() => {
    const g = mkPayload().games[0];
    return validateSeriesPayload(mkPayload({ games: [{ ...g, roster1: undefined, roster2: null }] })) === null
      && validateSeriesPayload(mkPayload()) === null;
  })());
}

/* ================= 轮次归属（#4） ================= */

const mkRound = (seriesId, eventId, date, note = '', stage = '常规赛') => ({
  seriesId, eventId, date, note, stage,
  blue: { teamId: 1, teamName: 'A', picks: [] }, red: { teamId: 2, teamName: 'B', picks: [] },
  winnerSide: 'blue', bo: 5,
});
{
  const all = [
    mkRound(101, 1, '2026-06-17', '第一轮'), mkRound(102, 1, '2026-07-01'),
    mkRound(103, 1, '2026-07-09', '第二轮'), mkRound(104, 1, '2026-07-20'),
    mkRound(105, 1, '2026-09-01', '', '季后赛'),
    mkRound(201, 2, '2026-03-01'), mkRound(202, 2, '2026-03-10'), // 赛事2无标记
  ];
  const keys = seriesRoundKeys(all);
  const want = { 101: 'r1', 102: 'r1', 103: 'r2', 104: 'r2', 105: 'po', 201: 'other', 202: 'other' };
  ok('[round] 区间归属正确', Object.entries(want).every(([sid, k]) => keys.get(Number(sid)) === k), JSON.stringify([...keys.entries()]));
  const filtered = all.filter((g) => g.seriesId !== 101); // 模拟筛掉标记场
  const groups = groupByRound(filtered, all);
  ok('[round] 筛掉标记场后归属不漂移', groups.get('r1').length === 1 && groups.get('r1')[0].seriesId === 102);
  ok('[round] regular 只含常规赛轮', groups.get('regular').length === 3);
  ok('[round] 跨赛事不串轮次', (() => {
    const g2 = groupByRound(all.filter((x) => x.eventId === 2), all);
    return g2.get('other').length === 2 && g2.get('r2').length === 0 && g2.get('po').length === 0;
  })());
  ok('[round] 阿拉伯数字备注「第1轮/第2轮」同样识别', (() => {
    const all2 = [mkRound(301, 1, '2026-06-17', '第1轮'), mkRound(302, 1, '2026-07-01'), mkRound(303, 1, '2026-07-09', '第2轮')];
    const keys2 = seriesRoundKeys(all2);
    return keys2.get(301) === 'r1' && keys2.get(302) === 'r1' && keys2.get(303) === 'r2';
  })());
  ok('[round] 非默认赛段按值直接分组（年度总决赛）', (() => {
    const all = [
      mkRound(401, 4, '2026-10-01', '', '擂台赛'), mkRound(402, 4, '2026-10-05', '', '突围赛'),
      mkRound(403, 4, '2026-10-10', '', '淘汰赛'), mkRound(404, 4, '2026-10-12', '', '擂台赛'),
      mkRound(101, 1, '2026-06-17', '第一轮'), mkRound(105, 1, '2026-09-01', '', '季后赛'),
    ];
    const keys = seriesRoundKeys(all);
    return keys.get(401) === '擂台赛' && keys.get(402) === '突围赛' && keys.get(403) === '淘汰赛' && keys.get(404) === '擂台赛'
      && keys.get(101) === 'r1' && keys.get(105) === 'po'; // 常规赛事的轮次归属不受影响
  })());
  ok('[round] customStageDefs 排序（同日按赛制顺序）+ groupByRound 动态组', (() => {
    // 三场系列赛同日（年度总决赛常见），固有赛制顺序擂台→突围→淘汰优先于日期/字典序
    const all = [
      mkRound(403, 4, '2026-10-02', '', '淘汰赛'), mkRound(401, 4, '2026-10-02', '', '擂台赛'),
      mkRound(402, 4, '2026-10-02', '', '突围赛'), mkRound(101, 1, '2026-06-17', '第一轮'),
    ];
    const defs = roundDefs(all);
    const customs = customStageDefs(all);
    const groups = groupByRound(all, all);
    return customs.map((d) => d.key).join() === '擂台赛,突围赛,淘汰赛'
      && defs.some((d) => d.key === '擂台赛' && d.custom)
      && defs[defs.length - 1].key === 'other' // 未标注轮次恒最后
      && groups.get('擂台赛').length === 1 && groups.get('淘汰赛').length === 1
      && groups.get('regular').length === 1;
  })());
}

/* ================= 组合出现率变化（combo/trioShiftRows） ================= */
{
  const cp = (key, a, b, picks) => [key, { heroA: a, heroB: b, pair: 'x-y', picks, wins: 0 }];
  const tp = (key, heroes, picks) => [key, { heroes, picks, wins: 0 }];
  const pairA = new Map([cp('1|2', 1, 2, 2), cp('3|4', 3, 4, 5)]);
  const pairB = new Map([cp('1|2', 1, 2, 6), cp('3|4', 3, 4, 1)]);
  const pr = comboShiftRows(pairA, 10, pairB, 20);
  ok('[combo-shift] 两英雄组合变化：两侧各≥2、差值排序', pr.length === 1 && pr[0].key === '1|2' && pr[0].rateA === 20 && pr[0].rateB === 30 && pr[0].diff === 10, JSON.stringify(pr));
  const trioA = new Map([tp('1|2|3', [1, 2, 3], 2), tp('4|5|6', [4, 5, 6], 5)]);
  const trioB = new Map([tp('1|2|3', [1, 2, 3], 6), tp('4|5|6', [4, 5, 6], 1), tp('7|8|9', [7, 8, 9], 3)]);
  const tr = trioShiftRows(trioA, 10, trioB, 20);
  ok('[trio-shift] 三英雄组合变化：单侧不足/缺失被排除', tr.length === 1 && tr[0].key === '1|2|3' && tr[0].heroes.join() === '1,2,3' && tr[0].diff === 10, JSON.stringify(tr));
}

/* ================= 对位克制（heroRivalStats） ================= */
{
  const gameOf = (blueHeroes, redHeroes, blueWins) => ({
    winnerSide: blueWins ? 'blue' : 'red',
    blue: { teamId: 1, teamName: 'A', picks: blueHeroes.map((hero, playerIdx) => ({ hero, playerIdx })) },
    red: { teamId: 2, teamName: 'B', picks: redHeroes.map((hero, playerIdx) => ({ hero, playerIdx })) },
  });
  const games = [
    gameOf([100, 101, 102, 103, 104], [200, 201, 202, 203, 204], true),  // 100 蓝方胜，对面 200-204
    gameOf([100, 101, 105, 106, 107], [200, 205, 206, 207, 208], false), // 100 蓝方负，对面含 200
    gameOf([110, 111, 112, 113, 114], [100, 120, 121, 122, 123], true), // 100 红方负（蓝胜）→ 对面=蓝方 110-114
    { ...gameOf([100, 100], [300, 300], true), blind: true },            // 盲选局不计
  ];
  const r = heroRivalStats(games, 100);
  ok('[rival] 出场与胜负（蓝红两侧聚合，盲选局不计）', r.picks === 3 && r.wins === 1);
  const h200 = r.heroMap.get(200), h110 = r.heroMap.get(110);
  ok('[rival] 对方英雄：红蓝两向都统计', h200.games === 2 && h200.wins === 1 && h200.losses === 1
    && h110.games === 1 && h110.losses === 1 && h110.wins === 0);
  const c1 = r.comboMap.get('200|201'), c2 = r.comboMap.get('110|111');
  ok('[rival] 组合键 lo|hi 归一 + 胜负独立', c1.games === 1 && c1.wins === 1 && c1.losses === 0
    && c2.games === 1 && c2.wins === 0 && c2.losses === 1);
  ok('[rival] 组合数量 = 每局对方 C(5,2)=10', r.comboMap.size === 30, String(r.comboMap.size));
  ok('[rival] 未出场英雄返回空', heroRivalStats(games, 999).picks === 0 && heroRivalStats(games, 999).heroMap.size === 0);
}

/* ================= 英雄月度热度走势（heroTrendRows） ================= */
{
  const gameOf = (date, bluePicks, redPicks, blueBans = [], blueWins = true) => ({
    date, winnerSide: blueWins ? 'blue' : 'red',
    blue: { teamId: 1, teamName: 'A', picks: bluePicks.map((hero, playerIdx) => ({ hero, playerIdx })), bans: blueBans },
    red: { teamId: 2, teamName: 'B', picks: redPicks.map((hero, playerIdx) => ({ hero, playerIdx })), bans: [] },
  });
  const games = [
    gameOf('2026-07-02', [2, 3, 4, 5, 6], [10, 11, 12, 13, 14], [100]),   // 7 月：100 被 ban，0 出场
    gameOf('2026-06-01', [100, 2, 3, 4, 5], [10, 11, 12, 13, 14]),        // 6 月：100 蓝方胜
    gameOf('2026-06-15', [10, 2, 3, 4, 5], [100, 11, 12, 13, 14]),        // 6 月：100 红方、蓝方胜（100 负）
    gameOf('2026-08-01', [2, 3, 4, 5, 6], [10, 11, 12, 13, 14]),           // 8 月：100 零出场零 ban
  ];
  const rows = heroTrendRows(games, 100);
  ok('[trend] 月份升序（乱序输入）', rows.map((r) => r.month).join() === '2026-06,2026-07,2026-08', JSON.stringify(rows.map((r) => r.month)));
  const jun = rows[0], jul = rows[1], aug = rows[2];
  ok('[trend] 月内聚合与分母 2×局数', jun.games === 2 && jun.picks === 2 && jun.pickWins === 1
    && jun.pickRate === 50 && jun.winRate === 50 && jun.bpRate === 50);
  ok('[trend] ban 计入 BP 率、零出场月份为 0', jul.bans === 1 && jul.banRate === 50 && jul.bpRate === 50
    && aug.picks === 0 && aug.bpRate === 0);
  ok('[trend] 未出场英雄返回空数组', heroTrendRows(games, 999).length === 3 && heroTrendRows(games, 999)[0].picks === 0);
}

/* ================= 英雄统计：蓝红方选用与胜场（heroStats） ================= */
{
  const gameOf = (blueHeroes, redHeroes, blueWins) => ({
    winnerSide: blueWins ? 'blue' : 'red',
    blue: { teamId: 1, teamName: 'A', bans: [], picks: blueHeroes.map((hero, i) => ({ hero, playerIdx: i, floor: 1 })) },
    red: { teamId: 2, teamName: 'B', bans: [], picks: redHeroes.map((hero, i) => ({ hero, playerIdx: i, floor: 1 })) },
  });
  const games = [
    gameOf([100, 101, 102, 103, 104], [200, 201, 202, 203, 204], true),  // 100 蓝方胜
    gameOf([105, 106, 107, 108, 109], [100, 205, 206, 207, 208], false), // 100 红方、红胜（blueWins=false）
    { ...gameOf([100], [100], true), blind: true },                      // 盲选：双方同选 100，蓝胜（红侧同选但负）
  ];
  const s = heroStats(games).get(100);
  ok('[hstats] 蓝红方选用与各自胜场（盲选双选两侧各计一次）',
    s.picks === 4 && s.pickWins === 3
      && s.bluePicks === 2 && s.bluePickWins === 2
      && s.redPicks === 2 && s.redPickWins === 1,
    JSON.stringify(s));
}

/* ================= 自定义对位查询（matchupStats） ================= */
{
  const gameOf = (bluePicks, redPicks, blueWins = true, blind = false) => ({
    winnerSide: blueWins ? 'blue' : 'red', blind,
    blue: { picks: bluePicks.map((hero, i) => ({ hero, playerIdx: i, floor: 1 })) },
    red: { picks: redPicks.map((hero, i) => ({ hero, playerIdx: i, floor: 1 })) },
  });
  const games = [
    gameOf([100, 101, 102, 103, 104], [200, 201, 202, 203, 204], true),        // 100 蓝方 vs 200+201 → 胜
    gameOf([105, 100, 106, 107, 108], [200, 201, 205, 206, 207], false),       // 100 蓝方 vs 200+201 → 负
    gameOf([200, 201, 100, 300, 301], [400, 401, 402, 403, 404], true),        // 100 与 200+201 同侧 → 不计
    gameOf([100, 500, 501, 502, 503], [200, 504, 505, 506, 507], true),        // 对方只有 200 无 201 → 不计
    gameOf([100, 101, 102, 103, 104], [200, 201, 202, 203, 204], true, true),  // 盲选局 → 不计
    gameOf([600, 200, 201, 202, 203], [100, 601, 602, 603, 604], false),       // 100 红方 vs 对侧 200+201 → 胜
  ];
  const r = matchupStats(games, [100], [200, 201]);
  ok('[matchup] 己方单英雄 vs 对方组合（对立侧才计；同侧/半组合/盲选不计）',
    r.games === 3 && r.wins === 2 && r.losses === 1 && r.winRate === 66.7, JSON.stringify(r));
  const r2 = matchupStats(games, [100, 105], [200, 201]);
  ok('[matchup] 己方组合需同场出场', r2.games === 1 && r2.wins === 0 && r2.losses === 1, JSON.stringify(r2));
  ok('[matchup] 零样本返回 0 场、重复英雄去重', matchupStats(games, [999], [200]).games === 0
    && matchupStats(games, [100, 100], [200, 201]).games === 3);
}

/* ================= 英雄近期比赛日志（heroGameLog） ================= */
{
  // 与 flattenGames 产物同构的最小局记录（heroGameLog 只读这些字段）
  const gameOf = (key, date, seriesId, gameNo, { bluePicks, redPicks, blueBans = [], redBans = [], blueWins = true, blind = false } = {}) => ({
    key, date, seriesId, gameNo, blind, event: 'E', stage: '常规赛',
    winnerSide: blueWins ? 'blue' : 'red',
    blue: {
      teamId: 1, teamName: '队A', short: 'A', bans: blueBans,
      picks: bluePicks.map(([hero, player, floor, pIdx], i) => ({ hero, player, floor, playerIdx: pIdx ?? i })),
    },
    red: {
      teamId: 2, teamName: '队B', short: 'B', bans: redBans,
      picks: redPicks.map(([hero, player, floor, pIdx], i) => ({ hero, player, floor, playerIdx: pIdx ?? i })),
    },
  });
  const games = [
    gameOf('s1-1', '2026-10-01', 1, 1, { bluePicks: [[100, '甲', 1]], redPicks: [[200, '乙', 2]] }),
    gameOf('s1-2', '2026-10-01', 1, 2, { bluePicks: [[100, '甲', 3]], redPicks: [[201, '丙', 1]], blueWins: false }),
    // 选人手序与位置错开：100 于 2 手选出但打位置 0，验证阵容按位置排序；蓝方 Ban 含空禁
    gameOf('s2-1', '2026-10-05', 2, 1, {
      bluePicks: [[202, '丁', 1, 2], [203, '戊', 2, 1], [204, '己', 3, 3]],
      redPicks: [[100, '甲', 1, 0], [205, '庚', 2, 1], [206, '辛', 3, 2]],
      blueBans: [300, null, 301], redBans: [302],
    }),
    gameOf('s3-1', '2026-10-03', 3, 7, { bluePicks: [[100, '戊', 1]], redPicks: [[100, '己', 1]], blueWins: true, blind: true }),
  ];
  const rows = heroGameLog(games, 100);
  ok('[hlog] 按日期新→旧、同系列赛内局号大→小',
    rows.map((r) => r.key).join() === 's2-1-red,s3-1-blue,s3-1-red,s1-2-blue,s1-1-blue', rows.map((r) => r.key).join());
  ok('[hlog] 胜负随选用方：红方选用该局蓝胜=负',
    rows[0].win === false && rows[1].win === true && rows[2].win === false && rows[4].win === true,
    rows.map((r) => r.win).join());
  ok('[hlog] 盲选局双方同选产生两条、key 不冲突', rows.filter((r) => r.key.startsWith('s3-1')).length === 2
    && rows[1].side === 'blue' && rows[1].player === '戊' && rows[2].side === 'red' && rows[2].player === '己');
  ok('[hlog] 敌我阵容按位置（playerIdx）排序，与选人手序无关；带选手名',
    rows[0].teamPicks.map((p) => p.hero).join() === '100,205,206' && rows[0].teamPicks[0].player === '甲'
      && rows[0].oppPicks.map((p) => p.hero).join() === '203,202,204',
    `${rows[0].teamPicks.map((p) => p.hero)} vs ${rows[0].oppPicks.map((p) => p.hero)}`);
  ok('[hlog] 双方 Ban 列表（空禁 null 原样保留）',
    rows[0].oppBans.join() === '300,,301' && rows[0].teamBans.join() === '302',
    `${rows[0].teamBans} / ${rows[0].oppBans}`);
  ok('[hlog] 对手/楼层/队伍字段映射', rows[3].oppShort === 'B' && rows[3].floor === 3 && rows[3].teamShort === 'A' && rows[3].side === 'blue');
  ok('[hlog] 未出场英雄返回空数组', heroGameLog(games, 999).length === 0);
}

/* ================= 楼层变化（floorShiftRows） ================= */
{
  const mkS = (picks, floors) => ({ heroId: 0, picks, pickWins: 0, bans: 0, floors });
  const A = new Map([[1, mkS(4, [0, 0, 0, 1, 3])], [2, mkS(5, [5, 0, 0, 0, 0])], [3, mkS(1, [1, 0, 0, 0, 0])]]);
  const B = new Map([[1, mkS(4, [3, 1, 0, 0, 0])], [2, mkS(4, [0, 0, 1, 1, 2])], [4, mkS(3, [1, 1, 1, 0, 0])]]);
  const rows = floorShiftRows(A, B);
  ok('[floor] 平均楼层变化：前移英雄排前、样本不足/单侧英雄排除', (() => {
    const [r1, r2] = rows;
    return rows.length === 2
      && r1.heroId === 1 && r1.avgA === 4.8 && r1.avgB === 1.3 && r1.diff === -3.5
      && r2.heroId === 2 && r2.avgA === 1 && r2.avgB === 4.3 && r2.diff === 3.3;
  })(), JSON.stringify(rows));
}

/* ================= 大场胜负门槛（#9） ================= */

{
  const game = (seriesId, bo, winnerIsTeam1) => ({
    seriesId, bo, note: '', stage: '常规赛', eventId: 1, date: '2026-07-01',
    winnerSide: winnerIsTeam1 ? 'blue' : 'red',
    blue: { teamId: 1, teamName: 'A', picks: [] }, red: { teamId: 2, teamName: 'B', picks: [] },
  });
  const games = [
    ...Array.from({ length: 2 }, () => game(1, 5, true)), game(1, 5, false),  // BO5 2:1 → 未分
    ...Array.from({ length: 3 }, () => game(2, 5, true)), game(2, 5, false),  // BO5 3:1 → 胜
    game(3, 3, true), game(3, 3, false),                                       // BO3 1:1 → 未分
    ...Array.from({ length: 4 }, () => game(4, 7, true)),
    ...Array.from({ length: 3 }, () => game(4, 7, false)),                     // BO7 4:3 → 胜
    game(5, 3, false), game(5, 3, false),                                      // BO3 0:2 → 负
  ];
  const st = new Map(allTeamStats(games));
  const t1 = st.get(1), t2 = st.get(2);
  ok('[series] t1：2胜1负2未分', t1.seriesWins === 2 && t1.seriesLosses === 1 && t1.seriesDraws === 2,
    `${t1.seriesWins}/${t1.seriesLosses}/${t1.seriesDraws}`);
  ok('[series] t2：1胜2负2未分', t2.seriesWins === 1 && t2.seriesLosses === 2 && t2.seriesDraws === 2,
    `${t2.seriesWins}/${t2.seriesLosses}/${t2.seriesDraws}`);
  ok('[series] BO5 2:1 领先不算胜', t1.seriesDraws === 2);
}

/* ================= 战队两位置组合按位置分列（#5） ================= */

{
  const gameOf = (heroes, won) => ({
    winnerSide: won ? 'blue' : 'red',
    blue: { teamId: 1, teamName: 'A', picks: heroes.map((hero, playerIdx) => ({ hero, playerIdx })) },
    red: { teamId: 2, teamName: 'B', picks: [] },
  });
  // 同一英雄对(100,101)两次出场：一次打 0-1（上野），一次打 2-4（中辅）→ 应分开两行
  const games = [
    gameOf([100, 101, 102, 103, 104], true),   // 100@0 101@1 → 100|101@0-1
    gameOf([105, 106, 100, 107, 101], false),  // 100@2 101@4 → 100|101@2-4
  ];
  const map = comboStats(games, 1);
  const e1 = map.get('100|101@0-1');
  const e2 = map.get('100|101@2-4');
  ok('[combo] 同英雄对不同位置分开两行', !!e1 && !!e2 && e1 !== e2, JSON.stringify([...map.keys()]));
  ok('[combo] 各行胜率独立（1胜0胜）', e1.picks === 1 && e1.wins === 1 && e2.picks === 1 && e2.wins === 0,
    JSON.stringify({ e1, e2 }));
  ok('[combo] 每局产生10个位置对条目', map.size === 20, String(map.size));
}

/* ================= BO1 赛制（单局定胜负，局内流程与常规局相同） ================= */
{
  ok('[bo1] winsNeeded：BO1 一胜收官、其余不变', winsNeeded(1) === 1
    && winsNeeded(3) === 2 && winsNeeded(5) === 3 && winsNeeded(7) === 4);
  ok('[bo1] BO1 第 1 局为普通常规局（非盲选，巅峰对决仍仅 BO7 第 7 局）',
    !isBlindDecider(1, 1) && !isBlindDecider(3, 3) && !isBlindDecider(5, 5) && isBlindDecider(7, 7));
}

/* ================= 大名单变动 / 选手履历 / 新建录入预填 ================= */
{
  const row = (eventId, teamId, players, name = '队' + teamId) =>
    ({ eventId, event: '赛事' + eventId, teamId, team: { id: teamId, name }, players });
  const rosters = [
    row(1, 1, ['回归', '跨届', '早已离开']),
    row(1, 2, ['缺席队员']),
    row(2, 1, ['留队', '离开', '待定', '不变', '改位置', '替补甲', '替补乙'], '旧名'),
    row(2, 3, ['回归', '重名']),
    row(3, 1, ['留队', '回归', '新人', '不变', '重名', '替补乙', '替补甲', '改位置']),
    row(3, 4, ['跨届', '离开', '重名']),
  ];
  const events = rosterEvents(rosters, [
    { id: 2, eventId: 2, event: '赛事2', date: '2026-11-01' },
    { id: 1, eventId: 1, event: '赛事1', date: '2026-11-01' },
  ]);
  const changes = rosterChanges(rosters, events, 3);
  const change = (name) => changes.find((r) => r.name === name);
  ok('[roster] 未开赛的新赛事优先，有比赛按末场日期和系列赛 id 排序', events.map((e) => e.id).join() === '3,2,1');
  ok('[roster] 缺席一届仍能找到最近一次登记，原队未登记也能识别转入',
    change('跨届').before[0].eventId === 1 && change('跨届').kind === 'move');
  const returning = change('回归');
  ok('[roster] 转会按最近登记的战队指向本届战队，同时保留前后位置',
    returning.kind === 'move' && returning.before[0].teamId === 3 && returning.after[0].teamId === 1
      && returning.before[0].position === '对抗路' && returning.after[0].position === '打野');
  ok('[roster] 转出与转入只计一次，不能同时报待定',
    changes.filter((r) => r.name === '离开').length === 1 && change('离开').kind === 'move');
  ok('[roster] 首次登记与去向待定分开；原队未交名单、早已离队时不报待定',
    change('新人').kind === 'first' && change('待定').kind === 'pending'
      && !change('缺席队员') && !change('早已离开'));
  ok('[roster] 首次登记保留本届战队和位置', change('新人').after[0].teamId === 1 && change('新人').after[0].position === '中路');
  ok('[roster] 战队更名、替补调序和同队首发转替补均不计人员变动',
    !change('留队') && !change('替补甲') && !change('改位置'));
  ok('[roster] 同名跨队不猜转会方向', change('重名').kind === 'conflict' && change('重名').after.length === 2);
  ok('[roster] 回看历史不引用未来名单',
    rosterChanges(rosters, events, 1).every((r) => r.kind === 'first'));
  const careers = playerCareers(rosters, [], events);
  ok('[career] 未上场新队保留 0 局，缺失当前登记不沿用旧队',
    careers.get('跨届').history[0].picks === 0 && careers.get('跨届').current[0].teamId === 4
      && !careers.get('待定').current.length && careers.get('重名').current.length === 2);
}
{
  const a = { id: 1, name: '甲队' }, b = { id: 2, name: '乙队' };
  const base = ['上', '野', '中', '射', '辅'];
  const changed = ['替补', ...base.slice(1)];
  const newer = ['新上', '新野', '中', '射', '辅'];
  const opp = ['一', '二', '三', '四', '五'];
  const game = (no, lineup) => ({
    id: no, gameNo: no, blue1: false, winner: no === 2 ? 'red' : 'blue',
    roster2: lineup, draft: validFlowActions(),
  });
  const s = {
    id: 5, date: '2026-10-12', eventId: 1, event: '旧赛事', team1: b, team2: a,
    roster1: opp, roster2: base, games: [game(1, null), game(2, changed)],
  };
  const reset = { ...s, id: 6, games: [...s.games, game(3, null)] };
  const next = {
    ...s, eventId: 2, event: '新赛事', date: '2027-01-10', id: 7,
    roster1: ['上', ...opp.slice(1)], roster2: newer, games: [game(1, null)],
  };
  const suggest = (matches, eventId = 1, list = newer) => lineupSuggestion(matches, eventId, a.id, list);
  ok('[lineup] 本赛事优先，队伍 2 末局换人按显式阵容',
    suggest([next, s]).roster.join() === changed.join() && suggest([next, s]).last.sameEvent);
  ok('[lineup] 同日后录入优先，末局 null 回退系列赛',
    suggest([s, reset]).roster.join() === base.join());
  const auto = suggest([s], 2);
  ok('[lineup] 新赛事按大名单预填，保留手动历史来源', auto.roster.join() === newer.join()
    && auto.source === 'roster' && !auto.last.sameEvent && auto.last.roster.join() === changed.join());
  ok('[lineup] 名单不足五人只补空，加载前不跨赛事自动带人',
    suggest([s], 2, ['新上']).roster.join() === '新上,,,,' && suggest([s], 2, null).roster.every((p) => !p));
  ok('[lineup] 提醒名单外选手，忽略留白和已登记的替补',
    outsideRoster([' 上 ', '', '替补', '辅', '上'], [...newer, '替补']).join() === '上');
  const games = flattenGames([s, next]);
  const rosters = [{ eventId: 2, event: '新赛事', teamId: b.id, team: b, players: ['上', '新替补'] }];
  const careers = playerCareers(rosters, games, rosterEvents(rosters, games));
  const history = careers.get('上').history;
  ok('[career] 换队按真实蓝红和逐局阵容拆分胜负，旧名单缺失仍有战绩',
    history.length === 2 && history[0].teamId === 2 && history[0].picks === 1 && history[0].wins === 0
      && history[1].teamId === 1 && history[1].picks === 1 && history[1].wins === 1
      && careers.get('替补').history[0].wins === 0);
  const stats = allPlayerStats(games, ['新替补', '上']);
  ok('[career] 登记不增加出场或胜场，跨队昵称聚合保持原口径',
    !stats.get('新替补').picks && stats.get('上').picks === 2 && stats.get('上').wins === 1);
}

/* ================= 英雄搜索（heroMatch：只做子串匹配，无子序列） ================= */

{
  const H = {
    sikongzhen: { id: 1, name: '司空震', py: 'sikongzhen skz' },
    guanyu: { id: 2, name: '关羽', py: 'guanyu gy' },
    donghuangtaiyi: { id: 3, name: '东皇太一', py: 'donghuangtaiyi dhty' },
    luban: { id: 5, name: '鲁班大师', py: 'lubandashi lbds' },
  };
  const m = (q) => Object.values(H).filter((h) => heroMatch(h, q)).map((h) => h.name);
  ok('[search] 2字符首字母精确：gy→关羽', m('gy').includes('关羽') && m('gy').length === 1, m('gy').join(','));
  ok('[search] 首字母前缀子串：sk→司空震（命中首字母词 skz）', m('sk').includes('司空震'));
  ok('[search] 首字母全拼：lbds→鲁班大师', m('lbds').includes('鲁班大师'));
  ok('[search] 全拼子串：guanyu→关羽', m('guanyu').includes('关羽'));
  ok('[search] 名称子串：司空→司空震', m('司空').includes('司空震'));
  ok('[search] 不做子序列：skzh 不命中司空震', !m('skzh').includes('司空震'), m('skzh').join(','));
  ok('[search] 不做子序列：sz 不命中司空震', !m('sz').includes('司空震'));
  ok('[search] 空查询恒命中、null hero 不命中', heroMatch(H.guanyu, '  ') === true && heroMatch(null, 'gy') === false);
  // 生成数据回归：多音字人工修正表（refresh-heroes.mjs 的 PY_FIX）重生成后不被丢失
  const heroesJson = JSON.parse(fs.readFileSync(new URL('../src/data/heroes.json', import.meta.url), 'utf8'));
  for (const [id, name, role, lane, full, initials] of [
    [646, '刀锋宝贝', '刺客', '打野', 'daofengbaobei', 'dfbb'],
    [160, '伏鹤', '战士', '对抗路', 'fuhe', 'fh'],
  ]) {
    const matches = heroesJson.filter((h) => h.id === id || h.name === name);
    const h = matches[0];
    ok(`[heroes] ${name} 编号和名称唯一，职业${role}，主分路${lane}`,
      matches.length === 1 && h.id === id && h.name === name && h.roles[0] === role && h.lanes[0] === lane);
    ok(`[search] ${name} 名称、全拼和首字母均可检索`,
      [name, full, initials].every((q) => heroMatch(h, q)));
  }
  const gbwc = heroesJson.find((h) => h.name === '宫本武藏');
  ok('[search] 宫本武藏 py=zàng 读音（PY_FIX 修正保留）',
    !!gbwc && gbwc.py.includes('gongbenwuzang') && !gbwc.py.includes('cang'), gbwc?.py);
  const liushan = heroesJson.find((h) => h.name === '刘禅');
  ok('[search] 刘禅 py=shàn 读音（PY_FIX 修正保留）',
    !!liushan && liushan.py.includes('liushan') && !liushan.py.includes('chan'), liushan?.py);
}

console.log(failed === 0 ? `\n全部通过（${count} 项）` : `\n${failed}/${count} 项失败`);
process.exit(failed === 0 ? 0 : 1);
