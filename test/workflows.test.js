import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';

const port = Number(process.env.TEST_MONGO_PORT);
Object.assign(process.env, {
  MONGODB_URI: 'mongodb://127.0.0.1:' + (port || 27017) + '/jee_test_' + randomUUID().replaceAll('-', ''),
  JWT_SECRET: randomUUID(), TIMEZONE: 'Asia/Kolkata',
  STUDENT_NAME: 'Test student', VIEWER_NAME: 'Test mentor',
  STUDENT_EMAIL: 'student@example.org', VIEWER_EMAIL: 'mentor@example.org',
  STUDENT_PASSWORD: randomUUID(), VIEWER_PASSWORD: randomUUID(),
});
const { createApp } = await import('../src/app.js');
const { bootstrap, syncSyllabus } = await import('../src/lib/bootstrap.js');
const { todayStr, addDays, weekday } = await import('../src/lib/dates.js');
const { scheduleRows } = await import('../src/routes/schedule.js');
const { daySummary } = await import('../src/routes/daily.js');
const { SYLLABUS } = await import('../src/data/syllabus.js');

const chapter = (name, lectures = []) => {
  const c = SYLLABUS.find(c => c.name.startsWith(name));
  return { ...c, _id: c.key, lectures };
};
const watched = (no, doneOn = null) => ({ no, done: true, doneOn });
const forDay = (rows, date, subject) => rows.filter(r => r.date === date && r.subject === subject).map(r => r.no);

test('the entire syllabus is projected once, preserving all 12 provider dates and numbers', () => {
  const rows = scheduleRows(SYLLABUS.map(c => chapter(c.name)), '2026-12-22');
  assert.equal(rows.length, 414);
  assert.equal(new Set(rows.map(r => r.id)).size, 414);
  const live = rows.filter(r => r.live);
  assert.equal(live.length, 12);
  assert.equal(live[0].needsConfirmation, true);
  assert.equal(live[0].date, null);
  assert.equal(live[5].live.providerLesson, 7);
  assert.equal(live[5].no, 6);
  assert.equal(live.at(-1).date, '2027-01-15');
  assert.ok(live.slice(1).every(r => r.date === r.original));
  const planned = rows.filter(r => r.date);
  assert.equal(new Set(planned.map(r => r.subject + r.date)).size, planned.length);
});

test('extra Maths, missed Physics, edits and undated work change the next available slot independently', () => {
  const yesterday = '2026-12-22', today = '2026-12-23', tomorrow = '2026-12-24';
  const trig = chapter('Trigonometric', [watched(1), watched(2,yesterday), watched(3,yesterday)]);
  const com = chapter('Center of Mass', [1,2,3,4].map(n => watched(n)));
  const build = () => scheduleRows([trig,com], today);
  const rows = build();
  assert.deepEqual(forDay(rows,yesterday,'maths'), [2,3]);
  assert.deepEqual(forDay(rows,yesterday,'physics'), []);
  assert.deepEqual(forDay(rows,today,'maths'), [4]);
  assert.deepEqual(forDay(rows,tomorrow,'maths'), [5]);
  assert.deepEqual(forDay(rows,today,'physics'), [5]);
  assert.deepEqual(forDay(rows,tomorrow,'physics'), [6]);
  assert.ok(rows.filter(r => r.done && !r.doneOn).every(r => r.date === null));
  trig.lectures[1].done = false;
  assert.deepEqual(forDay(build(),today,'maths'), [2]);
  trig.lectures.push(watched(4,today), watched(6,today));
  assert.deepEqual(forDay(build(),today,'maths'), [4,6]);
  assert.deepEqual(forDay(build(),tomorrow,'maths'), [2]);
  trig.lectures[1].done = true;
  assert.deepEqual(forDay(build(),tomorrow,'maths'), [5]);
});

test('finish a chapter, cross a rest day and stop when the subject is done', () => {
  const first = chapter('Basic Motion', [watched(1),watched(2,'2026-12-26')]);
  const next = chapter('Newton');
  const rows = scheduleRows([next,first], '2026-12-26', 0);
  assert.equal(rows.find(r => !r.done).chapterId, next._id);
  assert.equal(rows.find(r => !r.done).date, '2026-12-28');
  assert.ok(scheduleRows([first], '2026-12-27').every(r => r.done));
});

test('missed Ionic recordings use free Chemistry days, leaving live dates fixed even on rest days', () => {
  const ionic = chapter('Ionic', [watched(1)]);
  const bonding = chapter('Chemical Bonding');
  const plan = () => scheduleRows([ionic,bonding], '2026-12-24', 5);
  const rows = plan();
  const recording = rows.find(r => r.live && r.no === 2);
  assert.equal(recording.original, '2026-12-23');
  assert.equal(recording.date, '2026-12-24');
  assert.deepEqual(forDay(rows,'2026-12-25','chemistry'), [3]);
  assert.equal(rows.find(r => !r.live).date, '2026-12-26');
  ionic.lectures.push(watched(2,'2026-12-24'));
  assert.deepEqual(forDay(plan(),'2026-12-24','chemistry'), [2]);
  assert.equal(plan().find(r => r.no === 2 && r.live).original, '2026-12-23');
  ionic.lectures[0].done = false;
  assert.equal(plan().find(r => r.live && r.no === 1).date, '2026-12-26');
});
test('unknown lecture time does not create a zero hour data point', () => {
  assert.equal(daySummary({date:'2026-12-21',lectures:[{subject:'physics'}]}).minutes,null);
  assert.equal(daySummary({date:'2026-12-21',lectures:[{subject:'physics',minutes:0}]}).minutes,0);
});

test('sleep uses the wake-up date and leaves study time untouched', () => {
  assert.equal(daySummary({date:'2026-12-22'}).sleep,null);
  const summary = daySummary({date:'2026-12-22', sleep:[
    {type:'night',start:'23:00',end:'07:30'},
    {type:'nap',start:'13:00',end:'14:00'},
    {type:'nap',start:'16:00',end:'17:00'},
  ]});
  assert.deepEqual(summary.sleep,{night:510,nap:120});
  assert.equal(summary.minutes,null);
  assert.equal(summary.sessionCount,0);
});

test('isolated study and planning workflow', { skip: !port }, async t => {
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 5000 });
  const server = createApp().listen(0, '127.0.0.1');
  t.after(async () => {
    server.close();
    await mongoose.disconnect();
  });
  await once(server, 'listening');
  await bootstrap();
  let token;
  async function request(path, method='GET', body, status=200) {
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api' + path, {
      method, headers: { 'Content-Type':'application/json', ...(token ? {Authorization:'Bearer ' + token} : {}) },
      body:JSON.stringify(body),
    });
    const data = await response.json();
    assert.equal(response.status,status,method+' '+path+' '+(data.error || ''));
    return data;
  }
  process.env.RENDER_GIT_COMMIT = '1234567890'.repeat(4);
  assert.equal((await request('/health')).build,'1234567');
  await request('/schedule','GET',undefined,401);
  const login = async role => (await request('/auth/login','POST',{
    email:process.env[role+'_EMAIL'],password:process.env[role+'_PASSWORD'],
  })).token;
  const student = await login('STUDENT');
  token = await login('VIEWER');
  const today = todayStr();
  await request('/settings/guidance','PUT',{guidance:'Focus on revision'});
  await request('/settings/guidance','PUT',{guidance:'a'.repeat(501)},400);
  await request('/settings','PUT',{targetMinutes:330,restDay:null,targetDate:'2027-03-31'});
  const plan = await request('/schedule');
  const ionic = plan.rows.find(r => r.live && r.no===1);
  const {chapters} = await request('/chapters');
  assert.equal(chapters.length,42);
  const ch = chapters.find(c=>c.id===ionic.chapterId);
  const path = '/chapters/'+ch.id;
  const baseline = {updatedAt:ch.updatedAt,numbers:[1],stages:{shortNotes:'doing'}};
  await request(path+'/baseline','PUT',baseline);
  await request(path+'/baseline','PUT',baseline,400);
  assert.equal((await request('/dashboard')).today.lectures,0);
  assert.equal((await request('/dashboard')).overall.doneLectures,1);
  const confirmed = (await request('/schedule')).rows.find(r => r.id === ionic.id);
  assert.equal(confirmed.done, true);
  assert.equal(confirmed.date, null);
  await request('/schedule','PUT',{mode:'skip'},404);
  const task = (await request('/tasks','POST',{title:'Ionic',date:today,subject:'chemistry',chapterId:ch.id,lecture:2},201)).task;
  assert.equal(task.mentor,true);
  await request(path+'/lectures/2','PUT',{done:true,date:addDays(today,1)},400);
  await request(path+'/lectures/2','PUT',{done:true,date:today,minutes:35});
  const logged = (await request('/schedule')).rows.find(r => r.live && r.no === 2);
  assert.equal(logged.done, true);
  assert.equal(logged.date, today);
  const countPath = path + '/lecture-count';
  const resize = (previousTotal,totalLectures,status=200) =>
    request(countPath,'PUT',{previousTotal,totalLectures},status);
  const total = ch.totalLectures;
  for (const invalid of [0,1,2.5,1001]) await resize(total,invalid,400);
  const expanded = (await resize(total,total+2)).chapter;
  assert.equal(expanded.lectures.length,total+2);
  assert.deepEqual(expanded.doneNos,[1,2]);
  await resize(total,total+1,400);
  await syncSyllabus();
  const courseRows = async () => (await request('/schedule')).rows.filter(r=>r.chapterId===ch.id);
  assert.equal((await courseRows()).length,total+2);
  assert.equal((await courseRows()).filter(r=>r.live).length,12);
  const last = path+'/lectures/'+(total+2);
  await request(last,'PUT',{note:'Keep'});
  await resize(total+2,total,400);
  await request(last,'PUT',{note:''});
  token = student;
  const reduced = (await resize(total+2,total)).chapter;
  assert.equal(reduced.lectures[1].doneOn,today);
  assert.equal((await courseRows()).length,total);
  await request(last,'PUT',{done:true},400);
  await request('/settings/guidance','PUT',{guidance:'Changed'},403);
  await request('/settings','PUT',{guidance:'Changed',targetMinutes:360});
  const settings = (await request('/settings')).settings;
  assert.equal(settings.guidance,'Focus on revision');
  assert.equal(settings.targetMinutes,360);
  assert.equal(settings.targetDate,'2027-03-31');
  assert.equal((await request('/tasks')).tasks[0].status,'done');
  await request(path+'/lectures/2','PUT',{date:today,minutes:45});
  await request(path+'/lectures/2','PUT',{done:true,date:today});
  assert.equal((await request('/daily/'+today)).day.lectures.length,1);
  await request('/daily/'+today+'/practice/1','PUT',{subject:'chemistry',chapterId:ch.id,done:true,type:'dpp',minutes:20,attempted:11,correct:9});
  const setTask = (await request('/tasks','POST',{title:'DPP',kind:'Practice set',subject:'chemistry',
    chapterId:ch.id,practice:1,date:today},201)).task;
  assert.equal((await request(path)).chapter.practiceSets[0].status,'done');
  await request('/daily/'+today+'/practice/1','PUT',{done:false});
  assert.equal((await request(path)).chapter.stages.sheet.status,'todo');
  await request(path+'/stages/sheet','PUT',{status:'done'});
  assert.equal((await request(path)).chapter.stages.sheet.status,'done');
  await request(path+'/stages/pyqMain','PUT',{status:'doing'});
  const updated = (await request(path+'/stages/pyqAdvanced','PUT',{status:'done'})).chapter;
  assert.equal(updated.stages.pyqMain.status,'doing');
  assert.equal(updated.stages.pyqAdvanced.status,'done');
  assert.equal(updated.stages.pyq.status,'todo');
  await request('/tasks/'+setTask._id,'PUT',{status:'dismissed'});
  assert.equal((await request(path)).chapter.stages.sheet.status,'done');
  await request('/daily/'+today+'/practice/1','PUT',{done:true});
  const {days} = await request('/daily?from='+today+'&to='+today);
  assert.equal(days[0].minutes,65);
  assert.equal(days[0].subjectStats.chemistry.correct,9);
  await request(path+'/lectures/2','PUT',{done:false});
  assert.equal((await request('/daily/'+today)).day.lectures.length,0);
  const undone = (await request('/schedule')).rows.find(r => r.id === logged.id);
  assert.equal(undone.done, false);
  assert.ok(undone.date >= today);
  assert.equal((await request('/tasks')).tasks[0].status,'todo');
  await request('/tasks/'+task._id,'PUT',{status:'done'});
  assert.equal((await request('/tasks')).tasks.find(t=>t._id===task._id).status,'done');
  assert.equal((await request('/daily/'+today)).day.lectures.length,0);
  await request('/tasks/'+task._id,'PUT',{status:'todo'});
  const simple = (await request('/tasks','POST',{title:'Review rotation',subject:'physics',date:today},201)).task;
  assert.equal(simple.mentor,false);
  await request('/tasks/'+simple._id,'PUT',{status:'done'});
  assert.equal((await request('/tasks')).tasks.find(t=>t._id===simple._id).status,'done');
  const sessions = '/daily/'+today+'/sessions';
  const analytics = (from, to) => '/daily/sessions?from='+from+'&to='+to;
  const range = analytics(today,today);
  const yesterday = addDays(today,-1);
  assert.deepEqual((await request(range)).sessions, []);
  await request(analytics(today,yesterday),'GET',undefined,400);
  await request(analytics('invalid',today),'GET',undefined,400);
  await request(analytics(today,addDays(today,1)),'GET',undefined,400);
  const lecture = {subject:'maths',topic:'Trigonometry',type:'lecture',start:'08:00',end:'09:30'};
  const practice = {subject:'physics',topic:'Centre of mass',type:'practice',start:'10:00',end:'11:15'};
  for (const patch of [{end:'08:00'}, {end:'07:50'}, {start:'25:00'}, {end:'08:60'}, {topic:' '},
    {subject:'unknown'}, {type:'invalid'}]) {
    await request(sessions,'POST',{...lecture,...patch},400);
  }
  await request('/daily/'+addDays(today,1)+'/sessions','POST',lecture,400);
  const before = (await request('/schedule')).rows;
  const active = '/daily/'+today+'/active-session';
  const start = {start:'00:00'};
  const { DailyLog } = await import('../src/models/DailyLog.js');
  const past = await DailyLog.create({ date:yesterday,activeSession:{ start:'22:00' } });
  assert.equal((await request('/daily/'+today)).day.unfinishedDate,yesterday);
  await request('/daily/'+yesterday+'/active-session/'+past.activeSession._id,'DELETE');
  assert.equal((await request('/daily/'+today)).day.unfinishedDate,null);
  await request(active,'POST',{start:'24:00'},400);
  await request('/daily/'+yesterday+'/active-session','POST',start,400);
  const draft = (await request(active,'POST',start,201)).day;
  assert.equal(draft.activeSession.start,start.start);
  assert.equal(draft.minutes,20); // Existing practice minutes only.
  assert.deepEqual((await request(range)).sessions,[]);
  await request(active,'POST',start,400);
  await request(sessions,'POST',lecture,400);
  const activeId = draft.activeSession.id;
  await request(sessions,'POST',{...lecture,activeId,topic:''},400);
  assert.deepEqual((await request('/daily/'+today)).day.activeSession,draft.activeSession);
  await request(active+'/'+activeId,'DELETE');
  const running = (await request(active,'POST',start,201)).day.activeSession;
  await request(active+'/'+activeId,'DELETE',undefined,400);
  await request(sessions,'POST',{...lecture,activeId},400);
  const finish = {...lecture,...start,end:'00:37',activeId:running.id};
  const finished = (await request(sessions,'POST',finish,201)).day;
  assert.equal(finished.activeSession,null);
  assert.equal(finished.minutes,37);
  assert.equal(finished.sessions[0].start,start.start);
  assert.deepEqual((await request(range)).sessions,[{date:today,subject:'maths',type:'lecture',minutes:37}]);
  await request(sessions,'POST',{...finish,start:'00:38',end:'00:50'},400);
  await request(active,'POST',start,400);
  await request(sessions+'/'+finished.sessions[0].id,'DELETE');
  const first = (await request(sessions,'POST',practice,201)).day.sessions[0];
  const saved = (await request(sessions,'POST',{...lecture,minutes:1234},201)).day;
  assert.equal(saved.minutes,165);
  assert.deepEqual((await request(range)).sessions, [
    {date:today,subject:'physics',type:'practice',minutes:75},
    {date:today,subject:'maths',type:'lecture',minutes:90},
  ]);
  assert.deepEqual((await request(analytics(yesterday,yesterday))).sessions, []);
  assert.deepEqual(saved.sessions.map(s => [s.start,s.minutes]),[['08:00',90],['10:00',75]]);
  assert.equal(saved.lectures.length,0);
  assert.deepEqual((await request('/schedule')).rows,before);
  await request(sessions,'POST',{...lecture,start:'09:25',end:'10:15'},400);
  await request(sessions+'/'+first.id,'PUT',{...practice,start:'09:29'},400);
  const readStats = async () => (await request('/daily?from='+today+'&to='+today)).days[0];
  const stats = await readStats();
  assert.equal(stats.minutes,165);
  assert.equal(stats.lectureMinutes,90);
  assert.equal(stats.practiceMinutes,75);
  assert.equal(stats.practiceDone,1);
  assert.equal(stats.subjectStats.maths.minutes,90);
  assert.equal(stats.subjectStats.physics.minutes,75);
  assert.equal(stats.subjectStats.chemistry.minutes,0);
  assert.equal(stats.subjectStats.chemistry.correct,9);
  token = await login('VIEWER');
  const edited = await request(sessions+'/'+first.id,'PUT',{...practice,start:'09:30',type:'revision'});
  assert.equal(edited.day.minutes,195);
  assert.equal((await request(analytics(yesterday,today))).sessions.find(s=>s.type==='revision').minutes,105);
  assert.equal((await readStats()).revision,105);
  assert.equal((await request('/dashboard')).today.minutes,195);
  await request(sessions+'/'+first.id,'DELETE');
  await request(sessions+'/'+first.id,'DELETE',undefined,404);
  await request(sessions+'/'+saved.sessions[0].id,'DELETE');
  assert.equal((await readStats()).minutes,20);
  assert.deepEqual((await request(range)).sessions, []);
  await request('/daily/'+today+'/practice/1','PUT',{done:false});
  await request(sessions,'POST',{...practice,type:'test'},201);
  const dashboard = await request('/dashboard');
  assert.equal(dashboard.streak.current,1);
  assert.equal(dashboard.today.lectures,0);
  assert.equal(dashboard.today.practiceDone,0);
  assert.equal(dashboard.heatmap.at(-1).sessions,1);
  const sleep = '/daily/'+yesterday+'/sleep';
  const night = {type:'night',start:'23:00',end:'07:30'};
  const nap = {type:'nap',start:'14:00',end:'16:00'};
  const recorded = (await request(sleep,'POST',{...night,minutes:30},201)).day.sleep[0];
  assert.equal(recorded.minutes,510);
  await request(sleep,'POST',night,400);
  await request(sleep,'POST',{...nap,start:'07:29'},400);
  await request(sleep,'POST',{...nap,start:'18:00'},400);
  await request(sleep,'POST',{...nap,start:'16:00'},400);
  await request(sleep,'POST',{...nap,type:'other'},400);
  await request(sleep,'POST',{...nap,end:'24:00'},400);
  await request('/daily/'+addDays(today,1)+'/sleep','POST',night,400);
  const prior = '/daily/'+addDays(today,-2)+'/sleep';
  await request(prior,'POST',{...nap,start:'22:30',end:'23:15'},400);
  const loggedNap = (await request(sleep,'POST',nap,201)).day.sleep[1];
  const sleepStats = async () => (await request('/daily?from='+yesterday+'&to='+yesterday)).days[0];
  assert.deepEqual((await sleepStats()).sleep,{night:510,nap:120});
  assert.equal((await sleepStats()).minutes,null);
  assert.deepEqual((await request(analytics(yesterday,yesterday))).sessions,[]);
  assert.equal((await request('/dashboard')).streak.current,1);
  token = student;
  const napPath = sleep+'/'+loggedNap.id;
  await request(napPath,'PUT',{...nap,end:'15:30'});
  assert.deepEqual((await sleepStats()).sleep,{night:510,nap:90});
  await request(napPath,'DELETE');
  await request(napPath,'DELETE',undefined,404);
  await request(sleep+'/'+recorded.id,'DELETE');
  assert.equal((await sleepStats()).sleep,null);
  const midnight = (await request('/daily/'+today+'/sleep','POST',{...night,end:'00:00'},201)).day;
  assert.equal(midnight.sleep[0].minutes,60);
  assert.equal(midnight.minutes,75);
  await request(sleep,'POST',{...nap,start:'22:00',end:'23:15'},400);
  const study = '/study/'+ch.id;
  const entry = {kind:'Mistake',date:today,attempted:0,correct:0,skipped:0,year:null,reference:'Q3',confidence:'Low'};
  const {entry:mistake}=await request(study,'POST',entry,201);
  await request(study+'/'+mistake._id+'/retry','PUT',{solved:true});
  assert.equal((await request(study)).entries[0].retries[0].solved,true);
  await request(study,'POST',{...entry,kind:'JEE Main',year:2025,attempted:5,correct:6},400);
  await request(study,'POST',{...entry,kind:'JEE Advanced',year:2025,attempted:5,correct:3},201);
  assert.ok((await request('/changes')).changes.some(c=>c.actor==='Test mentor'));
});
