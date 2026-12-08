import {test} from 'node:test';
import assert from 'node:assert/strict';
import worker,{publicURL,publicIP,audit} from './dist/server/index.js';

test('public URL rules reject private-looking URLs and action paths',()=>{
  assert.equal(publicURL('ClarkOperations.com/about/#team').href,'https://clarkoperations.com/about/');
  for(const v of ['http://127.0.0.1/','http://[::1]/','http://internal.local','http://user@example.org','https://example.org/?key=x','https://example.org/%77p-admin/','https://example.org:81']) assert.throws(()=>publicURL(v));
  for(const ip of ['10.65.1.1','100.64.0.1','169.254.169.254','224.1.1.1','::1','2001:db8::1','::ffff:8.8.8.8']) assert.equal(publicIP(ip),false,ip);
  assert.equal(publicIP('93.184.216.34'),true);
  assert.equal(publicIP('2606:4700::1111'),true);
});
test('authentication, cross-origin rejection, and rate-limit gate',async()=>{
  const host='https://private-tool.example.org', who='oai-authenticated-user-id';
  assert.equal((await worker.fetch(new Request(host),{})).status,401);
  assert.equal((await worker.fetch(new Request(host,{headers:{[who]:'owner'}}),{})).status,200);
  const payload={method:'POST',body:'{"url":"clarkoperations.com"}'};
  assert.equal((await worker.fetch(new Request(host+'/check',{...payload,headers:{[who]:'owner',Origin:'https://other.test','Content-Type':'application/json'}}),{})).status,403);
  const env={LIMITS:{prepare:()=>({bind:()=>({run:async()=>({meta:{changes:0}})})})}};
  assert.equal((await worker.fetch(new Request(host+'/check',{...payload,headers:{[who]:'owner',Origin:host,'Content-Type':'application/json'}}),env)).status,429);
});
test('contact context, internal link filtering and honest verdicts',async()=>{
  const fake=async url=>({status:{'/old':404,'/unavailable':403}[url.pathname]??200,url,html:''});
  const parser=async()=>({top:new Set(['/contact']),links:[
    {href:'/contact',text:'Contact'},{href:'/old',text:'Old'},{href:'/unavailable',text:'Blocked'},
    {href:'mailto:fake@example.org',text:'Mail'},{href:'https://other.org',text:'Offsite'},
    {href:'/checkout',text:'Skip'}]});
  const report=await audit(new URL('https://example.org/'),'private-tool.example.org',fake,parser);
  assert.deepEqual(report.checks.map(x=>x.state),['Reached','Broken','Needs a manual check']);
  assert.equal(report.contacts[0].top,true);
  assert.equal(report.email_count,1);
  assert.match(report.note,/HTTP 404: https:\/\/example.org\/old/);
});
