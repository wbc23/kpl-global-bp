import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useEscape } from '../app.js';
import { api } from '../api.js';
import { playerCareers, rosterEvents } from '../rosters.js';
import HeroAvatar from '../components/HeroAvatar.jsx';
import { heroMatch } from '../data/heroSearch.js';
import { LANE_BADGES, DEFAULT_STAGES, CUSTOM_STAGE_ORDER } from '../data/constants.js';
import {
  flattenGames, filterGames, heroStats, heroGameLog, matchupStats, teamStats, comboStats,
  overviewStats, PAIR_DEFS, pct,
  heroCounterScene, heroCounteredByScene, comboCounterScene, heroRivalStats, heroTrendRows,
  TRIO_DEFS, trioComboStats,
  globalComboStats, globalTrioStats, globalFiveStats,
  heroShiftRows, comboShiftRows, trioShiftRows, floorShiftRows,
  groupByRound, roundDefs,
  allPlayerStats, allTeamStats, afterLossSideStats,
} from '../analysis/compute.js';

const TABS = [
  { key: 'overview', label: '总览' },
  { key: 'hero', label: '英雄分析' },
  { key: 'team', label: '战队分析' },
  { key: 'player', label: '选手分析' },
  { key: 'event', label: '赛事分析' },
];

export default function AnalysisPage({ heroesById }) {
  const [seriesList, setSeriesList] = useState(null);
  const [rosters, setRosters] = useState([]);
  const [rosterLoading, setRosterLoading] = useState(false);
  const [rosterError, setRosterError] = useState(false);
  const loadId = useRef(0);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('overview');
  const [filters, setFilters] = useState({ eventId: '', stage: '', dateFrom: '', dateTo: '', teamId: '' });

  const load = async () => {
    const id = ++loadId.current;
    try {
      const series = await api.series();
      if (id !== loadId.current) return;
      setSeriesList(series);
      setError('');
    } catch (e) {
      if (id === loadId.current) setError(`数据服务不可达：${e.message}`);
    }
  };
  useEffect(() => { load(); return () => { loadId.current++; }; }, []);
  // 参赛名单的慢请求不阻塞对局分析。列表刷新时丢弃旧请求，失败仍可查实际出场。
  useEffect(() => {
    if (!seriesList) return;
    let alive = true;
    setRosterLoading(true);
    setRosterError(false);
    api.participatingRosters()
      .then((rows) => { if (alive) setRosters(rows); })
      .catch(() => { if (alive) { setRosters([]); setRosterError(true); } })
      .finally(() => { if (alive) setRosterLoading(false); });
    return () => { alive = false; };
  }, [seriesList]);

  const allGames = useMemo(() => (seriesList ? flattenGames(seriesList) : []), [seriesList]);
  const games = useMemo(() => filterGames(allGames, filters), [allGames, filters]);

  // 打开页面默认筛选"当前赛事"（最近有录入的赛事）：seriesList 加载后一次性设定，
  // 之后用户切到"全部"或其它赛事不再干预
  const [autoEventSet, setAutoEventSet] = useState(false);
  useEffect(() => {
    if (!autoEventSet && seriesList) {
      setAutoEventSet(true);
      if (seriesList.length) {
        const s = [...seriesList].sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id)[0];
        setFilters((f) => (f.eventId === '' ? { ...f, eventId: String(s.eventId) } : f));
      }
    }
  }, [seriesList, autoEventSet]);

  const distinct = (arr) => [...new Set(arr)].sort();
  const events = useMemo(() => rosterEvents(rosters, allGames), [rosters, allGames]);
  const eventOptions = events.filter((e) => e.date || tab === 'player' || String(e.id) === filters.eventId)
    .sort((a, b) => a.name.localeCompare(b.name, 'zh'));
  const stageOptions = distinct(allGames.map((g) => g.stage));
  const teamOptions = useMemo(() => {
    const m = new Map();
    for (const g of allGames) {
      m.set(g.blue.teamId, g.blue.teamName);
      m.set(g.red.teamId, g.red.teamName);
    }
    for (const r of rosters) {
      if (tab === 'player' || String(r.teamId) === filters.teamId) m.set(r.teamId, r.team.name);
    }
    return [...m.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'zh'));
  }, [allGames, rosters, tab, filters.teamId]);

  const seriesCount = useMemo(
    () => new Set(games.map((g) => g.seriesId)).size,
    [games]
  );

  const setF = (k) => (e) => setFilters((f) => ({ ...f, [k]: e.target.value }));

  return (
    <div className="page">
      <div className="page-head">
        <h2>数据分析</h2>
        <button className="btn btn-ghost btn-sm" onClick={load}>刷新数据</button>
      </div>
      {error && <div className="error-banner">{error}</div>}
      {rosterError && (tab === 'player' || !allGames.length) && (
        <div className="error-banner">大名单加载失败，仅显示实际出场记录。请点击「刷新数据」重试。</div>
      )}

      {seriesList && !allGames.length && !rosters.length && !error && !rosterLoading && (
        <div className="panel empty-hint">
          暂无比赛数据。先到「比赛录入」录入几场系列赛，这里会自动生成英雄/战队/选手/组合分析。
        </div>
      )}

      {(allGames.length > 0 || rosters.length > 0) && (
        <>
          <div className="panel filter-bar">
            <div className="filter-inline">
              <span className="filter-label">赛事</span>
              <select value={filters.eventId} onChange={setF('eventId')}>
                <option value="">全部</option>
                {filters.eventId && !eventOptions.some((e) => String(e.id) === filters.eventId)
                  && <option value={filters.eventId}>所选赛事暂无数据</option>}
                {eventOptions.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
              </select>
              <span className="filter-label">赛段</span>
              <select value={filters.stage} onChange={setF('stage')}>
                <option value="">全部</option>
                {stageOptions.map((s) => <option key={s}>{s}</option>)}
              </select>
              <span className="filter-label">日期</span>
              <input type="date" value={filters.dateFrom} onChange={setF('dateFrom')} />
              <span className="filter-label">至</span>
              <input type="date" value={filters.dateTo} onChange={setF('dateTo')} />
              <span className="filter-label">战队</span>
              <select value={filters.teamId} onChange={setF('teamId')}>
                <option value="">全部</option>
                {filters.teamId && !teamOptions.some((t) => String(t.id) === filters.teamId)
                  && <option value={filters.teamId}>所选战队暂无数据</option>}
                {teamOptions.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
              <button className="btn btn-ghost btn-sm" onClick={() => setFilters({ eventId: '', stage: '', dateFrom: '', dateTo: '', teamId: '' })}>清除</button>
            </div>
            <div className="sample-meta">当前样本：{seriesCount} 场系列赛 · {games.length} 局比赛</div>
          </div>

          <div className="tab-bar">
            {TABS.map((t) => (
              <button key={t.key} className={`tab ${tab === t.key ? 'on' : ''}`} onClick={() => setTab(t.key)}>{t.label}</button>
            ))}
          </div>

          {tab === 'overview' && <OverviewTab games={games} seriesCount={seriesCount} heroesById={heroesById} />}
          {tab === 'hero' && <HeroTab games={games} heroesById={heroesById} />}
          {tab === 'team' && <TeamTab games={games} teams={teamOptions} heroesById={heroesById} />}
          {tab === 'player' && <PlayerTab games={games} allGames={allGames} rosters={rosters} events={events}
            filters={filters} rosterError={rosterError} rosterLoading={rosterLoading} heroesById={heroesById} />}
          {tab === 'event' && <EventTab games={games} allGames={allGames} heroesById={heroesById} />}
        </>
      )}
      <BackToTop />
    </div>
  );
}

/* ================= 通用小组件 ================= */

function HeroName({ heroesById, id, size = 28, onOpen }) {
  const h = heroesById[id];
  const cell = (
    <span className="hero-name-cell">
      <HeroAvatar hero={h} size={size} />
      <span>{h?.name ?? `#${id}`}</span>
    </span>
  );
  // 传入 onOpen 时整块（头像+名字）可点开该英雄的近期比赛详情弹窗（目前用于英雄分析主表）
  return onOpen ? (
    <button type="button" className="hero-name-btn" title="查看近期比赛详情" onClick={() => onOpen(id)}>
      {cell}
    </button>
  ) : cell;
}

function WrBar({ value }) {
  const cls = value >= 60 ? 'good' : value >= 45 ? 'mid' : 'bad';
  return (
    <span className="wr-cell">
      <span className="wr-num">{value}%</span>
      <span className="wr-bar"><span className={`fill ${cls}`} style={{ width: `${Math.min(value, 100)}%` }} /></span>
    </span>
  );
}

function Th({ sort, sortKey, setSort, children, className = '', title = '' }) {
  const on = () => setSort({ key: sortKey, dir: sort.key === sortKey && sort.dir === 'desc' ? 'asc' : 'desc' });
  const arrow = sort.key === sortKey ? (sort.dir === 'desc' ? ' ▾' : ' ▴') : '';
  return <th className={`sortable ${className}`} onClick={on} title={title}>{children}{arrow}</th>;
}

function useSort(defaultKey, defaultDir = 'desc') {
  const [sort, setSort] = useState({ key: defaultKey, dir: defaultDir });
  // useCallback 稳定引用：否则每次渲染 apply 都是新函数，依赖它的排序 useMemo 会在
  // 任何按键（如搜索框输入）时把几百行数据重新排序一遍，造成卡顿
  const apply = useCallback((rows, keyFn) => {
    const dir = sort.dir === 'desc' ? -1 : 1;
    return [...rows].sort((a, b) => (keyFn(a) > keyFn(b) ? dir : keyFn(a) < keyFn(b) ? -dir : 0));
  }, [sort]);
  return { sort, setSort, apply };
}

/** 区块折叠状态持久化：key 由标题派生（数字归一为 #，数据增减不影响），默认展开 */
const COLLAPSE_STORE = 'kpl-analysis-collapse';
const foldKeyOf = (title) => String(title).replace(/\d+/g, '#').slice(0, 60);

/** 回到顶部悬浮按钮：下滚超过一屏后出现。
 *  scroll 事件 + 轮询双保险：部分内嵌浏览器的程序化滚动不派发 scroll 事件 */
function BackToTop() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const check = () => setShow(window.scrollY > window.innerHeight * 0.8);
    window.addEventListener('scroll', check, { passive: true });
    const timer = setInterval(check, 400);
    return () => { window.removeEventListener('scroll', check); clearInterval(timer); };
  }, []);
  if (!show) return null;
  return (
    <button className="back-to-top" title="回到顶部" onClick={() => window.scrollTo(0, 0)}>↑</button>
  );
}

function Section({ title, children, extra }) {
  const foldKey = foldKeyOf(title);
  const [open, setOpen] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(COLLAPSE_STORE) || '{}');
      return saved[foldKey] !== false;
    } catch { return true; }
  });
  const toggle = () => setOpen((v) => {
    const next = !v;
    try {
      const saved = JSON.parse(localStorage.getItem(COLLAPSE_STORE) || '{}');
      saved[foldKey] = next;
      localStorage.setItem(COLLAPSE_STORE, JSON.stringify(saved));
    } catch { /* 存储异常不影响折叠功能 */ }
    return next;
  });
  return (
    <div className={`panel section ${open ? '' : 'section-folded'}`}>
      <div className="section-head">
        <span className="panel-title section-fold-btn" onClick={toggle} title="点击折叠/展开该区块">
          <span className="fold-arrow">{open ? '▾' : '▸'}</span>
          {title}
        </span>
        {open && extra}
      </div>
      {open && children}
    </div>
  );
}

function ChipList({ countMap, heroesById }) {
  const rows = [...countMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
  if (rows.length === 0) return <div className="empty-hint">暂无</div>;
  return (
    <div className="chip-list">
      {rows.map(([id, n]) => (
        <span className="stat-chip" key={id}>
          <HeroAvatar hero={heroesById[Number(id)]} size={20} />
          {heroesById[Number(id)]?.name ?? id}
          <b>{n}</b>
        </span>
      ))}
    </div>
  );
}

/** 英雄对计数 chips（Map("a|b -> count)） */
function ComboChipList({ countMap, heroesById, topN = 8 }) {
  const rows = [...countMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, topN);
  if (rows.length === 0) return <div className="empty-hint">暂无</div>;
  return (
    <div className="chip-list">
      {rows.map(([key, n]) => {
        const [a, b] = key.split('|').map(Number);
        return (
          <span className="stat-chip" key={key}>
            <HeroAvatar hero={heroesById[a]} size={18} />
            {heroesById[a]?.name ?? a}
            <span className="combo-plus">+</span>
            <HeroAvatar hero={heroesById[b]} size={18} />
            {heroesById[b]?.name ?? b}
            <b>{n}</b>
          </span>
        );
      })}
    </div>
  );
}

/* ================= 总览 ================= */
function OverviewTab({ games, seriesCount, heroesById }) {
  const ov = useMemo(() => overviewStats(games, seriesCount), [games, seriesCount]);
  const blueRate = pct(ov.blueWins, ov.games);
  const topBp = useMemo(() => [...ov.heroes.values()]
    .map((s) => ({ ...s, bp: s.picks + s.bans }))
    .filter((s) => s.bp > 0)
    .sort((a, b) => b.bp - a.bp)
    .slice(0, 10), [ov]);

  if (!games.length) return <div className="panel empty-hint">当前筛选下没有对局</div>;

  return (
    <>
      <div className="stat-cards">
        <div className="stat-card"><div className="stat-num">{ov.seriesCount}</div><div className="stat-label">系列赛</div></div>
        <div className="stat-card"><div className="stat-num">{ov.games}</div><div className="stat-label">对局</div></div>
        <div className="stat-card">
          <div className="stat-num blue-text">{blueRate}%</div>
          <div className="stat-label">蓝方胜率（{ov.blueWins}:{ov.redWins}）</div>
          <div className="wr-bar"><span className="fill good" style={{ width: `${blueRate}%` }} /></div>
        </div>
        <div className="stat-card">
          <div className="stat-num">{games.filter((g) => g.blind).length}</div>
          <div className="stat-label">巅峰对决局</div>
        </div>
      </div>

      <div className="three-col">
        <Section title="Pick 榜 TOP10">
          <TopHeroList rows={ov.topPicked} heroesById={heroesById} mode="pick" games={games.length} />
        </Section>
        <Section title="Ban-Pick 榜 TOP10">
          <TopHeroList rows={topBp} heroesById={heroesById} mode="bp" games={games.length} />
        </Section>
        <Section title="Ban 榜 TOP10">
          <TopHeroList rows={ov.topBanned} heroesById={heroesById} mode="ban" games={games.length} />
        </Section>
      </div>
    </>
  );
}

function TopHeroList({ rows, heroesById, mode, games }) {
  if (rows.length === 0) return <div className="empty-hint">暂无数据</div>;
  return (
    <div className="top-list">
      {rows.map((r, i) => (
        <div className="top-row" key={r.heroId}>
          <span className="top-rank">{i + 1}</span>
          <HeroName heroesById={heroesById} id={r.heroId} />
          {mode === 'pick' && <span className="top-info">{r.picks} 场 · 胜率 {pct(r.wins, r.picks)}%</span>}
          {mode === 'ban' && <span className="top-info">{r.bans} 次 · Ban率 {pct(r.bans, games * 2)}%</span>}
          {mode === 'bp' && <span className="top-info">{r.bp} 次 · Ban-Pick率 {pct(r.bp, games * 2)}%</span>}
        </div>
      ))}
    </div>
  );
}

/* ================= 英雄分析 ================= */
const HERO_PAGE = 20;
const HERO_STEP = 30;
const COMBO_STEP = 50;
const COMBO_MIN = 5;  // 两位置组合默认显示门槛（搜索不限）
const TRIO_MIN = 3;   // 三位置组合默认显示门槛（搜索不限）
const RIVAL_MIN = 3;  // 对位克制榜默认显示门槛：与该英雄对战场次（搜索/排序不限）

function HeroTab({ games, heroesById }) {
  // 二级页签：数据总览（原有各区块）/ 对位克制（单英雄对位胜负深看）
  const [view, setView] = useState('stats');
  // 点击英雄头像/名字打开的近期比赛详情弹窗（heroId；行汇总取当前 stats 行）
  const [logHeroId, setLogHeroId] = useState(null);
  const { sort, setSort, apply } = useSort('total');
  const [heroQuery, setHeroQuery] = useState('');
  const [laneFilter, setLaneFilter] = useState('');
  const [visCount, setVisCount] = useState(HERO_PAGE);
  useEffect(() => { setVisCount(HERO_PAGE); }, [heroQuery, laneFilter]);
  const stats = useMemo(() => {
    const m = heroStats(games);
    const rows = [...m.values()].map((s) => ({
      ...s,
      total: s.picks + s.bans,
      pickRate: pct(s.picks, games.length * 2),
      banRate: pct(s.bans, games.length * 2),
      bpRate: pct(s.picks + s.bans, games.length * 2),
      winRate: pct(s.pickWins, s.picks),
      blueWinRate: pct(s.bluePickWins, s.bluePicks),
      redWinRate: pct(s.redPickWins, s.redPicks),
    }));
    // 楼层分布排序：1 楼次数优先，相同再依次比 2 楼、3 楼……（仍相同按热度）
    if (sort.key === 'floors') {
      const dir = sort.dir === 'desc' ? -1 : 1;
      return rows.sort((a, b) => {
        for (let i = 0; i < 5; i++) {
          if (a.floors[i] !== b.floors[i]) return (a.floors[i] - b.floors[i]) * dir;
        }
        return (a.total - b.total) * dir;
      });
    }
    return apply(rows, (r) => r[sort.key]);
  }, [games, sort, apply]);

  const q = heroQuery.trim().toLowerCase();
  const matched = useMemo(
    () => stats.filter((row) =>
      (!laneFilter || heroesById[row.heroId]?.lanes?.[0] === laneFilter)
      && heroMatch(heroesById[row.heroId], q)),
    [stats, heroesById, q, laneFilter]
  );
  const shown = matched.slice(0, visCount);
  const heroRemaining = matched.length - shown.length;

  if (games.length === 0) return <div className="panel empty-hint">当前筛选下没有对局</div>;

  return (
    <>
      <div className="tab-bar">
        <button className={`tab ${view === 'stats' ? 'on' : ''}`} onClick={() => setView('stats')}>数据总览</button>
        <button className={`tab ${view === 'rival' ? 'on' : ''}`} onClick={() => setView('rival')}>对位克制</button>
      </div>
      {view === 'stats' ? (
        <>
          <Section
        title={`英雄数据（共 ${stats.length} 名英雄登场，Pick/Ban 率分母为 2×局数）`}
        extra={
          <>
            <select
              value={laneFilter}
              onChange={(e) => setLaneFilter(e.target.value)}
              title="按主分路筛选（与选人时推荐位置的口径一致，每名英雄只归入一个位置）"
              style={{ marginRight: 8 }}
            >
              <option value="">全部分路</option>
              {LANE_BADGES.map((l) => <option key={l.full} value={l.full}>{l.full}</option>)}
            </select>
            <input
              value={heroQuery}
              onChange={(e) => setHeroQuery(e.target.value)}
              placeholder="搜索英雄名/拼音"
              style={{ width: 180 }}
            />
          </>
        }
      >
        <div className="table-wrap">
          <table className="data-table hero-table">
            <thead>
              <tr>
                <Th sort={sort} sortKey="total" setSort={setSort} title="默认按 Pick+Ban 总次数排序（热度）。点击其他表头可切换排序">英雄</Th>
                <Th sort={sort} sortKey="picks" setSort={setSort} title="该英雄被选用的总局数（每局蓝红两队各可选 5 人）">Pick</Th>
                <Th sort={sort} sortKey="pickRate" setSort={setSort} title="Pick 次数 ÷ 2×对局数。每局蓝红两队各有一次选用机会，N 局共 2N 次机会，即该英雄平均每局被选中的概率">Pick率</Th>
                <Th sort={sort} sortKey="bans" setSort={setSort} title="该英雄被禁用的总局数（空禁不计）">Ban</Th>
                <Th sort={sort} sortKey="banRate" setSort={setSort} title="Ban 次数 ÷ 2×对局数。每局蓝红两队各有一次禁用机会，N 局共 2N 次机会">Ban率</Th>
                <Th sort={sort} sortKey="bpRate" setSort={setSort} title="(Ban 次数 + Pick 次数) ÷ 2×对局数。该英雄在本局 BP 中出现（被选或被禁）的综合概率">Ban-Pick率</Th>
                <Th sort={sort} sortKey="banFirst" setSort={setSort} title="该英雄作为某一方第一条 Ban 的局数（蓝方一ban 或 红方一ban 都计入，一局最多 2 个首Ban）">首Ban</Th>
                <Th sort={sort} sortKey="winRate" setSort={setSort} title="该英雄被选用且该队获胜的局数 ÷ 被选用总局数">选用胜率</Th>
                <Th sort={sort} sortKey="bluePicks" setSort={setSort} title="作为蓝方被选用的局数">蓝方选</Th>
                <Th sort={sort} sortKey="blueWinRate" setSort={setSort} title="该英雄被蓝方选用且蓝方获胜的局数 ÷ 蓝方选用总局数">蓝方胜率</Th>
                <Th sort={sort} sortKey="redPicks" setSort={setSort} title="作为红方被选用的局数">红方选</Th>
                <Th sort={sort} sortKey="redWinRate" setSort={setSort} title="该英雄被红方选用且红方获胜的局数 ÷ 红方选用总局数">红方胜率</Th>
                <Th sort={sort} sortKey="floors" setSort={setSort} title="按 1 楼被选次数排序（次数相同再依次比 2 楼、3 楼……，仍相同按热度）；点击切换升/降序">楼层分布（1-5楼）</Th>
              </tr>
            </thead>
            <tbody>
              {shown.map((s) => {
                const floorMax = Math.max(1, ...s.floors);
                return (
                  <tr key={s.heroId}>
                    <td><HeroName heroesById={heroesById} id={s.heroId} onOpen={setLogHeroId} /></td>
                    <td className="num">{s.picks}</td>
                    <td className="num">{s.pickRate}%</td>
                    <td className="num">{s.bans}</td>
                    <td className="num">{s.banRate}%</td>
                    <td className="num">{s.bpRate}%</td>
                    <td className="num">{s.banFirst}</td>
                    <td>{s.picks > 0 ? <WrBar value={s.winRate} /> : <span className="dim">—</span>}</td>
                    <td className="num blue-text">{s.bluePicks}</td>
                    <td className="num">{s.bluePicks > 0 ? <span className="blue-text">{s.blueWinRate}%</span> : <span className="dim">—</span>}</td>
                    <td className="num red-text">{s.redPicks}</td>
                    <td className="num">{s.redPicks > 0 ? <span className="red-text">{s.redWinRate}%</span> : <span className="dim">—</span>}</td>
                    <td>
                      <span className="floors">
                        {s.floors.map((f, i) => (
                          <span key={i} className="floor-cell" title={`${i + 1}楼 ${f} 次（${pct(f, s.picks)}%）`}
                            style={{ opacity: f === 0 ? 0.25 : 0.35 + 0.65 * (f / floorMax) }}>
                            {f}
                          </span>
                        ))}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {(heroQuery.trim() || laneFilter) && (
          <div className="mini-note" style={{ textAlign: 'center' }}>
            {laneFilter ? `${laneFilter}：` : ''}匹配 {matched.length} 名英雄{heroQuery.trim() ? '（搜索不限门槛）' : ''}
          </div>
        )}
        {(heroRemaining > 0 || visCount > HERO_PAGE) && (
          <div className="table-foot">
            {heroRemaining > 0 && (
              <button className="btn btn-ghost btn-sm" onClick={() => setVisCount((v) => v + HERO_STEP)}>
                显示后 {Math.min(HERO_STEP, heroRemaining)} 名英雄（剩余 {heroRemaining}）
              </button>
            )}
            {visCount > HERO_PAGE && (
              <button className="btn btn-ghost btn-sm" onClick={() => setVisCount(HERO_PAGE)}>收起</button>
            )}
          </div>
        )}
      </Section>

      <HeroTrendSection games={games} heroesById={heroesById} />

      <GlobalComboSection games={games} heroesById={heroesById} />
      <GlobalTrioSection games={games} heroesById={heroesById} />
      <GlobalFiveSection games={games} heroesById={heroesById} />
        </>
      ) : (
        <HeroRivalView games={games} heroesById={heroesById} />
      )}
      {logHeroId != null && (
        <HeroGameLogModal
          heroId={logHeroId}
          row={stats.find((s) => s.heroId === logHeroId)}
          games={games}
          heroesById={heroesById}
          onClose={() => setLogHeroId(null)}
        />
      )}
    </>
  );
}

/* ---- 英雄近期比赛详情弹窗：头部横幅 + 紧凑指标条 + 逐场记录（点击行展开敌我阵容） ---- */
const HLOG_PAGE = 20;
const HLOG_STEP = 30;

function HeroGameLogModal({ heroId, row, games, heroesById, onClose }) {
  useEscape(onClose);
  const hero = heroesById[heroId];
  const rows = useMemo(() => heroGameLog(games, heroId), [games, heroId]);
  const [vis, setVis] = useState(HLOG_PAGE);
  const [openKey, setOpenKey] = useState(null); // 展开显示敌我阵容的行（手风琴：同时只开一行）
  useEffect(() => { setVis(HLOG_PAGE); setOpenKey(null); }, [heroId]);
  const shown = rows.slice(0, vis);
  const lane = hero?.lanes?.[0];
  const roles = hero?.roles ?? [];
  // 主表行（含 Ban 的英雄也可能无出场）：缺席时按日志行现算，不出完整指标
  const s = row ?? (() => {
    const bp = rows.filter((r) => r.side === 'blue');
    const rp = rows.filter((r) => r.side === 'red');
    return {
      picks: rows.length, pickWins: rows.filter((r) => r.win).length,
      bluePicks: bp.length, redPicks: rp.length,
      bluePickWins: bp.filter((r) => r.win).length, redPickWins: rp.filter((r) => r.win).length,
    };
  })();

  // 一侧阵容的 5 个英雄 chip：头像 + 英雄名 + 选手名（本英雄金色高亮）
  const lineupChips = (picks) => picks.map((p, i) => {
    const info = heroesById[p.hero];
    const tip = `${info?.name ?? `#${p.hero}`}${p.player ? ` · ${p.player}` : ''}${p.floor ? `（${p.floor}楼）` : ''}`;
    return (
      <div key={`${p.hero}-${i}`} className={`hlog-chip ${p.hero === heroId ? 'is-self' : ''}`} title={tip}>
        <HeroAvatar hero={info} size={30} />
        <span className="hlog-chip-hero">{info?.name ?? `#${p.hero}`}</span>
        {p.player ? <span className="hlog-chip-player">{p.player}</span> : null}
      </div>
    );
  });
  // 一侧 Ban 的英雄 chip（灰化小头像；空禁 null 显示占位）
  const banChips = (bans) => bans.map((h, i) => {
    if (h == null) {
      return (
        <div key={`empty-${i}`} className="hlog-chip hlog-chip-ban" title="空禁（放弃该条 Ban 占位）">
          <div className="avatar hlog-empty-ban">空</div>
          <span className="hlog-chip-hero">空禁</span>
        </div>
      );
    }
    const info = heroesById[h];
    return (
      <div key={`${h}-${i}`} className="hlog-chip hlog-chip-ban" title={`Ban：${info?.name ?? `#${h}`}`}>
        <HeroAvatar hero={info} size={24} />
        <span className="hlog-chip-hero">{info?.name ?? `#${h}`}</span>
      </div>
    );
  });
  // 展开区一侧：阵容 + 本局 Ban（盲选局无 Ban）
  const sideBlock = (label, cls, picks, bans, blind) => (
    <div className="hlog-side">
      <div className={`hlog-side-label ${cls}`}>{label}</div>
      <div className="hlog-chips">{lineupChips(picks)}</div>
      <div className="hlog-bans">
        <span className="hlog-bans-label">{blind ? '' : 'Ban'}</span>
        {blind ? <span className="dim" style={{ fontSize: 11 }}>盲选局 · 无 Ban</span> : banChips(bans)}
      </div>
    </div>
  );

  return (
    <div className="modal-mask" onClick={onClose}>
      <div className="modal modal-replay modal-scroll" onClick={(e) => e.stopPropagation()}>
        <div className="replay-head">
          <h3 className="hlog-title">
            <HeroAvatar hero={hero} size={44} />
            <span className="hlog-name">{hero?.name ?? `#${heroId}`}</span>
            {roles.map((r) => <span key={r} className="hlog-tag">{r}</span>)}
            {lane && <span className="hlog-tag hlog-tag-lane" title="主分路（选人推荐位置口径）">{lane}</span>}
          </h3>
          <button className="btn btn-ghost btn-sm" onClick={onClose}>关闭</button>
        </div>
        <div className="hlog-meta">
          <span className="hlog-mi"><b>{s.picks}</b>出场</span>
          <span className="hlog-mi"><b>{s.pickWins}</b>胜场</span>
          <span className="hlog-mi" title="该英雄被选用且所在队伍获胜的局数 ÷ 被选用总局数">
            <b>{s.picks > 0 ? `${pct(s.pickWins, s.picks)}%` : '—'}</b>选用胜率
          </span>
          <span className="hlog-mi"><b className="blue-text">{s.bluePicks}</b><span className="blue-text">蓝方选</span></span>
          <span className="hlog-mi" title="该英雄被蓝方选用且蓝方获胜的局数 ÷ 蓝方选用总局数">
            <b className="blue-text">{s.bluePicks > 0 ? `${pct(s.bluePickWins, s.bluePicks)}%` : '—'}</b><span className="blue-text">蓝方胜率</span>
          </span>
          <span className="hlog-mi"><b className="red-text">{s.redPicks}</b><span className="red-text">红方选</span></span>
          <span className="hlog-mi" title="该英雄被红方选用且红方获胜的局数 ÷ 红方选用总局数">
            <b className="red-text">{s.redPicks > 0 ? `${pct(s.redPickWins, s.redPicks)}%` : '—'}</b><span className="red-text">红方胜率</span>
          </span>
        </div>
        <div className="table-wrap">
          <table className="data-table hlog-table">
            <thead>
              <tr>
                <th>日期</th>
                <th>赛事</th>
                <th title="选用该英雄的一方（括号内为该局蓝/红方）">对阵</th>
                <th>选手</th>
                <th>结果</th>
                <th className="hlog-caret-col" aria-label="展开" />
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <React.Fragment key={r.key}>
                  <tr
                    className={`hlog-row ${openKey === r.key ? 'on' : ''}`}
                    onClick={() => setOpenKey(openKey === r.key ? null : r.key)}
                  >
                    <td className="num">{r.date}</td>
                    <td>{r.event}</td>
                    <td>
                      <span className={r.side === 'blue' ? 'blue-text' : 'red-text'}>
                        {r.teamShort}（{r.side === 'blue' ? '蓝' : '红'}）
                      </span>
                      <span className="dim"> vs </span>
                      {r.oppShort}
                      {r.blind && <span className="hlog-blind" title="巅峰对决盲选局（双方可同选）">盲选</span>}
                    </td>
                    <td>{r.player ?? '—'}</td>
                    <td><span className={r.win ? 'tag-win' : 'tag-loss'}>{r.win ? '胜' : '负'}</span></td>
                    <td className="hlog-caret-col"><span className={`hlog-caret ${openKey === r.key ? 'open' : ''}`}>▸</span></td>
                  </tr>
                  {openKey === r.key && (
                    <tr className="hlog-detail">
                      <td colSpan={6}>
                        <div className="hlog-lineups">
                          {sideBlock(`${r.teamShort}（我方）`, r.side === 'blue' ? 'sl-blue' : 'sl-red', r.teamPicks, r.teamBans, r.blind)}
                          <div className="hlog-vs">vs</div>
                          {sideBlock(`${r.oppShort}（对方）`, r.side === 'blue' ? 'sl-red' : 'sl-blue', r.oppPicks, r.oppBans, r.blind)}
                        </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              ))}
              {rows.length === 0 && (
                <tr><td colSpan={6} className="dim" style={{ textAlign: 'center', padding: '18px 0' }}>该英雄在当前筛选下没有出场记录</td></tr>
              )}
            </tbody>
          </table>
        </div>
        {rows.length > vis && (
          <div className="table-foot">
            <button className="btn btn-ghost btn-sm" onClick={() => setVis((v) => v + HLOG_STEP)}>
              显示更早的 {Math.min(HLOG_STEP, rows.length - vis)} 场（剩余 {rows.length - vis}）
            </button>
          </div>
        )}
        <div className="mini-note" style={{ textAlign: 'center', marginTop: 8 }}>
          统计范围随页面顶部筛选（当前 {games.length} 局）· 按日期新→旧 · 点击行查看敌我阵容
        </div>
      </div>
    </div>
  );
}

/* ---- 对位克制页签：某英雄最常输给 / 最常赢的对方英雄与两英雄组合 ---- */
function RivalRows({ rows, heroesById, combo }) {
  if (!rows.length) {
    return <div className="empty-hint">暂无对手样本（对战场次 ≥{RIVAL_MIN} 才入榜）</div>;
  }
  return (
    <div className="table-wrap">
      <table className="data-table">
        <thead>
          <tr>
            <th>{combo ? '对方组合' : '对方英雄'}</th>
            <th title="该英雄出场、且对方阵容中含该对手的对局数">对战</th>
            <th title="这些对局中该英雄所在方获胜的场数">胜</th>
            <th title="这些对局中该英雄所在方落败的场数">负</th>
            <th title="该英雄面对该对手的对局胜率">胜率</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((e) => (
            <tr key={combo ? `${e.heroA}|${e.heroB}` : e.heroId}>
              <td className="combo-cell">
                {combo
                  ? (
                    <>
                      <HeroName heroesById={heroesById} id={e.heroA} size={24} />
                      <span className="combo-plus">+</span>
                      <HeroName heroesById={heroesById} id={e.heroB} size={24} />
                    </>
                  )
                  : <HeroName heroesById={heroesById} id={e.heroId} size={24} />}
              </td>
              <td className="num">{e.games}</td>
              <td className="num">{e.wins}</td>
              <td className="num">{e.losses}</td>
              <td><WrBar value={e.winRate} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ---- 英雄热度趋势：按自然月的 Pick / Ban / BP 率走势（手绘 SVG，不引图表库） ---- */
const TREND_SERIES = [
  { key: 'pickRate', label: 'Pick率', color: 'var(--blue)' },
  { key: 'banRate', label: 'Ban率', color: 'var(--red)' },
  { key: 'bpRate', label: 'Ban-Pick率', color: 'var(--gold)' },
];

function HeroTrendChart({ rows, labelOf }) {
  const W = 760, H = 250, padL = 40, padR = 14, padT = 14, padB = 42;
  const iw = W - padL - padR, ih = H - padT - padB;
  const x = (i) => padL + (rows.length === 1 ? iw / 2 : (i * iw) / (rows.length - 1));
  const y = (v) => padT + ((100 - v) / 100) * ih;
  return (
    <div className="trend-chart-wrap">
      <svg viewBox={`0 0 ${W} ${H}`} className="trend-chart" role="img">
        {[0, 25, 50, 75, 100].map((v) => (
          <g key={v}>
            <line x1={padL} x2={W - padR} y1={y(v)} y2={y(v)} className="trend-grid" />
            <text x={padL - 6} y={y(v) + 4} textAnchor="end" className="trend-axis">{v}</text>
          </g>
        ))}
        {rows.map((r, i) => (
          <g key={r.month}>
            <text x={x(i)} y={H - padB + 16} textAnchor="middle" className="trend-axis">{labelOf(r.month)}</text>
            <text x={x(i)} y={H - padB + 30} textAnchor="middle" className="trend-axis">{r.games}局</text>
          </g>
        ))}
        {TREND_SERIES.map((s) => (
          <g key={s.key}>
            <polyline
              points={rows.map((r, i) => `${x(i)},${y(r[s.key])}`).join(' ')}
              fill="none" strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round"
              style={{ stroke: s.color }}
            />
            {rows.map((r, i) => (
              <circle key={r.month} cx={x(i)} cy={y(r[s.key])} r="3.6" style={{ fill: s.color }}>
                <title>{`${r.month} · ${r.games}局 · Pick ${r.picks}（${r.pickRate}%）· Ban ${r.bans}（${r.banRate}%）· BP率 ${r.bpRate}%${r.picks ? ` · 选用胜率 ${r.winRate}%` : ''}`}</title>
              </circle>
            ))}
          </g>
        ))}
      </svg>
      <div className="trend-legend">
        {TREND_SERIES.map((s) => (
          <span className="stat-chip" key={s.key}>
            <span className="trend-dot" style={{ background: s.color }} />{s.label}
          </span>
        ))}
      </div>
    </div>
  );
}

function HeroTrendSection({ games, heroesById }) {
  const [heroId, setHeroId] = useState('');
  const heroOptions = useMemo(() => [...heroStats(games).values()]
    .filter((s) => s.picks + s.bans > 0)
    .sort((a, b) => (b.picks + b.bans) - (a.picks + a.bans))
    .slice(0, 40), [games]);
  // 校验选中值仍在当前候选集内：筛选变化后旧选择可能已跌出榜单，
  // 失效时回退首项——保证下拉显示与曲线/对位计算用的是同一个英雄
  const effHeroId = heroOptions.find((o) => o.heroId === Number(heroId))?.heroId ?? heroOptions[0]?.heroId;
  const rows = useMemo(() => (effHeroId ? heroTrendRows(games, effHeroId) : []), [games, effHeroId]);
  // 月份标签：同年只显示"6月"，跨年显示完整 ym
  const years = useMemo(() => new Set(rows.map((r) => r.month.slice(0, 4))), [rows]);
  const labelOf = (ym) => (years.size > 1 ? ym : `${Number(ym.slice(5))}月`);

  return (
    <Section
      title="英雄热度趋势（按自然月，分母 = 该月 2×局数）"
      extra={
        <select value={heroId} onChange={(e) => setHeroId(e.target.value)}
          title="按 Pick+Ban 热度列出前 40 名英雄">
          {heroOptions.map((s) => (
            <option key={s.heroId} value={s.heroId}>
              {heroesById[s.heroId]?.name ?? s.heroId}（Pick+Ban {s.picks + s.bans}）
            </option>
          ))}
        </select>
      }
    >
      {rows.length === 0 ? <div className="empty-hint">当前筛选下暂无样本</div> : (
        <HeroTrendChart rows={rows} labelOf={labelOf} />
      )}
      <div className="mini-note">
        月份按系列赛日期归组；该英雄零出场的月份也画成 0 点（BP 率归零本身是版本信号）。
        悬停各点可看当月明细（局数 / Pick / Ban / 选用胜率）；月份样本少时波动大，结合横轴的局数判断。
      </div>
    </Section>
  );
}

/* ---- 对位克制页签：顶部共用选英雄，下挂 对位胜负 + Counter 时机 两组分析 ---- */
function HeroRivalView({ games, heroesById }) {
  const [heroId, setHeroId] = useState('');
  const heroOptions = useMemo(() => [...heroStats(games).values()]
    .filter((s) => s.picks > 0)
    .sort((a, b) => (b.picks + b.bans) - (a.picks + a.bans))
    .slice(0, 40), [games]);
  // 校验选中值仍在当前候选集内：筛选变化后旧选择可能已跌出榜单，
  // 失效时回退首项——保证下拉显示与曲线/对位计算用的是同一个英雄
  const effHeroId = heroOptions.find((o) => o.heroId === Number(heroId))?.heroId ?? heroOptions[0]?.heroId;
  return (
    <>
      <MatchupLookup games={games} heroesById={heroesById} />
      <div className="panel rec-toolbar">
        <span className="filter-label">选择英雄</span>
        <select value={heroId} onChange={(e) => setHeroId(e.target.value)}
          title="按 Pick+Ban 热度列出前 40 名英雄；切换后下方对位胜负与 Counter 两个区块一起联动">
          {heroOptions.map((s) => (
            <option key={s.heroId} value={s.heroId}>
              {heroesById[s.heroId]?.name ?? s.heroId}（Pick+Ban {s.picks + s.bans}）
            </option>
          ))}
        </select>
      </div>
      <HeroRivalSection games={games} heroesById={heroesById} heroId={effHeroId} />
      <HeroCounterSection games={games} heroesById={heroesById} heroId={effHeroId} />
    </>
  );
}

/* ---- 自定义对位查询：己方英雄/两英雄组合 vs 对方英雄/两英雄组合 的对位战绩 ---- */

/** 对位查询的英雄输入框：支持名称/拼音/首字母，唯一命中自动选定（绿框），
 *  多候选弹下拉点选（onMouseDown 抢在 blur 前生效），↓↑ 移动、⏎ 选定、Esc 关闭 */
function HeroInput({ heroes, value, onChange, placeholder }) {
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const q = value.trim().toLowerCase();
  const matches = useMemo(
    () => (q ? heroes.filter((h) => heroMatch(h, q)).slice(0, 8) : []),
    [q, heroes], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const resolved = useMemo(
    () => (q ? (heroes.find((h) => h.name === value.trim()) ?? (matches.length === 1 ? matches[0] : null)) : null),
    [value, heroes, matches], // eslint-disable-line react-hooks/exhaustive-deps
  );
  useEffect(() => { setHi(0); }, [q]);
  const pick = (h) => { onChange(h.name); setOpen(false); };
  return (
    <span className="matchup-input">
      <input
        value={value}
        placeholder={placeholder}
        className={resolved ? 'resolved' : ''}
        title="输入英雄名或拼音（gy=关羽），唯一命中自动选定；多候选时从下拉选择"
        onChange={(e) => { onChange(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') { setOpen(false); return; }
          if (!open || matches.length === 0) return;
          if (e.key === 'ArrowDown') { e.preventDefault(); setHi((i) => (i + 1) % matches.length); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((i) => (i - 1 + matches.length) % matches.length); }
          else if (e.key === 'Enter') { e.preventDefault(); pick(matches[hi]); }
        }}
      />
      {open && matches.length > 0 && (
        <ul className="matchup-sug">
          {matches.map((h, i) => (
            <li
              key={h.id}
              className={i === hi ? 'on' : ''}
              onMouseDown={(e) => { e.preventDefault(); pick(h); }}
              onMouseEnter={() => setHi(i)}
            >
              <HeroAvatar hero={h} size={20} />
              {h.name}
              {resolved?.id === h.id ? ' ✓' : ''}
            </li>
          ))}
        </ul>
      )}
    </span>
  );
}

function MatchupLookup({ games, heroesById }) {
  // 候选全集：当前筛选内登场的按 Pick+Ban 热度降序在前，未登场的按 id 跟后（零样本也可查询）
  const heroes = useMemo(() => {
    const stats = heroStats(games);
    const all = Object.values(heroesById);
    const heat = (h) => ((stats.get(h.id)?.picks ?? 0) + (stats.get(h.id)?.bans ?? 0));
    return [
      ...all.filter((h) => stats.has(h.id)).sort((a, b) => heat(b) - heat(a)),
      ...all.filter((h) => !stats.has(h.id)).sort((a, b) => a.id - b.id),
    ];
  }, [games, heroesById]);

  // 输入值 → 英雄：精确名称或唯一拼音命中；解析失败（空/歧义）= 未选定
  const resolve = (text) => {
    const t = text.trim().toLowerCase();
    if (!t) return null;
    const exact = heroes.find((h) => h.name === text.trim());
    if (exact) return exact;
    const m = heroes.filter((h) => heroMatch(h, t));
    return m.length === 1 ? m[0] : null;
  };

  const [own1, setOwn1] = useState(''); // 己方英雄 A（必选）
  const [own2, setOwn2] = useState(''); // 己方英雄 B（可选，组成组合）
  const [opp1, setOpp1] = useState(''); // 对方英雄 A（必选）
  const [opp2, setOpp2] = useState(''); // 对方英雄 B（可选，组成组合）
  const ownSel = [...new Set([resolve(own1), resolve(own2)].filter(Boolean))];
  const oppSel = [...new Set([resolve(opp1), resolve(opp2)].filter(Boolean))];
  const pending = [own1, own2, opp1, opp2].some((v) => v.trim() && !resolve(v)); // 有输入但未唯一匹配
  const ready = ownSel.length > 0 && oppSel.length > 0;
  const r = ready ? matchupStats(games, ownSel.map((h) => h.id), oppSel.map((h) => h.id)) : null;

  return (
    <Section title="自定义对位查询（英雄 / 组合 vs 英雄 / 组合）">
      <div className="matchup-bar">
        <span className="filter-label">己方</span>
        <HeroInput heroes={heroes} value={own1} onChange={setOwn1} placeholder="英雄名/拼音" />
        <span className="matchup-plus">+</span>
        <HeroInput heroes={heroes} value={own2} onChange={setOwn2} placeholder="第二英雄（可选）" />
        <span className="matchup-vs">vs</span>
        <span className="filter-label">对方</span>
        <HeroInput heroes={heroes} value={opp1} onChange={setOpp1} placeholder="英雄名/拼音" />
        <span className="matchup-plus">+</span>
        <HeroInput heroes={heroes} value={opp2} onChange={setOpp2} placeholder="第二英雄（可选）" />
      </div>
      {!ready ? (
        <div className="empty-hint">
          两侧各输入至少 1 名英雄（名称/拼音均可，唯一命中自动选定；第二英雄可选，组成两英雄组合）
          {pending && <span style={{ color: 'var(--red)' }}>；有输入尚未唯一匹配，请从下拉中选择</span>}
        </div>
      ) : (
        <div className="matchup-result">
          <div className="matchup-heroes">
            <span className="filter-label">己方</span>
            {ownSel.map((h) => <HeroName key={`own-${h.id}`} heroesById={heroesById} id={h.id} size={26} />)}
            <span className="matchup-vs">vs</span>
            <span className="filter-label">对方</span>
            {oppSel.map((h) => <HeroName key={`opp-${h.id}`} heroesById={heroesById} id={h.id} size={26} />)}
          </div>
          {r.games > 0 ? (
            <div className="matchup-line">
              <span>对局 <b>{r.games}</b></span>
              <span className="tag-win">胜 {r.wins}</span>
              <span className="tag-loss">负 {r.losses}</span>
              <WrBar value={r.winRate} />
            </div>
          ) : (
            <div className="empty-hint">当前筛选下没有这样的对局</div>
          )}
          <div className="mini-note" style={{ textAlign: 'center' }}>
            口径与对位克制一致：己方与对方英雄分属对立两侧才计入、按选用方判胜负、盲选局不计；范围随页面顶部筛选
          </div>
          {pending && (
            <div className="mini-note" style={{ textAlign: 'center', color: 'var(--red)' }}>
              有输入尚未唯一匹配（已忽略），请从下拉中选择或清空该框
            </div>
          )}
        </div>
      )}
    </Section>
  );
}

function HeroRivalSection({ games, heroesById, heroId }) {
  const rival = useMemo(() => (heroId ? heroRivalStats(games, heroId) : null), [games, heroId]);

  const { heroLoss, heroWin, comboLoss, comboWin } = useMemo(() => {
    if (!rival) return { heroLoss: [], heroWin: [], comboLoss: [], comboWin: [] };
    // ≥RIVAL_MIN 场才入榜；输给榜只列真实输过的对手、赢榜只列真实赢过的（免得 0 负对手混进克星列）
    const mk = (map) => [...map.values()]
      .filter((e) => e.games >= RIVAL_MIN)
      .map((e) => ({ ...e, winRate: pct(e.wins, e.games) }));
    const heroes = mk(rival.heroMap);
    const combos = mk(rival.comboMap);
    const byLosses = (a, b) => b.losses - a.losses || b.games - a.games;
    const byWins = (a, b) => b.wins - a.wins || b.games - a.games;
    return {
      heroLoss: heroes.filter((e) => e.losses > 0).sort(byLosses).slice(0, 10),
      heroWin: heroes.filter((e) => e.wins > 0).sort(byWins).slice(0, 10),
      comboLoss: combos.filter((e) => e.losses > 0).sort(byLosses).slice(0, 10),
      comboWin: combos.filter((e) => e.wins > 0).sort(byWins).slice(0, 10),
    };
  }, [rival]);

  return (
    <Section title="对位胜负（该英雄最常输给谁 / 最常赢谁）">
      {!rival || !rival.picks ? (
        <div className="empty-hint">当前筛选下暂无该英雄的常规局出场</div>
      ) : (
        <>
          <div className="counter-summary">
            <HeroName heroesById={heroesById} id={heroId} size={22} />
            {' '}常规局出场 {rival.picks} 次 · 胜率 {pct(rival.wins, rival.picks)}% —— 左列为它的克星（最常输给），右列为它最常赢的对手
          </div>
          <div className="two-col">
            <div>
              <div className="sub-title">最常输给 · 对方英雄 TOP10（按负场排序）</div>
              <RivalRows rows={heroLoss} heroesById={heroesById} />
              <div className="sub-title" style={{ marginTop: 14 }}>最常输给 · 对方组合 TOP10</div>
              <RivalRows rows={comboLoss} heroesById={heroesById} combo />
            </div>
            <div>
              <div className="sub-title">最常赢 · 对方英雄 TOP10（按胜场排序）</div>
              <RivalRows rows={heroWin} heroesById={heroesById} />
              <div className="sub-title" style={{ marginTop: 14 }}>最常赢 · 对方组合 TOP10</div>
              <RivalRows rows={comboWin} heroesById={heroesById} combo />
            </div>
          </div>
          <div className="mini-note">
            统计常规局中该英雄出场、对方阵容含该对手的对局，按该英雄所在方的胜负计；对战场次 ≥{RIVAL_MIN} 才入榜（各取 TOP10，
            输给榜只列真实输过的对手、赢榜只列真实赢过的）；巅峰对决盲选局不计（双方可同选该英雄，胜负归属歧义）。
            组合为对方阵容中任意两英雄同现。英雄在页签顶部下拉选择（按 Pick+Ban 热度列前 40 名）。
          </div>
        </>
      )}
    </Section>
  );
}

/* ---- 全 KPL 英雄组合榜（需求 10） ---- */
function GlobalComboSection({ games, heroesById }) {
  const { sort, setSort, apply } = useSort('picks');
  const [comboQuery, setComboQuery] = useState('');
  const [visCount, setVisCount] = useState(HERO_PAGE);
  useEffect(() => { setVisCount(HERO_PAGE); }, [comboQuery]);
  const rows = useMemo(() => {
    const n = games.length;
    return [...globalComboStats(games).values()].map((c) => ({
      ...c,
      pickRate: pct(c.picks, n * 2),
      banRate: pct(c.banGames, n),
      bpRate: pct(c.picks + c.banGames, n * 2),
      winRate: pct(c.wins, c.picks),
      topFloors: [...c.floorPairs.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2),
    }));
  }, [games]);
  const sorted = useMemo(() => apply(rows, (r) => r[sort.key]), [rows, sort, apply]);
  const q = comboQuery.trim().toLowerCase();
  // 默认仅显示出场 ≥COMBO_MIN 的热门组合（只出现 1-2 次视为噪音），搜索不限门槛
  const matched = useMemo(() => {
    const base = q ? sorted : sorted.filter((c) => c.picks >= COMBO_MIN);
    return base.filter((c) => heroMatch(heroesById[c.heroA], q) || heroMatch(heroesById[c.heroB], q));
  }, [sorted, heroesById, q]);
  const shown = matched.slice(0, visCount);
  const comboRemaining = matched.length - shown.length;
  const hotCount = useMemo(() => rows.filter((c) => c.picks >= COMBO_MIN).length, [rows]);

  return (
    <Section
      title={`全 KPL 英雄组合数据（共 ${rows.length} 组登场，默认显示出场 ≥${COMBO_MIN} 次的 ${hotCount} 组，搜索不限门槛）`}
      extra={
        <input
          value={comboQuery}
          onChange={(e) => setComboQuery(e.target.value)}
          placeholder="搜索组合中的英雄/拼音"
          style={{ width: 180 }}
        />
      }
    >
      {rows.length === 0 ? <div className="empty-hint">暂无数据</div> : (
        <>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>组合</th>
                  <Th sort={sort} sortKey="picks" setSort={setSort} title="两英雄同队同局同时出场的次数（默认排序）">Pick</Th>
                  <Th sort={sort} sortKey="pickRate" setSort={setSort} title="组合出场次数 ÷ 2×对局数（每局每队各有 1 次出现该组合的机会）">Pick率</Th>
                  <Th sort={sort} sortKey="banGames" setSort={setSort} title="该局中组合任一名英雄被任一方 Ban 的局数（每局最多计 1 次，含组合未登场的局；被 Ban 的英雄该局不可能被 Pick）">Ban覆盖局</Th>
                  <Th sort={sort} sortKey="banRate" setSort={setSort} title="Ban覆盖局 ÷ 对局数（反映组合成员整体受 Ban 压制程度）">Ban率</Th>
                  <Th sort={sort} sortKey="bpRate" setSort={setSort} title="(组合 Pick 次数 + Ban 覆盖局数) ÷ 2×对局数。该组合以「被选出」或「成员被禁」形式出现在 BP 中的综合热度，分母与英雄 Ban-Pick 率一致">Ban-Pick率</Th>
                  <Th sort={sort} sortKey="winRate" setSort={setSort} title="组合出场且该队获胜的局数 ÷ 出场总局数">选用胜率</Th>
                  <th title="该组合出现时，两个英雄在队内的选人顺位（前 2 种）。例：「2+1楼 ×12」= 有 12 次，第一个英雄是队内第 2 个被选、第二个英雄是队内第 1 个被选；楼位指队内第几个被选（1-5），不是全场手数。顺序对应组合中两个英雄的展示顺序">楼层倾向</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((c) => (
                  <tr key={`${c.heroA}|${c.heroB}`}>
                    <td className="combo-cell">
                      <HeroName heroesById={heroesById} id={c.heroA} size={24} />
                      <span className="combo-plus">+</span>
                      <HeroName heroesById={heroesById} id={c.heroB} size={24} />
                    </td>
                    <td className="num">{c.picks}</td>
                    <td className="num">{c.pickRate}%</td>
                    <td className="num">{c.banGames}</td>
                    <td className="num">{c.banRate}%</td>
                    <td className="num">{c.bpRate}%</td>
                    <td><WrBar value={c.winRate} /></td>
                    <td className="num dim">
                      {c.topFloors.map(([fp, n]) => (
                        <span key={fp} className="floor-pair" title={`${n} 次：英雄A在第${fp[0]}楼、英雄B在第${fp[2]}楼被选`}>
                          {fp[0]}+{fp[2]}楼 ×{n}
                        </span>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {q && (
            <div className="mini-note" style={{ textAlign: 'center' }}>搜索匹配 {matched.length} 组组合（不限出场门槛）</div>
          )}
          {(comboRemaining > 0 || visCount > HERO_PAGE) && (
            <div className="table-foot">
              {comboRemaining > 0 && (
                <button className="btn btn-ghost btn-sm" onClick={() => setVisCount((v) => v + COMBO_STEP)}>
                  显示后 {Math.min(COMBO_STEP, comboRemaining)} 组组合（剩余 {comboRemaining}）
                </button>
              )}
              {visCount > HERO_PAGE && (
                <button className="btn btn-ghost btn-sm" onClick={() => setVisCount(HERO_PAGE)}>收起</button>
              )}
            </div>
          )}
        </>
      )}
    </Section>
  );
}

/* ---- 全 KPL 三英雄组合榜 ---- */
function GlobalTrioSection({ games, heroesById }) {
  const [trioQuery, setTrioQuery] = useState('');
  const [visCount, setVisCount] = useState(HERO_PAGE);
  useEffect(() => { setVisCount(HERO_PAGE); }, [trioQuery]);
  const rows = useMemo(() => [...globalTrioStats(games).values()]
    .map((c) => ({ ...c, winRate: pct(c.wins, c.picks) }))
    .sort((a, b) => b.picks - a.picks || b.wins - a.wins), [games]);
  const hotCount = useMemo(() => rows.filter((c) => c.picks >= TRIO_MIN).length, [rows]);
  const q = trioQuery.trim().toLowerCase();
  const matched = useMemo(() => {
    const base = q ? rows : rows.filter((c) => c.picks >= TRIO_MIN);
    return base.filter((c) => !q || c.heroes.some((h) => heroMatch(heroesById[h], q)));
  }, [rows, heroesById, q]);
  const shown = matched.slice(0, visCount);
  const remaining = matched.length - shown.length;

  return (
    <Section
      title={`全 KPL 三英雄组合（共 ${rows.length} 组登场，默认显示出场 ≥${TRIO_MIN} 次的 ${hotCount} 组，搜索不限门槛）`}
      extra={
        <input
          value={trioQuery}
          onChange={(e) => setTrioQuery(e.target.value)}
          placeholder="搜索组合中的英雄/拼音"
          style={{ width: 180 }}
        />
      }
    >
      {matched.length === 0 ? (
        <div className="empty-hint">{q ? '没有匹配的组合' : `暂无出场 ≥${TRIO_MIN} 次的三英雄组合（数据积累后自动出现）`}</div>
      ) : (
        <>
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>组合</th><th title="三名英雄同队同局同时出场的次数">出场</th><th title="组合出场且该队获胜的局数 ÷ 出场数（小样本下仅供参考）">胜率</th></tr></thead>
              <tbody>
                {shown.map((c) => (
                  <tr key={c.heroes.join('-')}>
                    <td className="combo-cell">
                      {c.heroes.map((h, i) => (
                        <React.Fragment key={h}>
                          {i > 0 && <span className="combo-plus">+</span>}
                          <HeroName heroesById={heroesById} id={h} size={24} />
                        </React.Fragment>
                      ))}
                    </td>
                    <td className="num">{c.picks}</td>
                    <td><WrBar value={c.winRate} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {q && (
            <div className="mini-note" style={{ textAlign: 'center' }}>搜索匹配 {matched.length} 组组合（不限出场门槛）</div>
          )}
          {(remaining > 0 || visCount > HERO_PAGE) && (
            <div className="table-foot">
              {remaining > 0 && (
                <button className="btn btn-ghost btn-sm" onClick={() => setVisCount((v) => v + COMBO_STEP)}>
                  显示后 {Math.min(COMBO_STEP, remaining)} 组组合（剩余 {remaining}）
                </button>
              )}
              {visCount > HERO_PAGE && (
                <button className="btn btn-ghost btn-sm" onClick={() => setVisCount(HERO_PAGE)}>收起</button>
              )}
            </div>
          )}
        </>
      )}
    </Section>
  );
}

/* ---- 全 KPL 五英雄阵容（出场 ≥2 次，TOP10） ---- */
function GlobalFiveSection({ games, heroesById }) {
  const rows = useMemo(() => [...globalFiveStats(games).values()]
    .filter((c) => c.picks >= 2)
    .map((c) => ({ ...c, winRate: pct(c.wins, c.picks) }))
    .sort((a, b) => b.picks - a.picks || b.wins - a.wins)
    .slice(0, 10), [games]);

  return (
    <Section title="全 KPL 五英雄阵容（出场 ≥2 次 · TOP10）">
      {rows.length === 0 ? (
        <div className="empty-hint">当前筛选范围内暂无出场至少 2 次的五英雄阵容</div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>阵容</th><th title="该五英雄作为整队同时出场的次数">出场</th><th title="出场且获胜的局数 ÷ 出场数（小样本下仅供参考）">胜率</th></tr></thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.heroes.join('-')}>
                  <td className="combo-cell">
                    {c.heroes.map((h, i) => (
                      <React.Fragment key={h}>
                        {i > 0 && <span className="combo-plus">+</span>}
                        <HeroName heroesById={heroesById} id={h} size={24} />
                      </React.Fragment>
                    ))}
                  </td>
                  <td className="num">{c.picks}</td>
                  <td><WrBar value={c.winRate} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="mini-note">整队锁定只约束本队在同系列赛常规局内的英雄复用（对手不受影响；BO7 第 7 局盲选双方还可同选同一英雄）——不同队伍之间或盲选局仍可能出现相同阵容；当前样本少，胜率仅供参考。</div>
    </Section>
  );
}

/* ---- 英雄/组合 Counter 关系（需求 5）：英雄模式与页签顶部的共用英雄联动 ---- */
function HeroCounterSection({ games, heroesById, heroId }) {
  const [mode, setMode] = useState('hero');
  const [view, setView] = useState('out');
  const combos = useMemo(() => globalComboStats(games), [games]);
  const comboOptions = useMemo(() => [...combos.values()].sort((a, b) => b.picks - a.picks).slice(0, 40), [combos]);
  const [comboKey, setComboKey] = useState('');

  // 校验旧组合 key 仍在当前候选集内（筛选变化后可能失效），失效回退首项——与英雄选择同款
  const effComboKey = (comboKey && comboOptions.some((c) => `${c.heroA}|${c.heroB}` === comboKey) ? comboKey : '')
    || (comboOptions[0] ? `${comboOptions[0].heroA}|${comboOptions[0].heroB}` : '');

  const heroScene = useMemo(
    () => (mode === 'hero' && heroId ? heroCounterScene(games, heroId) : null),
    [mode, games, heroId]
  );
  const heroIn = useMemo(
    () => (mode === 'hero' && heroId ? heroCounteredByScene(games, heroId) : null),
    [mode, games, heroId]
  );
  const comboScene = useMemo(() => {
    if (mode !== 'combo' || !effComboKey) return null;
    const [a, b] = effComboKey.split('|').map(Number);
    return comboCounterScene(games, a, b);
  }, [mode, games, effComboKey]);

  const heroRows = useMemo(
    () => (heroScene ? [...heroScene.count.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12) : []),
    [heroScene]
  );
  const heroInRows = useMemo(
    () => (heroIn ? [...heroIn.count.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12) : []),
    [heroIn]
  );

  return (
    <Section
      title="Counter 关系（该英雄/组合常在对方亮出什么时作为回应被选出）"
      extra={
        <>
          <select value={mode} onChange={(e) => setMode(e.target.value)}>
            <option value="hero">按英雄</option>
            <option value="combo">按组合</option>
          </select>
          {mode === 'hero' && (
            <select value={view} onChange={(e) => setView(e.target.value)}>
              <option value="out">视角：它 counter 谁</option>
              <option value="in">视角：谁 counter 它</option>
            </select>
          )}
          {mode === 'combo' && (
            <select value={comboKey} onChange={(e) => setComboKey(e.target.value)}>
              {comboOptions.map((c) => (
                <option key={`${c.heroA}|${c.heroB}`} value={`${c.heroA}|${c.heroB}`}>
                  {heroesById[c.heroA]?.name}+{heroesById[c.heroB]?.name}（出场 {c.picks}）
                </option>
              ))}
            </select>
          )}
        </>
      }
    >
      {mode === 'hero' && view === 'out' && heroScene && (
        <>
          <div className="counter-summary">
            <HeroName heroesById={heroesById} id={heroId} size={22} />
            {' '}常规局出场 {heroScene.picks} 次 · 胜率 {pct(heroScene.wins, heroScene.picks)}% —— 常在对方亮出下列英雄时被选出：
          </div>
          <div className="counter-rows">
            {heroRows.length === 0 && <div className="empty-hint">暂无样本</div>}
            {heroRows.map(([opp, n]) => (
              <div className="counter-row" key={opp}>
                <span className="hero-name-cell opp">
                  <HeroAvatar hero={heroesById[opp]} size={24} />
                  <span>{heroesById[opp]?.name ?? opp}</span>
                </span>
                <span className="arrow">→</span>
                <span className="stat-chip">
                  被选出 <b>{n}</b> 次 · 占出场 {pct(n, heroScene.picks)}%
                </span>
              </div>
            ))}
          </div>
        </>
      )}
      {mode === 'hero' && view === 'in' && heroIn && (
        <>
          <div className="counter-summary">
            <HeroName heroesById={heroesById} id={heroId} size={22} />
            {' '}常规局出场 {heroIn.picks} 次 · 胜率 {pct(heroIn.wins, heroIn.picks)}% —— 常被以下英雄作为 counter 选出（对方在它亮出后点选）：
          </div>
          <div className="counter-rows">
            {heroInRows.length === 0 && <div className="empty-hint">暂无样本</div>}
            {heroInRows.map(([x, n]) => (
              <div className="counter-row" key={x}>
                <span className="hero-name-cell opp">
                  <HeroAvatar hero={heroesById[x]} size={24} />
                  <span>{heroesById[x]?.name ?? x}</span>
                </span>
                <span className="arrow">→</span>
                <span className="stat-chip">
                  counter 它 <b>{n}</b> 次 · 占它出场 {pct(n, heroIn.picks)}%
                </span>
              </div>
            ))}
          </div>
        </>
      )}
      {mode === 'combo' && comboScene && (
        <>
          <div className="counter-summary">
            组合成型 {comboScene.picks} 次 · 胜率 {pct(comboScene.wins, comboScene.picks)}% —— 成型时（两英雄均已选出）对方已亮出的英雄与组合：
          </div>
          <div className="two-col">
            <div>
              <div className="sub-title">对方已亮英雄 TOP10</div>
              <ChipList countMap={comboScene.heroCount} heroesById={heroesById} />
            </div>
            <div>
              <div className="sub-title">对方已亮组合 TOP8</div>
              <ComboChipList countMap={comboScene.comboCount} heroesById={heroesById} />
            </div>
          </div>
        </>
      )}
      <div className="mini-note">
        仅统计常规局中「对方已亮英雄（BP 手序在本方之前）」的场景，即该英雄/组合是在看到对方英雄后作为 counter 被选出的；巅峰对决盲选局不计。英雄模式使用页签顶部选中的英雄（与对位胜负联动）；组合模式的下拉数字为该组合出场次数。
      </div>
    </Section>
  );
}

/* ================= 战队分析 ================= */
const TEAM_SECTIONS = [
  { key: 'allteams', label: '战队总览' },
  { key: 'overview', label: '总览' },
  { key: 'heroes', label: '英雄偏好' },
  { key: 'combo', label: '组合胜率' },
];

/* ---- 战队数据总览：全部战队一张表 ---- */
function AllTeamsTable({ games, heroesById }) {
  const { sort, setSort, apply } = useSort('games');
  const rows = useMemo(() => [...allTeamStats(games).values()].map((t) => ({
    ...t,
    seriesCount: t.seriesMap.size,
    seriesWinRate: pct(t.seriesWins, t.seriesMap.size),
    heroCount: t.heroUse.size,
    winRate: pct(t.wins, t.games),
    blueRate: pct(t.blueWins, t.blueGames),
    redRate: pct(t.redWins, t.redGames),
    topHeroes: [...t.heroUse.values()].sort((a, b) => b.picks - a.picks).slice(0, 3),
  })), [games]);
  const sorted = useMemo(() => apply(rows, (r) => r[sort.key]), [rows, sort, apply]);

  return (
    <Section title={`战队数据总览（共 ${rows.length} 支战队登场，点击表头排序）`}>
      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <Th sort={sort} sortKey="name" setSort={setSort}>战队</Th>
              <Th sort={sort} sortKey="seriesCount" setSort={setSort} title="参与的系列赛数量">场次</Th>
              <Th sort={sort} sortKey="seriesWinRate" setSort={setSort} title="系列赛胜场 ÷ 系列赛总场次（任一方先胜 (BO+1)/2 局才计胜负，未录完记未分；悬停查看胜负明细）">大场胜率</Th>
              <Th sort={sort} sortKey="games" setSort={setSort} title="总小局数（默认排序）">小局数</Th>
              <Th sort={sort} sortKey="winRate" setSort={setSort} title="获胜小局 ÷ 总小局">小局胜率</Th>
              <Th sort={sort} sortKey="blueWins" setSort={setSort} title="执蓝局获胜的场数">蓝方胜场</Th>
              <Th sort={sort} sortKey="blueRate" setSort={setSort} title="蓝方胜 ÷ 执蓝局数">蓝方胜率</Th>
              <Th sort={sort} sortKey="redWins" setSort={setSort} title="执红局获胜的场数">红方胜场</Th>
              <Th sort={sort} sortKey="redRate" setSort={setSort} title="红方胜 ÷ 执红局数">红方胜率</Th>
              <Th sort={sort} sortKey="heroCount" setSort={setSort} title="该队出场过的不同英雄总数（全局 BP 下的英雄池深度）">登场英雄数</Th>
              <th title="出场次数最多的 3 个英雄（悬停查看各自胜率）">常用英雄</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((t) => (
              <tr key={t.teamId}>
                <td className="player-name">{t.name}</td>
                <td className="num">{t.seriesCount}</td>
                <td title={`${t.seriesWins} 胜 ${t.seriesLosses} 负${t.seriesDraws ? ` ${t.seriesDraws} 未分（平/未录完）` : ''} / 共 ${t.seriesCount} 场`}><WrBar value={t.seriesWinRate} /></td>
                <td className="num">{t.games}</td>
                <td title={`${t.wins} 胜 / ${t.games} 局`}><WrBar value={t.winRate} /></td>
                <td className="num" title={`执蓝 ${t.blueGames} 局`}>{t.blueWins}</td>
                <td title={`蓝方 ${t.blueWins} 胜 / ${t.blueGames} 局`}><WrBar value={t.blueRate} /></td>
                <td className="num" title={`执红 ${t.redGames} 局`}>{t.redWins}</td>
                <td title={`红方 ${t.redWins} 胜 / ${t.redGames} 局`}><WrBar value={t.redRate} /></td>
                <td className="num">{t.heroCount}</td>
                <td>
                  <div className="fg-chips">
                    {t.topHeroes.map((u) => (
                      <span className="stat-chip" key={u.heroId}
                        title={`${heroesById[u.heroId]?.name ?? u.heroId} · ${u.picks} 场 · 胜率 ${pct(u.wins, u.picks)}%`}>
                        <HeroAvatar hero={heroesById[u.heroId]} size={18} />
                        {heroesById[u.heroId]?.name ?? u.heroId}
                        <b>{u.picks}</b>
                      </span>
                    ))}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

function TeamTab({ games, teams, heroesById }) {
  const [teamId, setTeamId] = useState('');
  const [pairFilter, setPairFilter] = useState('all');
  const [trioFilter, setTrioFilter] = useState('all');
  const [comboQuery2, setComboQuery2] = useState('');
  const [visCount2, setVisCount2] = useState(HERO_PAGE);
  useEffect(() => { setPairFilter('all'); setTrioFilter('all'); setComboQuery2(''); setVisCount2(HERO_PAGE); }, [teamId]);
  useEffect(() => { setVisCount2(HERO_PAGE); }, [comboQuery2, pairFilter]);

  const tid = teams.length > 0 ? (Number(teamId) || teams[0].id) : -1;

  const ts = useMemo(() => teamStats(games, tid), [games, tid]);
  const combos = useMemo(() => comboStats(ts.games, tid), [ts.games, tid]);
  const trios = useMemo(() => trioComboStats(ts.games, tid), [ts.games, tid]);
  const afterLoss = useMemo(() => afterLossSideStats(ts.games, tid), [ts.games, tid]);

  const heroRows = useMemo(() => {
    const rows = [...ts.heroUse.values()].map((u) => ({
      ...u, winRate: pct(u.wins, u.picks), total: u.picks + u.bans,
    })).sort((a, b) => b.total - a.total);
    return rows;
  }, [ts]);

  const comboRows = useMemo(() => {
    const pairLabel = (p) => PAIR_DEFS.find((d) => d.key === p)?.label || p;
    return [...combos.values()]
      .map((c) => ({ ...c, winRate: pct(c.wins, c.picks), pairLabel: pairLabel(c.pair) }))
      .filter((c) => pairFilter === 'all' || c.pair === pairFilter)
      .sort((a, b) => b.picks - a.picks);
  }, [combos, pairFilter]);

  const comboMatched = useMemo(() => {
    const q = comboQuery2.trim().toLowerCase();
    if (!q) return comboRows;
    return comboRows.filter((c) => heroMatch(heroesById[c.heroA], q) || heroMatch(heroesById[c.heroB], q));
  }, [comboRows, heroesById, comboQuery2]);
  const comboShown = comboMatched.slice(0, visCount2);
  const comboRemaining2 = comboMatched.length - comboShown.length;

  const trioRows = useMemo(() => {
    const trioLabel = (p) => TRIO_DEFS.find((d) => d.key === p)?.label || p;
    return [...trios.values()]
      .map((c) => ({ ...c, winRate: pct(c.wins, c.picks), trioLabel: trioLabel(c.trio) }))
      .filter((c) => trioFilter === 'all' || c.trio === trioFilter)
      .filter((c) => c.picks >= 2 || trioFilter !== 'all') // 全部视图下隐藏只出现 1 次的组合，避免长尾噪音
      .sort((a, b) => b.picks - a.picks);
  }, [trios, trioFilter]);

  const scrollTo = (key) => document.getElementById(`team-sec-${key}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  if (teams.length === 0 || ts.games.length === 0) {
    // 单队无样本只影响单队区块：全部战队总览（基于当前筛选的全部对局）仍要显示
    return (
      <>
        <div className="panel filter-bar">
          <span className="filter-label">战队</span>
          <select value={tid} onChange={(e) => setTeamId(e.target.value)}>
            {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </div>
        {teams.length > 0 && <AllTeamsTable games={games} heroesById={heroesById} />}
        <div className="panel empty-hint">
          {teams.length === 0 ? '暂无战队数据' : '该战队在当前筛选下没有对局（上方总览不受影响）'}
        </div>
      </>
    );
  }

  return (
    <>
      <div className="panel filter-bar">
        <div className="filter-inline">
          <span className="filter-label">战队</span>
          <select value={tid} onChange={(e) => setTeamId(e.target.value)}>
            {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
          <span className="mini-note">本页分析仅基于该战队出场的对局</span>
        </div>
        <div className="anchor-nav">
          {TEAM_SECTIONS.map((s) => (
            <button key={s.key} onClick={() => scrollTo(s.key)}>{s.label}</button>
          ))}
        </div>
      </div>

      {/* 战队数据总览（全部战队） */}
      <div id="team-sec-allteams">
        <AllTeamsTable games={games} heroesById={heroesById} />
      </div>

      {/* 总览（当前选中战队） */}
      <div id="team-sec-overview">
        <div className="stat-cards">
          <div className="stat-card"><div className="stat-num">{new Set(ts.games.map((g) => g.seriesId)).size}</div><div className="stat-label">系列赛场次</div></div>
          <div className="stat-card"><div className="stat-num">{ts.games.length}</div><div className="stat-label">对局数（小局）</div></div>
          <div className="stat-card">
            <div className="stat-num blue-text">{ts.blueGames}</div>
            <div className="stat-label">蓝方 {ts.blueWins}胜（{pct(ts.blueWins, ts.blueGames)}%）</div>
            <div className="wr-bar"><span className="fill good" style={{ width: pct(ts.blueWins, ts.blueGames) + '%' }} /></div>
          </div>
          <div className="stat-card">
            <div className="stat-num red-text">{ts.redGames}</div>
            <div className="stat-label">红方 {ts.redWins}胜（{pct(ts.redWins, ts.redGames)}%）</div>
            <div className="wr-bar"><span className="fill good" style={{ width: pct(ts.redWins, ts.redGames) + '%' }} /></div>
          </div>
          <div className="stat-card" title="败方拥有下一局选边权；统计该战队每场落败（非系列赛最后一局）后，下一局执蓝方的比率">
            <div className="stat-num blue-text">{afterLoss.total > 0 ? `${pct(afterLoss.blue, afterLoss.total)}%` : '—'}</div>
            <div className="stat-label">落败后下一局执蓝{afterLoss.total > 0 ? `（${afterLoss.blue} 次）` : '（暂无样本）'}</div>
            {afterLoss.total > 0 && <div className="wr-bar"><span className="fill good" style={{ width: pct(afterLoss.blue, afterLoss.total) + '%' }} /></div>}
          </div>
          <div className="stat-card" title="败方拥有下一局选边权；统计该战队每场落败（非系列赛最后一局）后，下一局执红方的比率">
            <div className="stat-num red-text">{afterLoss.total > 0 ? `${pct(afterLoss.red, afterLoss.total)}%` : '—'}</div>
            <div className="stat-label">落败后下一局执红{afterLoss.total > 0 ? `（${afterLoss.red} 次）` : '（暂无样本）'}</div>
            {afterLoss.total > 0 && <div className="wr-bar"><span className="fill bad" style={{ width: pct(afterLoss.red, afterLoss.total) + '%' }} /></div>}
          </div>
        </div>
        <div className="mini-note" style={{ marginTop: 8 }}>落败后下一局选边：败方拥有下一局选边权，统计每场落败（非系列赛最后一局）后下一局执蓝/执红的比率；末局落败没有下一局，不计入。</div>
      </div>

      {/* 英雄偏好 */}
      <div id="team-sec-heroes">
        <div className="two-col">
          <Section title="Pick 偏好">
            <HeroUseTable rows={heroRows.filter((r) => r.picks > 0).sort((a, b) => b.picks - a.picks)} heroesById={heroesById} showWin />
          </Section>
          <Section title="Ban 偏好">
            <HeroUseTable rows={heroRows.filter((r) => r.bans > 0).sort((a, b) => b.bans - a.bans)} heroesById={heroesById} showBan />
          </Section>
        </div>
      </div>

      {/* 组合胜率（两位置 + 三位置） */}
      <div id="team-sec-combo">
        <Section
          title="英雄组合胜率（同队两位置）"
          extra={
            <>
              <input
                value={comboQuery2}
                onChange={(e) => setComboQuery2(e.target.value)}
                placeholder="搜索组合中的英雄/拼音"
                style={{ width: 170, marginRight: 8 }}
              />
              <select value={pairFilter} onChange={(e) => setPairFilter(e.target.value)}>
                <option value="all">全部位置组合</option>
                {PAIR_DEFS.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
              </select>
            </>
          }
        >
          {comboRows.length === 0 ? <div className="empty-hint">当前筛选下暂无组合数据</div> : (
            <>
              <div className="table-wrap">
                <table className="data-table">
                  <thead><tr><th>组合</th><th>位置</th><th>出场</th><th>胜率</th></tr></thead>
                  <tbody>
                    {comboShown.map((c) => (
                      <tr key={`${c.heroA}-${c.heroB}-${c.pair}`}>
                        <td className="combo-cell">
                          <HeroName heroesById={heroesById} id={c.heroA} size={24} />
                          <span className="combo-plus">+</span>
                          <HeroName heroesById={heroesById} id={c.heroB} size={24} />
                        </td>
                        <td>{c.pairLabel}</td>
                        <td className="num">{c.picks}</td>
                        <td><WrBar value={c.winRate} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {comboQuery2.trim() && (
                <div className="mini-note" style={{ textAlign: 'center' }}>搜索匹配 {comboMatched.length} 组组合</div>
              )}
              {(comboRemaining2 > 0 || visCount2 > HERO_PAGE) && (
                <div className="table-foot">
                  {comboRemaining2 > 0 && (
                    <button className="btn btn-ghost btn-sm" onClick={() => setVisCount2((v) => v + COMBO_STEP)}>
                      显示后 {Math.min(COMBO_STEP, comboRemaining2)} 组组合（剩余 {comboRemaining2}）
                    </button>
                  )}
                  {visCount2 > HERO_PAGE && (
                    <button className="btn btn-ghost btn-sm" onClick={() => setVisCount2(HERO_PAGE)}>收起</button>
                  )}
                </div>
              )}
            </>
          )}
        </Section>

        <Section
          title="三位置组合胜率（同队三位置）"
          extra={
            <select value={trioFilter} onChange={(e) => setTrioFilter(e.target.value)}>
              <option value="all">全部位置组合</option>
              {TRIO_DEFS.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
            </select>
          }
        >
          {trioRows.length === 0 ? <div className="empty-hint">暂无三位置组合数据（全部视图下仅显示出场 ≥2 次的组合，可切换具体位置查看）</div> : (
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>组合</th><th>位置</th><th>出场</th><th>胜率</th></tr></thead>
                <tbody>
                  {trioRows.map((c) => (
                    <tr key={`${c.heroes.join('-')}-${c.trio}`}>
                      <td className="combo-cell">
                        {c.heroes.map((h, i) => (
                          <React.Fragment key={h}>
                            {i > 0 && <span className="combo-plus">+</span>}
                            <HeroName heroesById={heroesById} id={h} size={24} />
                          </React.Fragment>
                        ))}
                      </td>
                      <td>{c.trioLabel}</td>
                      <td className="num">{c.picks}</td>
                      <td><WrBar value={c.winRate} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>
      </div>
    </>
  );
}

function HeroUseTable({ rows, heroesById, showWin, showBan }) {
  if (rows.length === 0) return <div className="empty-hint">暂无数据</div>;
  return (
    <div className="table-wrap">
      <table className="data-table">
        <thead>
          <tr>
            <th>英雄</th>
            {showBan ? <th>Ban</th> : <th>Pick</th>}
            {showWin && <th>胜率</th>}
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, 15).map((r) => (
            <tr key={r.heroId}>
              <td><HeroName heroesById={heroesById} id={r.heroId} /></td>
              <td className="num">{showBan ? r.bans : r.picks}</td>
              {showWin && <td><WrBar value={r.winRate} /></td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ================= 选手分析（需求 9：全选手一览 + 点击行展开英雄池） ================= */
function PlayerTab({ games, allGames, rosters, events, filters, rosterError, rosterLoading, heroesById }) {
  const { sort, setSort, apply } = useSort('picks');
  const [playerQuery, setPlayerQuery] = useState('');
  const [openName, setOpenName] = useState(''); // 展开英雄池的选手
  const [visCount, setVisCount] = useState(HERO_PAGE);
  useEffect(() => { setVisCount(HERO_PAGE); }, [playerQuery]);

  const careers = useMemo(() => playerCareers(rosters, allGames, events), [rosters, allGames, events]);
  const registered = useMemo(() => {
    // 大名单没有赛段/日期属性，带这些筛选时仍只列实际出场者。
    if (filters.stage || filters.dateFrom || filters.dateTo) return [];
    return rosters.filter((r) => (!filters.eventId || r.eventId === Number(filters.eventId))
      && (!filters.teamId || r.teamId === Number(filters.teamId))).flatMap((r) => r.players);
  }, [filters, rosters]);
  const rows = useMemo(() => [...allPlayerStats(games, registered).values()].map((s) => ({
    ...s,
    winRate: s.picks ? pct(s.wins, s.picks) : -1,
    blueRate: s.blueGames ? pct(s.blueWins, s.blueGames) : -1,
    redRate: s.redGames ? pct(s.redWins, s.redGames) : -1,
    mainTeam: [...s.teamUse.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '—',
    topHeroes: [...s.heroUse.values()].sort((a, b) => b.picks - a.picks).slice(0, 3),
    ...careers.get(s.name),
  })), [games, registered, careers]);

  const sorted = useMemo(() => apply(rows, (r) => r[sort.key]), [rows, sort, apply]);
  const q = playerQuery.trim().toLowerCase();
  const matched = useMemo(
    () => (q ? sorted.filter((r) => r.name.toLowerCase().includes(q)) : sorted),
    [sorted, q]
  );
  const shown = matched.slice(0, visCount);
  const remaining = matched.length - shown.length;

  if (rosterLoading) return <div className="panel empty-hint">正在加载选手登记信息…</div>;
  if (!rows.length) return <div className="panel empty-hint">当前筛选下没有选手记录</div>;

  return (
    <Section
      title={`选手数据 · ${rows.filter((r) => r.picks).length} 人出场 · ${rows.filter((r) => !r.picks).length} 人未出场`}
      extra={
        <input
          value={playerQuery}
          onChange={(e) => setPlayerQuery(e.target.value)}
          placeholder="搜索选手名"
          style={{ width: 150 }}
        />
      }
    >
      <div className="career-note">
        {!rosterError && <>当前登记按 <b>{events[0]?.name}</b> 大名单显示。 </>}
        出场和英雄池随上方筛选变化，点击选手查看全部赛事的效力履历。
      </div>
      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <Th sort={sort} sortKey="name" setSort={setSort}>选手</Th>
              <th title="最新赛事的登记战队，不受上方筛选影响">当前登记</th>
              <th title="当前筛选范围内出场局数最多的战队">出场最多</th>
              <Th sort={sort} sortKey="picks" setSort={setSort} title="出场局数">出场</Th>
              <Th sort={sort} sortKey="winRate" setSort={setSort} title="获胜局数 ÷ 出场局数">胜率</Th>
              <Th sort={sort} sortKey="blueRate" setSort={setSort} title="执蓝局的获胜率">蓝方胜率</Th>
              <Th sort={sort} sortKey="redRate" setSort={setSort} title="执红局的获胜率">红方胜率</Th>
              <th title="出场次数最多的 3 个英雄（悬停查看各自胜率）">常用英雄</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((s) => (
              <React.Fragment key={s.name}>
                <tr
                  className={`row-click ${openName === s.name ? 'row-active' : ''}`}
                  title="点击展开 / 收起效力履历与英雄池"
                  onClick={() => setOpenName(openName === s.name ? '' : s.name)}
                >
                  <td><button className="player-name career-link" aria-expanded={openName === s.name}>
                    <span aria-hidden="true">{openName === s.name ? '▾' : '▸'}</span> {s.name}
                  </button></td>
                  <td>{rosterError ? '—' : s.current.length > 1
                    ? <span className="red-text" title={s.current.map((r) => r.team).join('、')}>同名待核对</span>
                    : s.current[0]?.team ?? <span className="dim">暂未登记</span>}</td>
                  <td>{s.mainTeam}</td>
                  <td className="num">{s.picks}</td>
                  <td>{s.picks ? <WrBar value={s.winRate} /> : '—'}</td>
                  <td className="num blue-text">{s.blueGames ? `${s.blueRate}%` : '—'}</td>
                  <td className="num red-text">{s.redGames ? `${s.redRate}%` : '—'}</td>
                  <td>
                    <div className="fg-chips">
                      {!s.picks && '—'}
                      {s.topHeroes.map((u) => (
                        <span className="stat-chip" key={u.heroId}
                          title={`${heroesById[u.heroId]?.name ?? u.heroId} · ${u.picks} 场 · 胜率 ${pct(u.wins, u.picks)}%`}>
                          <HeroAvatar hero={heroesById[u.heroId]} size={18} />
                          {heroesById[u.heroId]?.name ?? u.heroId}
                          <b>{u.picks}</b>
                        </span>
                      ))}
                    </div>
                  </td>
                </tr>
                {openName === s.name && (
                  <tr className="player-pool-row">
                    <td colSpan={8}>
                      <PlayerPoolBox s={s} heroesById={heroesById} />
                    </td>
                  </tr>
                )}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      </div>
      {q && (
        <div className="mini-note" style={{ textAlign: 'center' }}>
          搜索匹配 {matched.length} 名选手
          {!matched.length && Object.values(filters).some(Boolean) && '，可清除顶部筛选后再查其他赛事的登记记录。'}
        </div>
      )}
      {(remaining > 0 || visCount > HERO_PAGE) && (
        <div className="table-foot">
          {remaining > 0 && (
            <button className="btn btn-ghost btn-sm" onClick={() => setVisCount((v) => v + HERO_STEP)}>
              显示后 {Math.min(HERO_STEP, remaining)} 名选手（剩余 {remaining}）
            </button>
          )}
          {visCount > HERO_PAGE && (
            <button className="btn btn-ghost btn-sm" onClick={() => setVisCount(HERO_PAGE)}>收起</button>
          )}
        </div>
      )}
    </Section>
  );
}

/* ---- 履历始终按全量赛事展示，下方英雄池保留页面筛选 ---- */
function PlayerPoolBox({ s, heroesById }) {
  const heroes = [...s.heroUse.values()].sort((a, b) => b.picks - a.picks);
  const teams = [...s.teamUse.entries()].sort((a, b) => b[1] - a[1]);
  const top = heroes[0];
  return (
    <div className="player-pool-box">
      <div className="sub-title">效力履历 <span className="dim">· 全部赛事</span></div>
      <table className="career-table">
        <thead>
          <tr><th>赛事</th><th>效力战队</th><th>登记位置</th><th>出场</th><th>胜 / 负</th><th>胜率</th></tr>
        </thead>
        <tbody>
          {s.history.map((r) => (
            <tr key={r.eventId + '/' + r.teamId}>
              <td>{r.event}</td>
              <td>{r.team} {s.current.includes(r) && <span className="tag-done">当前登记</span>}</td>
              <td>{r.position ?? '—'}</td>
              <td>{r.picks} 局</td>
              <td>{r.picks ? `${r.wins} / ${r.picks - r.wins}` : '—'}</td>
              <td>{r.picks ? `${pct(r.wins, r.picks)}%` : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="sub-title">英雄池 <span className="dim">· 当前筛选</span></div>
      {!s.picks ? <span className="dim">当前筛选下尚未出场</span> : (
        <div className="player-pool-summary">
          <b>{s.name}</b> · 出场 {s.picks} 局 · 胜率 {s.winRate}% · 英雄池 {heroes.length} 名英雄
          {teams.length > 0 && <> · 效力：{teams.map(([t, n]) => `${t}（${n} 局）`).join('、')}</>}
          {top && <> · 最常用：{heroesById[top.heroId]?.name ?? top.heroId}（{top.picks} 场 {pct(top.wins, top.picks)}%）</>}
        </div>
      )}
      <div className="fg-chips">
        {heroes.map((u, i) => {
          const wr = pct(u.wins, u.picks);
          return (
            <span className={`stat-chip ${i === 0 ? 'hero-top' : ''}`} key={u.heroId}
              title={`${heroesById[u.heroId]?.name ?? u.heroId} · ${u.picks} 场 · 胜率 ${wr}% · 占该选手出场 ${pct(u.picks, s.picks)}%`}>
              <HeroAvatar hero={heroesById[u.heroId]} size={18} />
              {heroesById[u.heroId]?.name ?? u.heroId}
              <b>{u.picks}</b>
              <span className={wr >= 60 ? 'delta-up' : wr < 40 ? 'delta-down' : 'dim'}>{wr}%</span>
            </span>
          );
        })}
      </div>
    </div>
  );
}

/* ================= 赛事分析（需求 8） ================= */

/** 两组样本的变化对比表（英雄 Ban-Pick 率 + 组合出现率 + 英雄平均楼层），轮次对比共用 */
function ShiftTables({ labelA, labelB, heroShift, comboShift, floorShift = [], heroesById }) {
  return (
    <>
    <div className="two-col">
      <div>
        <div className="sub-title">英雄 Ban-Pick 率变化 TOP（{labelA} → {labelB}）</div>
        {heroShift.length === 0 ? <div className="empty-hint">样本不足（英雄需两组 Pick+Ban 各 ≥3 次）</div> : (
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>英雄</th><th>{labelA}</th><th>{labelB}</th><th>变化</th></tr></thead>
              <tbody>
                {heroShift.map((r) => (
                  <tr key={r.heroId}>
                    <td><HeroName heroesById={heroesById} id={r.heroId} /></td>
                    <td className="num">{r.bpA}%（{r.totalA} 次）</td>
                    <td className="num">{r.bpB}%（{r.totalB} 次）</td>
                    <td className={`num ${r.diff > 0 ? 'delta-up' : 'delta-down'}`}>
                      {r.diff > 0 ? '▲' : '▼'} {Math.abs(r.diff)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <div>
        <div className="sub-title">组合出现率变化 TOP（{labelA} → {labelB}）</div>
        {comboShift.length === 0 ? <div className="empty-hint">样本不足（组合需两组各出现 ≥2 次）</div> : (
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>组合</th><th>{labelA}</th><th>{labelB}</th><th>变化</th></tr></thead>
              <tbody>
                {comboShift.map((r) => (
                  <tr key={r.key}>
                    <td className="combo-cell">
                      <HeroName heroesById={heroesById} id={r.heroA} size={22} />
                      <span className="combo-plus">+</span>
                      <HeroName heroesById={heroesById} id={r.heroB} size={22} />
                    </td>
                    <td className="num">{r.rateA}%（{r.picksA} 次）</td>
                    <td className="num">{r.rateB}%（{r.picksB} 次）</td>
                    <td className={`num ${r.diff > 0 ? 'delta-up' : 'delta-down'}`}>
                      {r.diff > 0 ? '▲' : '▼'} {Math.abs(r.diff)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>

    <div style={{ marginTop: 12 }}>
      <div className="sub-title">英雄平均楼层变化 TOP（{labelA} → {labelB}）</div>
      <FloorShiftTable rows={floorShift} labelA={labelA} labelB={labelB} heroesById={heroesById} />
    </div>
    </>
  );
}

/** 英雄平均楼层变化表（轮次/赛段对比与不同赛事对比共用），行数据来自 floorShiftRows */
function FloorShiftTable({ rows, labelA, labelB, heroesById }) {
  if (rows.length === 0) return <div className="empty-hint">样本不足（英雄需两组各 Pick ≥2 次）</div>;
  return (
    <div className="table-wrap">
      <table className="data-table">
        <thead><tr><th>英雄</th><th>{labelA}</th><th>{labelB}</th><th>变化</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.heroId}>
              <td><HeroName heroesById={heroesById} id={r.heroId} /></td>
              <td className="num">{r.avgA} 楼（{r.picksA} 次）</td>
              <td className="num">{r.avgB} 楼（{r.picksB} 次）</td>
              <td className={`num ${r.diff > 0 ? 'delta-up' : 'delta-down'}`}
                title={r.diff < 0 ? '平均楼层下降 = 更早被选（向 1 楼移动）' : '平均楼层上升 = 更晚被选'}>
                {r.diff === 0 ? '±0' : `${r.diff > 0 ? '▲' : '▼'} ${Math.abs(r.diff)}`}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** 组合出现率变化表（不同赛事对比）：两英雄（comboShiftRows）/三英雄（trioShiftRows）共用 */
function ComboChangeTable({ rows, labelA, labelB, heroesById, trio }) {
  if (rows.length === 0) return <div className="empty-hint">样本不足（组合需两侧各出现 ≥2 次）</div>;
  return (
    <div className="table-wrap">
      <table className="data-table">
        <thead><tr><th>组合</th><th>{labelA}</th><th>{labelB}</th><th>变化</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <td className="combo-cell">
                {(trio ? r.heroes : [r.heroA, r.heroB]).map((h, i) => (
                  <React.Fragment key={h}>
                    {i > 0 && <span className="combo-plus">+</span>}
                    <HeroName heroesById={heroesById} id={h} size={trio ? 20 : 22} />
                  </React.Fragment>
                ))}
              </td>
              <td className="num">{r.rateA}%（{r.picksA} 次）</td>
              <td className="num">{r.rateB}%（{r.picksB} 次）</td>
              <td className={`num ${r.diff > 0 ? 'delta-up' : 'delta-down'}`}
                title={r.diff < 0 ? '出现率下降' : '出现率上升'}>
                {r.diff === 0 ? '±0' : `${r.diff > 0 ? '▲' : '▼'} ${Math.abs(r.diff)}`}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ---- 轮次对比（按系列赛备注分组） ---- */
const ROUND_PRESETS = [
  { label: '第一轮 ↔ 第二轮', a: 'r1', b: 'r2' },
  { label: '第二轮 ↔ 第三轮', a: 'r2', b: 'r3' },
  { label: '第三轮 ↔ 季后赛', a: 'r3', b: 'po' },
  { label: '常规赛 ↔ 季后赛', a: 'regular', b: 'po' },
];

function RoundCompareSection({ games, allGames, heroesById }) {
  // 轮次归属在完整数据上计算（allGames）：边界场被上方筛选掉也不影响归属；
  // 各赛事独立判定，不跨赛事继承。非默认赛段（年度总决赛的擂台赛/突围赛/淘汰赛）
  // 从全量数据发现、按值直接分组，动态并入选项与预设
  const defs = useMemo(() => roundDefs(allGames), [allGames]);
  const customs = useMemo(() => defs.filter((d) => d.custom), [defs]);
  const groups = useMemo(() => groupByRound(games, allGames), [games, allGames]);
  // 预设按钮只在两端分组都有数据时显示——按当前赛事范围过滤，
  // 年度总决赛下不会出现"第一轮↔第二轮"这类无关预设，某赛段未开打时其预设也不显示
  const presets = useMemo(() => {
    const has = (k) => groups.get(k)?.length > 0;
    return [
      ...ROUND_PRESETS,
      ...customs.slice(0, -1).map((d, i) => ({ label: `${d.label} ↔ ${customs[i + 1].label}`, a: d.key, b: customs[i + 1].key })),
    ].filter((p) => has(p.a) && has(p.b));
  }, [customs, groups]);
  const avail = useMemo(() => defs.filter((d) => groups.get(d.key).length > 0), [defs, groups]);
  const keyList = avail.map((d) => d.key);
  const [roundA, setRoundA] = useState('');
  const [roundB, setRoundB] = useState('');
  const labelOf = (k) => defs.find((d) => d.key === k)?.label || k;

  // 默认选中"第一轮 → 第二轮"；组不存在时顺延到可用组，避免死选项
  const effA = keyList.includes(roundA) ? roundA : (keyList.includes('r1') ? 'r1' : keyList[0] || '');
  const effB = keyList.includes(roundB) ? roundB : (keyList.includes('r2') ? 'r2' : keyList.find((k) => k !== effA) || effA);

  const mk = (gs) => ({ n: gs.length, stats: heroStats(gs), combos: globalComboStats(gs), blueWins: gs.filter((g) => g.winnerSide === 'blue').length });
  const A = useMemo(() => mk(groups.get(effA) || []), [groups, effA]);
  const B = useMemo(() => mk(groups.get(effB) || []), [groups, effB]);
  const heroShift = useMemo(() => (A.n > 0 && B.n > 0 ? heroShiftRows(A.stats, A.n, B.stats, B.n) : []), [A, B]);
  const comboShift = useMemo(() => (A.n > 0 && B.n > 0 ? comboShiftRows(A.combos, A.n, B.combos, B.n) : []), [A, B]);
  const floorShift = useMemo(() => (A.n > 0 && B.n > 0 ? floorShiftRows(A.stats, B.stats) : []), [A, B]);

  return (
    <Section
      title={customs.length
        ? `轮次 / 赛段对比（常规赛轮次 ↔ 季后赛 ↔ ${customs.map((d) => d.label).join(' / ')}）`
        : '轮次对比（常规赛第一轮/第二轮/第三轮 ↔ 季后赛）'}
    >
      {presets.length > 0 && (
        <div className="filter-inline" style={{ marginBottom: 10 }}>
          {presets.map((p) => (
            <button key={p.label} className="btn btn-ghost btn-sm" onClick={() => { setRoundA(p.a); setRoundB(p.b); }}>{p.label}</button>
          ))}
        </div>
      )}
      <div className="filter-inline" style={{ marginBottom: 10 }}>
        <span className="filter-label">对比</span>
        <select value={effA} onChange={(e) => setRoundA(e.target.value)}>
          {avail.map((d) => <option key={d.key} value={d.key}>{d.label}（{groups.get(d.key).length} 局）</option>)}
        </select>
        <span className="filter-label">→</span>
        <select value={effB} onChange={(e) => setRoundB(e.target.value)}>
          {avail.map((d) => <option key={d.key} value={d.key} disabled={d.key === effA}>{d.label}（{groups.get(d.key).length} 局）</option>)}
        </select>
        {A.n > 0 && B.n > 0 && (
          <>
            <span className="stat-chip">{labelOf(effA)}：{A.n} 局 · 蓝方胜率 {pct(A.blueWins, A.n)}%</span>
            <span className="stat-chip">{labelOf(effB)}：{B.n} 局 · 蓝方胜率 {pct(B.blueWins, B.n)}%</span>
          </>
        )}
      </div>
      {A.n === 0 || B.n === 0 ? (
        <div className="empty-hint">两组中至少一组暂无对局</div>
      ) : (
            <ShiftTables labelA={labelOf(effA)} labelB={labelOf(effB)} heroShift={heroShift} comboShift={comboShift} floorShift={floorShift} heroesById={heroesById} />
      )}
      <div className="mini-note">
        轮次按区间划分：从备注「第一轮」的那场系列赛起、到备注「第二轮」的那场之前的所有比赛都算第一轮（其余轮次同理）；季后赛从首场季后赛系列赛（赛段=季后赛或备注含季后赛/总决赛）起。只给系列赛起始处标注轮次即可，无需逐场备注。第一个标记之前的对局归入「未标注轮次」（不计入常规赛合计）。**特殊赛制赛事（如年度总决赛）不走备注轮次，直接按系列赛「赛段」值分组**（擂台赛/突围赛/淘汰赛，在录入/编辑时选择）。轮次归属按各赛事独立判定、在完整数据上计算（上方筛选不影响归属）。Ban-Pick 率 = (Pick+Ban) ÷ 2×该组局数，组合出现率分母 = 该组局数；英雄需两组 Pick+Ban 各 ≥3 次、组合各 ≥2 次才参与排名；楼层变化按两组各 Pick ≥2 次的英雄、以平均楼层差排序（▼ = 更早被选，向 1 楼移动）。
      </div>
    </Section>
  );
}
function EventTab({ games, allGames, heroesById }) {
  // 赛事分组基于全部数据（allGames）：不受上方筛选影响（默认筛选=当前赛事时仍能看到全部赛事的对比）。
  // 赛事增多后全量平铺放不下也看不清，改为一次选两个赛事对比
  const byEvent = useMemo(() => {
    const m = new Map();
    for (const g of allGames) {
      if (!m.has(g.eventId)) m.set(g.eventId, { id: g.eventId, name: g.event, games: [] });
      m.get(g.eventId).games.push(g);
    }
    return [...m.values()];
  }, [allGames]);

  // 各赛事按最近比赛日期排序（早 → 晚）：选择器选项顺序与默认值（最近的两个）的依据
  const eventsByDate = useMemo(() => [...byEvent].sort((a, b) => {
    const last = (ev) => ev.games.reduce((mx, g) => (g.date > mx ? g.date : mx), '');
    return last(a).localeCompare(last(b)) || a.id - b.id;
  }), [byEvent]);
  const [pickA, setPickA] = useState('');
  const [pickB, setPickB] = useState('');
  const [stageA, setStageA] = useState(''); // '' = 该赛事全部赛段
  const [stageB, setStageB] = useState('');
  const findEv = (v) => eventsByDate.find((e) => String(e.id) === v);
  const effA = findEv(pickA)?.id ?? (eventsByDate[eventsByDate.length - 2] ?? eventsByDate[eventsByDate.length - 1])?.id;
  const effB = findEv(pickB)?.id ?? eventsByDate[eventsByDate.length - 1]?.id;

  // 每个赛事的赛段分组（供对比范围细分，如 夏季赛·季后赛 vs 年度总决赛·擂台赛）；
  // 排序：默认赛段在前（常规赛/季后赛），特殊赛段按固有赛制顺序（擂台→突围→淘汰）
  const stageGroupsByEvent = useMemo(() => {
    const m = new Map(); // eventId -> Map(stage -> games[])
    for (const g of allGames) {
      const st = String(g.stage || '');
      if (!st) continue; // 空赛段只在"全部赛段"口径下可见
      if (!m.has(g.eventId)) m.set(g.eventId, new Map());
      const sm = m.get(g.eventId);
      if (!sm.has(st)) sm.set(st, []);
      sm.get(st).push(g);
    }
    const orderOf = (s) => {
      const d = DEFAULT_STAGES.indexOf(s);
      if (d !== -1) return d;
      const c = CUSTOM_STAGE_ORDER.indexOf(s);
      return c === -1 ? 90 + s.charCodeAt(0) % 10 : DEFAULT_STAGES.length + c;
    };
    for (const [eid, sm] of m) m.set(eid, new Map([...sm.entries()].sort((a, b) => orderOf(a[0]) - orderOf(b[0]))));
    return m;
  }, [allGames]);
  const stagesOf = (eid) => [...(stageGroupsByEvent.get(eid)?.entries() ?? [])];
  // 赛段值不在该赛事列表时回退全部；单赛事也允许 B 侧选赛段（同赛事不同赛段互比）
  const effStageA = stagesOf(effA).some(([s]) => s === stageA) ? stageA : '';
  const effStageB = stagesOf(effB).some(([s]) => s === stageB) ? stageB : '';

  // 构建两侧对比范围（side）：同一赛事的不同赛段也可互比（如 常规赛 vs 季后赛）；
  // 两侧完全相同（赛事+赛段）时去重为单侧展示
  const sideOf = (eid, stage) => {
    const ev = byEvent.find((e) => e.id === eid);
    if (!ev) return null;
    const games = stage ? (stageGroupsByEvent.get(eid)?.get(stage) ?? []) : ev.games;
    return { key: `${eid}:${stage || 'all'}`, name: stage ? `${ev.name}·${stage}` : ev.name, games };
  };
  const selEvents = useMemo(() => {
    const seen = new Set();
    return [sideOf(effA, effStageA), sideOf(effB, effStageB)]
      .filter(Boolean)
      .filter((s) => (seen.has(s.key) ? false : (seen.add(s.key), true)));
  }, [byEvent, stageGroupsByEvent, effA, effB, effStageA, effStageB]);

  // ---- 不同赛事对比 ----
  const eventSummaries = useMemo(() => selEvents.map((ev) => {
    const n = ev.games.length;
    const hs = [...heroStats(ev.games).values()];
    const bpOf = (s) => pct(s.picks + s.bans, n * 2);
    const t0 = hs.filter((s) => s.picks + s.bans >= 5 && bpOf(s) >= 40)
      .sort((a, b) => bpOf(b) - bpOf(a)).slice(0, 6);
    const mustBan = hs.filter((s) => s.bans >= 3 && pct(s.bans, n * 2) >= 40)
      .sort((a, b) => b.bans - a.bans).slice(0, 6);
    const combos = [...globalComboStats(ev.games).values()].sort((a, b) => b.picks - a.picks).slice(0, 6);
    return { ...ev, t0, mustBan, combos };
  }), [selEvents]);

  const compare = useMemo(() => {
    const per = selEvents.map((ev) => {
      const n = ev.games.length;
      const stats = heroStats(ev.games);
      const heroes = [...stats.values()]
        .filter((s) => s.picks + s.bans > 0)
        .map((s) => ({ ...s, bp: pct(s.picks + s.bans, n * 2), winRate: pct(s.pickWins, s.picks) }))
        .sort((a, b) => b.bp - a.bp)
        .slice(0, 10);
      return { id: ev.key, name: ev.name, heroes, stats, n };
    });
    const mkRow = (heroId) => {
      const row = { heroId };
      for (const col of per) {
        // 单元格查全量统计显示真实 BP率/胜率（存数值，'—' 在渲染时给）
        const s = col.stats.get(heroId);
        const used = s && s.picks + s.bans > 0;
        row[`bp_${col.id}`] = used ? pct(s.picks + s.bans, col.n * 2) : null;
        row[`wr_${col.id}`] = s && s.picks > 0 ? pct(s.pickWins, s.picks) : null;
      }
      return row;
    };
    let rows;
    if (per.length === 2) {
      // 两侧各出场（Pick+Ban）≥3 次的英雄，按 BP率 变化幅度排序（用户要看变化，不再按 TOP10 并集）
      const [X, Y] = per;
      const cand = [];
      for (const [heroId, sY] of Y.stats) {
        const sX = X.stats.get(heroId);
        if (!sX || sX.picks + sX.bans < 3 || sY.picks + sY.bans < 3) continue;
        cand.push({ heroId, diff: pct(sY.picks + sY.bans, Y.n * 2) - pct(sX.picks + sX.bans, X.n * 2) });
      }
      rows = cand.sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff)).slice(0, 15).map((c) => mkRow(c.heroId));
    } else {
      // 单侧展示：按 BP率 TOP10（无可比变化）
      rows = per[0].heroes.map((h) => mkRow(h.heroId));
    }
    return { per, rows };
  }, [selEvents]);

  // 跨赛事楼层变化：所选 A/B 两赛事各 Pick≥2 次的英雄平均楼层对比（per 顺序与 selEvents 一致）
  const floorShift = useMemo(() => (
    compare.per.length === 2 ? floorShiftRows(compare.per[0].stats, compare.per[1].stats) : []
  ), [compare]);

  // 跨赛事组合变化：两/三英雄组合在两侧各出现 ≥2 次，按出现率差值排序（selEvents 与 per 同序）
  const comboShift = useMemo(() => (selEvents.length === 2
    ? comboShiftRows(globalComboStats(selEvents[0].games), selEvents[0].games.length, globalComboStats(selEvents[1].games), selEvents[1].games.length)
    : []), [selEvents]);
  const trioShift = useMemo(() => (selEvents.length === 2
    ? trioShiftRows(globalTrioStats(selEvents[0].games), selEvents[0].games.length, globalTrioStats(selEvents[1].games), selEvents[1].games.length)
    : []), [selEvents]);

  // 本 tab 的不同赛事对比基于全量数据，仅在完全无数据时置空；筛选无结果时轮次区块自行提示
  if (allGames.length === 0) return <div className="panel empty-hint">暂无任何对局数据</div>;

  return (
    <>
      <RoundCompareSection games={games} allGames={allGames} heroesById={heroesById} />

      <Section
        title="不同赛事对比"
        extra={
          <>
            <span className="filter-label">对比</span>
            <select value={String(effA ?? '')} onChange={(e) => { setPickA(e.target.value); setStageA(''); }}>
              {eventsByDate.map((ev) => <option key={ev.id} value={ev.id}>{ev.name}（{ev.games.length} 局）</option>)}
            </select>
            <select value={effStageA} onChange={(e) => setStageA(e.target.value)} title="可选：只对比该赛事的某个赛段">
              <option value="">全部赛段</option>
              {stagesOf(effA).map(([st, gs]) => <option key={st} value={st}>{st}（{gs.length} 局）</option>)}
            </select>
            <span className="filter-label">→</span>
            <select value={String(effB ?? '')} onChange={(e) => { setPickB(e.target.value); setStageB(''); }}>
              {eventsByDate.map((ev) => <option key={ev.id} value={ev.id}>{ev.name}（{ev.games.length} 局）</option>)}
            </select>
            <select value={effStageB} onChange={(e) => setStageB(e.target.value)} title="可选：只对比该赛事的某个赛段">
              <option value="">全部赛段</option>
              {stagesOf(effB).map(([st, gs]) => <option key={st} value={st}>{st}（{gs.length} 局）</option>)}
            </select>
          </>
        }
      >
        {eventSummaries.map((ev) => (
          <div className="event-summary" key={ev.key}>
            <div className="sub-title">{ev.name}（{ev.games.length} 局）</div>
            <div className="three-col">
              <div>
                <div className="mini-note" title="Ban-Pick 率 ≥ 40%（Pick+Ban ≥ 5 次）视为版本 T0 级。常规局 BP 率上限为 50%：每局每英雄最多出场 1 次（被ban或被选二选一），分母为 2×局数；巅峰对决盲选局双方可同选，单局最高 100%">T0 候选（Ban-Pick率≥40%）</div>
                {ev.t0.length === 0 ? <div className="empty-hint">暂无</div> : (
                  <div className="chip-list">
                    {ev.t0.map((s) => (
                      <span className="stat-chip" key={s.heroId}>
                        <HeroAvatar hero={heroesById[s.heroId]} size={18} />
                        {heroesById[s.heroId]?.name ?? s.heroId}
                        <b>{pct(s.picks + s.bans, ev.games.length * 2)}%</b>
                      </span>
                    ))}
                  </div>
                )}
              </div>
              <div>
                <div className="mini-note" title="Ban 率 ≥ 40%（Ban ≥ 3 次）视为非 Ban 必选倾向">非 Ban 必选倾向（Ban率≥40%）</div>
                {ev.mustBan.length === 0 ? <div className="empty-hint">暂无</div> : (
                  <div className="chip-list">
                    {ev.mustBan.map((s) => (
                      <span className="stat-chip" key={s.heroId}>
                        <HeroAvatar hero={heroesById[s.heroId]} size={18} />
                        {heroesById[s.heroId]?.name ?? s.heroId}
                        <b>{pct(s.bans, ev.games.length * 2)}%</b>
                      </span>
                    ))}
                  </div>
                )}
              </div>
              <div>
                <div className="mini-note">热门组合 TOP6</div>
                {ev.combos.length === 0 ? <div className="empty-hint">暂无</div> : (
                  <div className="chip-list">
                    {ev.combos.map((c) => (
                      <span className="stat-chip" key={`${c.heroA}|${c.heroB}`}>
                        <HeroAvatar hero={heroesById[c.heroA]} size={18} />
                        {heroesById[c.heroA]?.name ?? c.heroA}
                        <span className="combo-plus">+</span>
                        <HeroAvatar hero={heroesById[c.heroB]} size={18} />
                        {heroesById[c.heroB]?.name ?? c.heroB}
                        <b>{c.picks}</b>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        ))}

        <div className="sub-title" style={{ marginTop: 14 }}>英雄 Ban-Pick 率 / 胜率 跨赛事对比</div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>英雄</th>
                {compare.per.map((col) => (
                  <th key={col.id} colSpan={2}>{col.name}</th>
                ))}
              </tr>
              <tr>
                <th></th>
                {compare.per.map((col) => (
                  <React.Fragment key={col.id}>
                    <th className="mini-note">BP率</th>
                    <th className="mini-note">胜率</th>
                  </React.Fragment>
                ))}
              </tr>
            </thead>
            <tbody>
              {compare.rows.map((r) => {
                const aCol = compare.per[0];
                const bCol = compare.per[compare.per.length - 1]; // B 赛事列：附与 A 的差值箭头
                const cell = (v) => (v == null ? '—' : `${v}%`);
                const delta = (b, a) => {
                  if (b == null || a == null || b === a) return null;
                  const d = Math.round((b - a) * 10) / 10;
                  return <span className={d > 0 ? 'delta-up' : 'delta-down'} style={{ marginLeft: 4 }}>{d > 0 ? '▲' : '▼'}{Math.abs(d)}</span>;
                };
                const isB = compare.per.length === 2 && bCol;
                return (
                  <tr key={r.heroId}>
                    <td><HeroName heroesById={heroesById} id={r.heroId} /></td>
                    {compare.per.map((col) => (
                      <React.Fragment key={col.id}>
                        <td className="num blue-text">
                          {cell(r[`bp_${col.id}`])}
                          {isB && col.id === bCol.id && delta(r[`bp_${bCol.id}`], r[`bp_${aCol.id}`])}
                        </td>
                        <td className="num">
                          {cell(r[`wr_${col.id}`])}
                          {isB && col.id === bCol.id && delta(r[`wr_${bCol.id}`], r[`wr_${aCol.id}`])}
                        </td>
                      </React.Fragment>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {compare.per.length === 2 && (
          <>
            <div className="sub-title" style={{ marginTop: 14 }}>英雄平均楼层变化 TOP（{compare.per[0].name} → {compare.per[1].name}）</div>
            <FloorShiftTable rows={floorShift} labelA={compare.per[0].name} labelB={compare.per[1].name} heroesById={heroesById} />
            <div className="sub-title" style={{ marginTop: 14 }}>两英雄组合出现率变化 TOP（{compare.per[0].name} → {compare.per[1].name}）</div>
            <ComboChangeTable rows={comboShift} labelA={compare.per[0].name} labelB={compare.per[1].name} heroesById={heroesById} />
            <div className="sub-title" style={{ marginTop: 14 }}>三英雄组合出现率变化 TOP（{compare.per[0].name} → {compare.per[1].name}）</div>
            <ComboChangeTable rows={trioShift} labelA={compare.per[0].name} labelB={compare.per[1].name} heroesById={heroesById} trio />
          </>
        )}
        <div className="mini-note">一次对比两个范围（默认最近两个赛事的全部赛段，可细分到具体赛段，如 夏季赛·季后赛 vs 年度总决赛·擂台赛；同赛事不同赛段也可互比）。表行为两侧各出场（Pick+Ban）≥3 次的英雄，按 BP率 变化幅度排序（最多 15 名）；单元格显示该英雄在该侧的真实 BP率/胜率，「—」= 未出场。楼层变化表按两侧各 Pick ≥2 次的英雄、以平均楼层差排序（▼=右侧更早被选）；两/三英雄组合变化表按两侧各出现 ≥2 次的组合、以出现率差值排序（分母为该侧局数）；右侧列附与左侧的差值箭头（▲上升 ▼下降）。本区块基于全部赛事数据，不受上方筛选影响。</div>
      </Section>
    </>
  );
}
