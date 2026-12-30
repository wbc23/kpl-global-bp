import { DEFAULT_PLAYERS } from './data/constants.js';

// 只比较已有数据的赛事。没有比赛日期的赛事保留创建顺序中的位置，
// 其余按末场日期、同日系列赛 id 排序。名单编辑时间不决定赛季先后。
export function rosterEvents(rosters, matches) {
  const events = new Map();
  for (const r of rosters) events.set(r.eventId, { id: r.eventId, name: r.event });
  for (const m of matches) {
    const last = events.get(m.eventId);
    const id = m.seriesId ?? m.id;
    if (!last?.date || m.date > last.date || (m.date === last.date && id > last.lastId)) {
      events.set(m.eventId, { id: m.eventId, name: m.event, date: m.date, lastId: id });
    }
  }
  const ordered = [...events.values()].sort((a, b) => b.id - a.id);
  const played = ordered.filter((e) => e.date)
    .sort((a, b) => b.date.localeCompare(a.date) || b.lastId - a.lastId);
  let i = 0;
  return ordered.map((e) => e.date ? played[i++] : e);
}

function members(rosters) {
  const result = new Map();
  for (const r of rosters) {
    r.players.forEach((name, i) => {
      if (!result.has(name)) result.set(name, []);
      result.get(name).push({
        event: r.event, eventId: r.eventId, team: r.team.name, teamId: r.teamId,
        position: DEFAULT_PLAYERS[i] ?? '替补',
      });
    });
  }
  return result;
}

// 一人一条。追踪最近登记过该选手的赛事，不能只看最近一届（可能缺席）。
// 原队尚未交名单时不推断离队；已交名单时也只检查该队上一份名单，避免重复报离队。
export function rosterChanges(rosters, events, eventId) {
  const index = events.findIndex((e) => e.id === eventId);
  if (index < 0) return [];
  const current = rosters.filter((r) => r.eventId === eventId);
  const registered = new Set(current.map((r) => r.teamId));
  const now = members(current);
  const previous = new Map();
  const lastTeamEvent = new Map();
  for (const event of events.slice(index + 1)) {
    const past = rosters.filter((r) => r.eventId === event.id);
    for (const r of past) {
      if (!lastTeamEvent.has(r.teamId)) lastTeamEvent.set(r.teamId, r.eventId);
    }
    for (const [name, entries] of members(past)) {
      if (!previous.has(name)) previous.set(name, entries);
    }
  }
  const changes = [];
  for (const name of new Set([...now.keys(), ...previous.keys()])) {
    const before = previous.get(name) ?? [];
    const after = now.get(name) ?? [];
    if (!after.length && !before.some((p) => registered.has(p.teamId)
      && lastTeamEvent.get(p.teamId) === p.eventId)) continue;
    // 位置仅用于展示转会前后的登记信息。同队换位不计人员变动。
    let kind;
    if (before.length > 1 || after.length > 1) kind = 'conflict';
    else if (!before.length) kind = 'first';
    else if (!after.length) kind = 'pending';
    else if (before[0].teamId !== after[0].teamId) kind = 'move';
    else continue;
    changes.push({ name, before, after, kind });
  }
  return changes;
}

// 名单负责登记位置，实际逐局 Pick 负责战绩。即使事后更新大名单，也不改写历史出场。
export function playerCareers(rosters, games, events) {
  const byPlayer = new Map();
  const entry = (name, eventId, event, teamId, team) => {
    if (!byPlayer.has(name)) byPlayer.set(name, new Map());
    const history = byPlayer.get(name);
    const key = eventId + '/' + teamId;
    if (!history.has(key)) history.set(key, { eventId, event, teamId, team, position: null, picks: 0, wins: 0 });
    return history.get(key);
  };
  for (const [name, entries] of members(rosters)) {
    for (const r of entries) entry(name, r.eventId, r.event, r.teamId, r.team).position = r.position;
  }
  for (const g of games) {
    for (const side of ['blue', 'red']) {
      const t = g[side];
      for (const pick of t.picks) {
        if (!pick.player) continue;
        const row = entry(pick.player, g.eventId, g.event, t.teamId, t.teamName);
        row.picks += 1;
        if (side === g.winnerSide) row.wins += 1;
      }
    }
  }
  const order = new Map(events.map((e, i) => [e.id, i]));
  const result = new Map();
  for (const [name, records] of byPlayer) {
    const history = [...records.values()].sort((a, b) => order.get(a.eventId) - order.get(b.eventId));
    const current = history.filter((r) => r.eventId === events[0]?.id && r.position);
    result.set(name, { history, current });
  }
  return result;
}
