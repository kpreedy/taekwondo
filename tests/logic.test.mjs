import * as L from '../js/logic.js';
import assert from 'node:assert/strict';
const settings={start_date:'2027-01-01',class_days:[2,4],training_counts:true,extra_counts:true};
const events=[{date:'2027-01-10',type:'training'},{date:'2027-02-13',type:'grading'},{date:'2027-03-20',type:'grading'}];
const breaks=[{start_date:'2027-01-19',end_date:'2027-01-24',reason:'Holiday'}];
assert.equal(L.weekStart('2027-01-03'),'2026-12-28'); // Sunday -> Monday before
assert.equal(L.weekStart('2027-01-05'),'2027-01-04');
const ss=L.sessionsBetween('2027-01-01','2027-01-31',{settings,events,breaks});
console.log(ss.map(s=>s.date+':'+s.kind+(s.cancelled?'(x)':'')).join(' '));
assert.equal(ss.filter(s=>s.cancelled).length,2);
const ranks=[{name:'9th Gup',sort:20,min_sessions:5},{name:'8th Gup',sort:30,min_sessions:6}];
const st={id:'a',rank:'9th Gup',rank_since:'2027-01-01',carried_sessions:2};
const att=new Map([['a',[{date:'2027-01-05',kind:'class'},{date:'2027-01-07',kind:'class'},{date:'2027-01-10',kind:'training'},{date:'2027-01-12',kind:'class'},{date:'2026-12-01',kind:'class'}]]]);
let p=L.progress(st,{ranks,settings,attendanceByStudent:att});
console.log(p); assert.equal(p.tally,6); assert.equal(p.eligibleSince,'2027-01-10');
p=L.progress(st,{ranks,settings:{...settings,training_counts:false},attendanceByStudent:att});
assert.equal(p.tally,5); assert.equal(p.eligibleSince,'2027-01-12');
p=L.progress(st,{ranks,settings,attendanceByStudent:att,asOf:'2027-01-10'});
assert.equal(p.tally,4); assert.equal(p.eligible,false);
const st2={id:'b',rank:'8th Gup',rank_since:'2027-01-01',carried_sessions:0};
const p2=L.progress(st2,{ranks,settings,attendanceByStudent:new Map()});
const pr=L.projection(st2,p2,{ranks,settings,events,breaks,attendanceByStudent:new Map(),today:'2027-01-04'});
console.log(pr); // 6 sessions from 4 Jan: 5,7,10(tr),12,14,17 -> reach 17 Jan, grading 13 Feb
assert.equal(pr.reachDate,'2027-01-26'); assert.equal(pr.grading,'2027-02-13');
assert.equal(L.nextRank('9th Gup',ranks),'8th Gup'); assert.equal(L.nextRank('8th Gup',ranks),null);
console.log('all logic tests pass');
