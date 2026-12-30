import { effRoster } from './checks.js';

export function firstFive(list) {
  return Array.from({ length: 5 }, (_, i) => list?.[i] ?? '');
}

export function outsideRoster(lineup, list) {
  if (!list) return [];
  return [...new Set(lineup.map((p) => p.trim()).filter((p) => p && !list.includes(p)))];
}

/** 新建录入专用。先找本赛事该队最近一场的末局，跨赛事历史只供手动选择。 */
export function lineupSuggestion(seriesList, eventId, teamId, list) {
  const result = { roster: firstFive(list), source: list ? 'roster' : null, last: null };
  if (!eventId || !teamId) return result;
  const matches = (seriesList ?? []).filter((s) => s.games.length
    && (s.team1.id === Number(teamId) || s.team2.id === Number(teamId)))
    .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
  const sameEvent = matches.find((s) => s.eventId === Number(eventId));
  const last = sameEvent ?? matches[0];
  if (!last) return result;
  const key = last.team1.id === Number(teamId) ? 'roster1' : 'roster2';
  const roster = effRoster(last.games.at(-1)[key], last[key]);
  if (!Array.isArray(roster) || roster.length !== 5 || !roster.every((p) => p?.trim())) return result;
  result.last = { roster, event: last.event, date: last.date, sameEvent: !!sameEvent };
  if (sameEvent) {
    result.roster = [...roster];
    result.source = 'match';
  }
  return result;
}
