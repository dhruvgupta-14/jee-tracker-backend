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
const { bootstrap } = await import('../src/lib/bootstrap.js');
const { todayStr, addDays, weekday } = await import('../src/lib/dates.js');
const { changesFor, scheduleRows } = await import('../src/routes/schedule.js');
const { daySummary } = await import('../src/routes/daily.js');
const { SYLLABUS } = await import('../src/data/syllabus.js');

const rows = scheduleRows(SYLLABUS.map(c => ({ ...c, _id: c.key, lectures: [] })));
test('schedule has 225 proposals, a previous class, and all 12 unique live lessons', () => {
  assert.equal(rows.length, 226);
  assert.equal(new Set(rows.map(r => r.id)).size,226);
  const live = rows.filter(r => r.live);
  assert.equal(live.length,12);
  assert.equal(live[5].live.providerLesson,7);
  assert.equal(live[5].no,6);
  assert.equal(live.at(-1).date,'2027-01-15');
  assert.equal(rows.filter(r=>r.date==='2026-12-22').length,3);
});

test('shifting a recording preserves live dates and rejects live moves', () => {
  const today = '2026-12-22';
  const recording = rows.find(r=>r.subject==='chemistry' && r.date===today);
  const input = { mode:'move', id:recording.id, date:'2026-12-23' };
  const changed = changesFor({rows, restDay:null},input,today);
  assert.equal(changed[0].date,'2026-12-24');
  assert.ok(changed.every(c => !rows.some(r => r.live && r.original===c.date)));
  assert.throws(() => changesFor({rows},{...input,id:rows.find(r=>r.live && r.date===input.date).id},today));
});
test('unknown lecture time does not create a zero hour data point', () => {
  assert.equal(daySummary({date:'2026-12-21',lectures:[{subject:'physics'}]}).minutes,null);
  assert.equal(daySummary({date:'2026-12-21',lectures:[{subject:'physics',minutes:0}]}).minutes,0);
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
  await request('/schedule','GET',undefined,401);
  const login = async role => (await request('/auth/login','POST',{
    email:process.env[role+'_EMAIL'],password:process.env[role+'_PASSWORD'],
  })).token;
  const student = await login('STUDENT');
  token = await login('VIEWER');
  const today = todayStr();
  const monday = addDays(today,-((weekday(today)+6)%7));
  const review = {wins:'Notes', obstacles:'Practice',priorities:'Physics', message:'Good week'};
  await request('/reviews/'+monday,'PUT',review);
  const plan = await request('/schedule');
  const ionic = plan.rows.find(r => r.live && r.no===1);
  const {chapters} = await request('/chapters');
  assert.equal(chapters.length,42);
  const ch = chapters.find(c=>c.id===ionic.chapterId);
  const path = '/chapters/'+ch.id;
  const baseline = {updatedAt:ch.updatedAt,numbers:[1],stages:{sheet:'done'}};
  await request(path+'/baseline','PUT',baseline);
  await request(path+'/baseline','PUT',baseline,400);
  assert.equal((await request('/dashboard')).today.lectures,0);
  assert.equal((await request('/dashboard')).overall.doneLectures,1);
  const scheduled = plan.rows.find(r=>!r.live);
  const change = {id:scheduled.id, version:0, mode:'skip', date:'',preview:true};
  await request('/schedule','PUT',change);
  assert.equal((await request('/schedule')).version,0);
  await request('/schedule','PUT',{...change, preview:false});
  assert.equal((await request('/schedule')).rows.find(r=>r.id===scheduled.id).date,'');
  await request('/schedule','PUT',change,400);
  const task = (await request('/tasks','POST',{title:'Ionic',date:today,subject:'chemistry',chapterId:ch.id,lecture:2},201)).task;
  assert.equal(task.mentor,true);
  await request(path+'/lectures/2','PUT',{done:true,date:addDays(today,1)},400);
  await request(path+'/lectures/2','PUT',{done:true,date:today,minutes:35});
  token = student;
  await request('/reviews/'+monday,'PUT',review,403);
  assert.equal((await request('/reviews')).reviews[0].message,'Good week');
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
  await request('/tasks/'+setTask._id,'PUT',{status:'dismissed'});
  assert.equal((await request(path)).chapter.stages.sheet.status,'done');
  await request('/daily/'+today+'/practice/1','PUT',{done:true});
  const {days} = await request('/daily?from='+today+'&to='+today);
  assert.equal(days[0].minutes,65);
  assert.equal(days[0].subjectStats.chemistry.correct,9);
  await request(path+'/lectures/2','PUT',{done:false});
  assert.equal((await request('/daily/'+today)).day.lectures.length,0);
  assert.equal((await request('/tasks')).tasks[0].status,'todo');
  const study = '/study/'+ch.id;
  const entry = {kind:'Mistake',date:today,attempted:0,correct:0,skipped:0,year:null,reference:'Q3',confidence:'Low'};
  const {entry:mistake}=await request(study,'POST',entry,201);
  await request(study+'/'+mistake._id+'/retry','PUT',{solved:true});
  assert.equal((await request(study)).entries[0].retries[0].solved,true);
  await request(study,'POST',{...entry,kind:'JEE Main',year:2025,attempted:5,correct:6},400);
  await request(study,'POST',{...entry,kind:'JEE Advanced',year:2025,attempted:5,correct:3},201);
  assert.ok((await request('/changes')).changes.some(c=>c.actor==='Test mentor'));
});
