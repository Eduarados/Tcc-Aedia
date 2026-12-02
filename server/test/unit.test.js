import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {validateEntry,totalsFor} from '../progress.js';
import {rateLimit} from '../security.js';
const catalog=JSON.parse(readFileSync(new URL('../catalog.json',import.meta.url),'utf8'));
const fixture=Object.values(catalog).find(e=>e.items===5);
const entry={...fixture,clientId:'test-1',recordedAt:'2026-01-01T15:00:00.000Z',completed:true,durationSeconds:42,correctCount:5,errorCount:1};
const now=new Date('2026-12-02T12:00:00.000Z');
test('validates all catalog variants and derives names, owner and completion date server-side',()=>{
  for(const [i,item] of Object.values(catalog).entries()){
    const x=validateEntry({...entry,...item,clientId:`test-${i}`,correctCount:item.items,activityName:'forged',patientId:'other'},'patient',now);
    assert.ok(x);assert.equal(x.activityName,item.activityName);assert.equal(x.patientId,'patient');assert.equal(+x.recordedAt,+new Date(entry.recordedAt));
  }
});
test('rejects invalid activity, domain, ID, duration, timestamp and false completion',()=>{
  for(const change of [{activityId:'unknown'},{domain:'anything'},{clientId:'<bad>'},{durationSeconds:-1},{durationSeconds:86401},{recordedAt:'invalid'},{recordedAt:'2028-01-01'},{correctCount:0},{correctCount:6},{errorCount:-1},{completed:'true'},{level:99}])assert.equal(validateEntry({...entry,...change},'patient',now),null);
});
test('interrupted practice counts but does not count as completion',()=>{
  const x=validateEntry({...entry,completed:false,correctCount:2},'patient',now);assert.ok(x);assert.equal(x.completed,false);const total=totalsFor([x]);assert.equal(total.counts.interrupted,1);assert.equal(total.counts.completed,0);
});
test('aggregates totals and distinct practice days without dropping older history',()=>{
  const a=validateEntry(entry,'patient',now),b=validateEntry({...entry,recordedAt:'2026-01-01T22:00:00Z'},'patient',now),c=validateEntry({...entry,recordedAt:'2024-01-02T15:00:00Z'},'patient',now);
  const x=totalsFor([a,b,c]);assert.equal(x.counts.durationSeconds,126);assert.equal(x.counts.completed,3);assert.equal(x.days.length,2);assert.equal(+x.lastCompletedAt,+b.recordedAt);
});
test('limiter isolates keys and rejects excess requests',()=>{
  const limit=rateLimit(2,60000);const call=ip=>{let status=200,continued=false;const res={set(){},status(n){status=n;return this;},json(){}};limit({ip},res,()=>{continued=true;});return {status,continued};};
  assert.equal(call('a').continued,true);assert.equal(call('a').continued,true);assert.equal(call('a').status,429);assert.equal(call('b').continued,true);
});
test('test SQL includes only test-marked fictitious accounts, no plaintext password insert',()=>{
  const sql=readFileSync(new URL('../../INSERT-USUARIOS-TESTE.sql',import.meta.url),'utf8');assert.equal((sql.match(/\$2b\$12\$/g)||[]).length,5);assert.equal((sql.match(/@aedia\.example/g)||[]).length,5);assert.match(sql,/"isTest"/);assert.match(sql,/PENDING/);
});
