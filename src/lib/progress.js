import { STAGES } from '../models/Chapter.js';

/** 0..1 completion of one stage (class notes / sheet / pyq / short notes). */
export function stageFraction(stage) {
  if (!stage) return 0;
  if (stage.status === 'done') return 1;
  if (stage.totalCount > 0) return Math.min(1, (stage.doneCount || 0) / stage.totalCount);
  return stage.status === 'doing' ? 0.5 : 0;
}

export function doneLectureNos(ch) {
  return (ch.lectures || [])
    .filter((l) => l.done && l.no >= 1 && l.no <= ch.totalLectures)
    .map((l) => l.no)
    .sort((a, b) => a - b);
}

export function lastLectureAt(ch) {
  let last = null;
  for (const l of ch.lectures || []) {
    if (l.done && l.doneAt && (!last || l.doneAt > last)) last = l.doneAt;
  }
  return last;
}

export function coreComplete(ch) {
  return doneLectureNos(ch).length === ch.totalLectures &&
    ch.stages?.sheet?.status === 'done' && ch.stages?.shortNotes?.status === 'done';
}

function stageView(st) {
  return {
    status: st?.status || 'todo',
    doneCount: st?.doneCount || 0,
    totalCount: st?.totalCount || 0,
    updatedAt: st?.updatedAt || null,
  };
}

/** Shape a chapter for the API. `detail` includes per-lecture info. */
export function chapterView(ch, weights, { detail = false } = {}) {
  const doneNos = doneLectureNos(ch);
  const view = {
    id: String(ch._id),
    key: ch.key,
    classLevel: ch.classLevel,
    subject: ch.subject,
    branch: ch.branch,
    name: ch.name,
    order: ch.order,
    totalLectures: ch.totalLectures,
    lecturesDone: doneNos.length,
    ongoing: doneNos.length < ch.totalLectures && (Boolean(ch.started) || doneNos.length > 0),
    doneNos,
    lastLectureAt: lastLectureAt(ch),
    stages: Object.fromEntries(STAGES.map((s) => [s, stageView(ch.stages?.[s])])),
    note: ch.note || '',
    practiceSets: ch.practiceSets || [],
    coreComplete: coreComplete(ch),
    datedNos: (ch.lectures || []).filter((l) => l.done && (l.doneAt || l.doneOn)).map((l) => l.no),
    score: Math.round(100 * doneNos.length / ch.totalLectures),
    updatedAt: ch.updatedAt,
  };
  if (detail) {
    view.lectures = Array.from({ length: ch.totalLectures }, (_, i) => {
      const l = (ch.lectures || []).find((x) => x.no === i + 1);
      return {
        no: i + 1,
        done: Boolean(l?.done),
        doneAt: l?.doneAt || null,
        doneOn: l?.doneOn || null,
        note: l?.note || '',
      };
    });
  }
  return view;
}
