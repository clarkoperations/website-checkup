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

test('recommendation changes with the finding and includes an evidence line',async()=>{
  const {chooseNext}=await import('./dist/server/index.js');
  const contact={url:'https://example.org/contact/',top:true};
  const broken={url:'https://example.org/old/',status:404,state:'Broken'};
  const blocked={url:contact.url,status:403,state:'Needs a manual check'};
  const base={primary:contact,broken:[],unclear:[],profile:null,external:null,direct:false};
  const cases=[
    [{contactCheck:{...broken,url:contact.url},broken:[broken]},'broken-contact'],
    [{contactCheck:blocked},'verify-contact'],
    [{broken:[broken]},'broken-link'],
    [{primary:null,external:{label:'Book a call'}},'external-contact'],
    [{primary:null,direct:true},'surface-direct-contact'],
    [{primary:null},'missing-contact'],
    [{primary:{...contact,top:false}},'buried-contact'],
    [{profile:{hasForm:false,direct:false}},'contact-page-options'],
    [{unclear:[blocked]},'manual-link'],
    [{profile:{hasForm:true,direct:true}},'no-obvious-fix']
  ];
  const actions=new Set();
  for(const [override,kind] of cases){
    const actual=chooseNext({...base,...override});
    assert.equal(actual.kind,kind);assert.ok(actual.reason.length>10);actions.add(actual.action);
  }
  assert.equal(actions.size,cases.length);
});

test('a working same-page contact menu counts without a duplicate fetch',async()=>{
  let total=0;
  const net=async url=>{total++;return {status:200,url,html:'sample'};};
  const parser=async()=>({top:new Set(['#contact']),ids:new Set(['contact']),hasForm:true,
    links:[{href:'#contact',text:'Contact'},{href:'mailto:hi@example.org',text:'Email'}]});
  const r=await audit(new URL('https://example.org/'),'private-tool.example.org',net,parser);
  assert.equal(total,1);
  assert.equal(r.contacts[0].url,'https://example.org/#contact');
  assert.equal(r.recommendation.kind,'no-obvious-fix');
});

test('form-only contact is not a priority fix and does not trigger email advice',async()=>{
  const parser=async html=>html==='home'?{top:new Set(['/contact']),links:[{href:'/contact',text:'Contact'}]}:
    {top:new Set(),links:[],hasForm:true};
  const net=async url=>({status:200,url,html:url.pathname==='/'?'home':'contact'});
  const r=await audit(new URL('https://example.org/'),'private-tool.example.org',net,parser);
  assert.equal(r.recommendation.kind,'no-obvious-fix');
  assert.doesNotMatch(r.note,/consider adding a clickable email/);
  const broken=async url=>({status:url.pathname==='/'?200:404,url,html:'home'});
  const b=await audit(new URL('https://example.org/'),'private-tool.example.org',broken,parser);
  assert.equal(b.recommendation.kind,'broken-contact');
  assert.doesNotMatch(b.note,/consider adding a clickable email/);
});

test('unlinked contact text is evidence; absent signals ask for verification, not a fix',async()=>{
  const {contactText}=await import('./dist/server/index.js');
  const text=contactText('<footer><p>Call (509) 555-0142</p><p>hello&#64;<span>example.org</span></p></footer>');
  assert.deepEqual(text,{email:true,phone:true,protectedEmail:false});
  assert.equal(contactText('<p><a data-cfemail="test">Email</a></p>').protectedEmail,true);
  assert.deepEqual(contactText('<script>"test@example.org"</script><style>/* (509) 555-0199 */</style>'),{email:false,phone:false,protectedEmail:false});
  const net=async url=>({status:200,url,html:'homepage'});
  const parser=markers=>async()=>({top:new Set(),links:[],markers});
  const known=await audit(new URL('https://example.org/'),'private-tool.example.org',net,parser(text));
  assert.equal(known.recommendation.kind,'surface-direct-contact');
  assert.equal(known.contactTextDetected,true);
  assert.match(known.recommendation.action,/details found/i);
  const unverified=await audit(new URL('https://example.org/'),'private-tool.example.org',net,parser({}));
  assert.equal(unverified.recommendation.kind,'missing-contact');
  assert.match(unverified.recommendation.action,/unverified/i);
  assert.doesNotMatch(unverified.recommendation.action,/add a|move the/i);
});

test('homepage inquiry form counts without a separate contact link',async()=>{
  const start=new URL('https://example.org/');
  const net=async url=>({status:200,url,html:'homepage'});
  for(const links of [[],[{href:'mailto:hello@example.org',text:'Email'}],[{href:'https://booking.example.net/',text:'Contact us'}]]){
    const parser=async()=>({top:new Set(),links,hasForm:true});
    const report=await audit(start,'private-tool.example.org',net,parser);
    assert.equal(report.landingForm,true);
    assert.equal(report.contacts.length,0);
    assert.equal(report.recommendation.kind,'no-obvious-fix');
    assert.match(report.note,/Contact form detected on the checked page/);
    assert.match(report.note,/submission and delivery were not tested/i);
  }
});

test('a homepage form does not hide a broken primary contact link',async()=>{
  const start=new URL('https://example.org/');
  const net=async url=>({status:url.pathname==='/'?200:404,url,html:'homepage'});
  const parser=async()=>({top:new Set(['/contact']),links:[{href:'/contact',text:'Contact'}],hasForm:true});
  const report=await audit(start,'private-tool.example.org',net,parser);
  assert.equal(report.landingForm,true);
  assert.equal(report.recommendation.kind,'broken-contact');
});

test('full audit samples representative pages, bounds coverage, and separates evidence',async()=>{
  const {fullAudit}=await import('./dist/server/full-audit.mjs');
  const visited=[];
  const net=async (url,_dns,_own,body,opts)=>{
    visited.push(url.href);assert.equal(opts.httpsOnly,true);
    if(url.pathname==='/sitemap.xml'){assert.equal(body,'xml');return {url,status:200,html:'<urlset><url><loc>https://example.org/booking</loc></url><url><loc>https://outside.example.com/elsewhere</loc></url></urlset>'};}
    return {url,status:{'/contact':404,'/booking':403}[url.pathname]??200,html:url.pathname};
  };
  const parse=async html=>({links:html==='/'?[
    {href:'/contact',text:'Contact'},{href:'/services',text:'Services'},{href:'/logout',text:'Skip'},
    {href:'https://outside.example.com/about',text:'About'},
    ...Array.from({length:14},(_,i)=>({href:'/article-'+i,text:'Article'}))]:[],top:new Set(['/contact','/services']),hasForm:html==='/'});
  const r=await fullAudit(new URL('https://example.org/'),'tool.example.net',{net,parse,publicURL});
  assert.equal(r.pages.length,10);assert.ok(r.remaining>0);
  assert.deepEqual(visited.slice(0,5).map(x=>new URL(x).pathname),['/','/sitemap.xml','/contact','/services','/booking']);
  assert.ok(visited.every(x=>new URL(x).hostname==='example.org'&&!x.endsWith('/logout')));
  assert.equal(r.pages[0].contactForm,true);
  assert.equal(r.priorities[0].url,'https://example.org/contact');
  assert.match(r.priorities[0].evidence,/HTTP 404/);
  assert.equal(r.manual[0].url,'https://example.org/booking');
  assert.match(r.note,/manual check/);
});
test('full audit distinguishes explicit TLS diagnostics from a generic failed fetch',async()=>{
  const {auditFailure,fullAudit}=await import('./dist/server/full-audit.mjs');
  assert.equal(auditFailure(Error('Website fetch: Error ERR_TLS_CERT_ALTNAME_INVALID')).state,'verified');
  assert.equal(auditFailure(Error('Website fetch: TypeError fetch failed')).state,'manual');
  const r=await fullAudit(new URL('http://example.org/'),'tool.example.net',{
    publicURL,parse:async()=>{assert.fail('unreachable markup was parsed');},net:async url=>{
      assert.equal(url.protocol,'https:');return {url,status:526};
    }});
  assert.equal(r.checked,0);assert.equal(r.pages.length,1);
  assert.match(r.priorities[0].title,/invalid SSL certificate/);
  assert.match(r.note,/Contact paths and links were not assessed/);
});
test('full audit is available through the private check endpoint',async t=>{
  const host='https://private-tool.example.org';
  t.mock.method(globalThis,'fetch',async raw=>{
    const url=new URL(raw);
    if(url.hostname==='cloudflare-dns.com')return Response.json({Status:0,Answer:url.searchParams.get('type')==='A'?[{type:1,data:'93.184.216.34'}]:[]});
    assert.equal(url.hostname,'example.org');
    return new Response('',{status:526});
  });
  const env={LIMITS:{prepare:()=>({bind:()=>({run:async()=>({meta:{changes:1}})})})}};
  const request=new Request(host+'/check',{method:'POST',headers:{'oai-authenticated-user-id':'owner',Origin:host,'Content-Type':'application/json'},body:JSON.stringify({url:'example.org',mode:'full'})});
  const response=await worker.fetch(request,env);
  assert.equal(response.status,200);
  assert.match((await response.json()).priorities[0].evidence,/HTTP 526/);
  const home=await worker.fetch(new Request(host,{headers:{'oai-authenticated-user-id':'owner'}}),{});
  const html=await home.text();assert.match(html,/<option value="full">Full audit<\/option>/);
  assert.match(html,/id="audit-manual"/);
});
test('sample one same-site page sitemap from a sitemap index',async()=>{
  const {fullAudit}=await import('./dist/server/full-audit.mjs');
  const visited=[];
  const net=async url=>{
    visited.push(url.href);
    return {url,status:200,html:({
      '/sitemap.xml':'<sitemapindex><sitemap><loc>https://outside.example.com/pages.xml</loc></sitemap><sitemap><loc>https://example.org/posts.xml</loc></sitemap><sitemap><loc>https://example.org/pages.xml</loc></sitemap></sitemapindex>',
      '/pages.xml':'<urlset><url><loc>https://example.org/services/</loc></url></urlset>'
    })[url.pathname]||''};
  };
  const r=await fullAudit(new URL('https://example.org/'),'tool.example.net',{net,publicURL,parse:async()=>({links:[],top:new Set()})});
  assert.deepEqual(visited.map(x=>new URL(x).pathname),['/','/sitemap.xml','/pages.xml','/services/']);
  assert.equal(r.checked,2);
});

test('deep HTML checks distinguish verified markup from manual review',async()=>{
  const {pageEvidence,robotsNoindex}=await import('./dist/server/page-evidence.mjs');
  assert.equal(robotsNoindex([],'otherbot: noindex, nofollow'),false);
  assert.equal(robotsNoindex([],'googlebot: noindex, follow'),true);
  assert.equal(robotsNoindex([],'unavailable_after: Wed, 25 Jun 2026 00:00:00 GMT'),false);
  assert.equal(robotsNoindex([{name:'robots',content:'index, follow'}]),false);
  const parsed={seo:{title:'',description:'',robots:[{name:'googlebot',content:'noindex'}],viewport:'',lang:'en',canonical:['/','/about','javascript:alert(1)'],imagesMissingAlt:2}};
  const data=pageEvidence(parsed,'https://example.org/');
  assert.deepEqual(data.canonical,['https://example.org/','https://example.org/about']);
  assert.deepEqual(data.findings.filter(x=>x.state==='verified').map(x=>x.title),['Page explicitly asks not to be indexed','No page title in the HTML','Conflicting canonical links']);
  assert.equal(data.findings.filter(x=>x.state==='manual').length,3);
});
test('deep findings retain page evidence and exclude noindex pages from shared-title review',async()=>{
  const {fullAudit}=await import('./dist/server/full-audit.mjs');
  const net=async url=>({url,status:url.pathname==='/sitemap.xml'?404:200,html:url.pathname,robotsHeader:url.pathname==='/services'?'noindex':''});
  const parse=async (html,options)=>{
    assert.equal(options.extended,true);
    return {links:html==='/'?[{href:'/services',text:'Services'}]:[],top:new Set(),seo:{
      title:'Same title',description:'A description',robots:[],viewport:'width=device-width',lang:'en',canonical:[],imagesMissingAlt:0
    }};
  };
  const r=await fullAudit(new URL('https://example.org/'),'tool.example.net',{net,publicURL,parse});
  assert.equal(r.priorities[0].url,'https://example.org/services');
  assert.match(r.note,/asks not to be indexed/);
  assert.equal(r.manual.some(x=>x.kind==='shared-page-title'),false);
});
test('Lighthouse import separates visitor metrics and lab results, and rejects stale-page reports',async()=>{
  const {readLighthouse}=await import('./dist/server/lighthouse.mjs');
  const url='https://example.org/', lhr={
    requestedUrl:url,finalDisplayedUrl:url,configSettings:{formFactor:'mobile'},
    categories:{performance:{score:.91}},audits:{
      'largest-contentful-paint':{numericValue:1234},
      label:{score:0,scoreDisplayMode:'binary'},
      'image-alt':{score:0,scoreDisplayMode:'notApplicable'},
      'final-screenshot':{details:{data:'data:image/svg+xml;base64,AAAA'}}
    }
  };
  const d=readLighthouse({lighthouseResult:lhr,loadingExperience:{id:url,metrics:{INTERACTION_TO_NEXT_PAINT:{percentile:152}}}},url);
  assert.equal(d.performance,91);
  assert.deepEqual(d.metrics,[['Largest Contentful Paint',1.23,'s']]);
  assert.deepEqual(d.field,[['Interaction to Next Paint',152,'ms']]);
  assert.deepEqual(d.findings,['Form fields without accessible names']);
  assert.equal(d.screenshot,null);
  assert.throws(()=>readLighthouse(lhr,url+'other'),/different page/);
  assert.equal(readLighthouse({...lhr,configSettings:{formFactor:'desktop'}},url).device,'desktop');
  assert.throws(()=>readLighthouse({...lhr,finalDisplayedUrl:'https://different.example.org/'},url),/different site/);
});
test('Lighthouse import script is delivered only within the private app',async()=>{
  const url='https://private-tool.example.org/lighthouse.mjs';
  assert.equal((await worker.fetch(new Request(url),{})).status,401);
  const r=await worker.fetch(new Request(url,{headers:{'oai-authenticated-user-id':'owner'}}),{});
  assert.equal(r.status,200);assert.match(r.headers.get('content-type'),/javascript/);
  assert.match(await r.text(),/export function readLighthouse/);
});

test('optional Lighthouse import works without a site URL or any live request',async t=>{
  const nodes=new Map();
  function make(id){return {id,children:[],events:{},hidden:true,textContent:'',value:'',files:[],append(x){this.children.push(x);},replaceChildren(){this.children=[];},addEventListener(k,f){this.events[k]=f;}};}
  const get=id=>{if(!nodes.has(id))nodes.set(id,make(id));return nodes.get(id);};
  t.mock.method(globalThis,'fetch',async()=>{assert.fail('Lighthouse import must never fetch');});
  globalThis.document={getElementById:get,createElement:make,addEventListener(){}};
  try{
    await import('./dist/server/lighthouse.mjs?local-flow-test');
    const lhr={requestedUrl:'https://example.org/?secret=hidden',finalDisplayedUrl:'https://example.org/?secret=hidden',configSettings:{formFactor:'desktop'},audits:{label:{score:0,scoreDisplayMode:'binary'}}};
    const file=get('lighthouse-file');file.files=[{size:400,text:async()=>JSON.stringify(lhr)}];
    await file.events.change();
    assert.equal(get('offline-note-section').hidden,false);
    assert.match(get('offline-note').value,/https:\/\/example.org\//);
    assert.match(get('offline-note').value,/desktop report/);
    assert.match(get('offline-note').value,/Form fields without accessible names/);
    assert.doesNotMatch(get('offline-note').value,/secret/);
    const home=await worker.fetch(new Request('https://private-tool.example.org/',{headers:{'oai-authenticated-user-id':'owner'}}),{});
    const html=await home.text();
    assert.ok(html.indexOf('id="url"')<html.indexOf('id="lighthouse-file"'));
    assert.match(html,/<details id="import-tools">/);
  }finally{delete globalThis.document;}
});

test('Page Scan reads only the entered URL; it does not crawl links or search for a sitemap',async()=>{
  const {fullAudit}=await import('./dist/server/full-audit.mjs');
  const visited=[];
  const net=async url=>{visited.push(url.href);return {url,status:200,html:'fixture'};};
  const parse=async()=>({links:[{href:'/contact',text:'Contact'},{href:'/services',text:'Services'}],top:new Set(),hasForm:true,markers:{phone:true},scan:{headings:['House cleaning'],vague:[],unlabeled:[]}});
  const r=await fullAudit(new URL('https://example.org/specific/'),'tool.example.net',{net,parse,publicURL,singlePage:true});
  assert.deepEqual(visited,['https://example.org/specific/']);
  assert.equal(r.singlePage,true);assert.equal(r.remaining,2);assert.equal(r.pages[0].contactDetails,true);
  assert.match(r.note,/not visited/);assert.match(r.note,/Can customers reach you\?[^\n]+form in HTML/);
});
test('a capped daily allowance does not block or charge Page Scan',async()=>{
  const {DatabaseSync}=await import('node:sqlite');
  const {budgetSql}=await import('./dist/server/index.js');
  const db=new DatabaseSync(':memory:');
  try{
    db.exec('CREATE TABLE audit_budget (slot INTEGER PRIMARY KEY CHECK(slot=1), day INTEGER NOT NULL, used INTEGER NOT NULL, last_ms INTEGER NOT NULL); INSERT INTO audit_budget VALUES(1,30000,30,100000)');
    const count=()=>db.prepare('SELECT used FROM audit_budget').get().used;
    const step=(day,now,charge)=>db.prepare(budgetSql).run({'?1':day,'?2':now,'?3':charge}).changes;
    assert.equal(step(30000,108000,1),0);
    assert.equal(step(30000,108000,0),1);
    assert.equal(count(),30);
    assert.equal(step(30000,109000,0),0);
    assert.equal(step(30001,116000,0),1);
    assert.equal(count(),0);
    assert.equal(step(30001,124000,1),1);
    assert.equal(count(),1);
  }finally{db.close();}
});
test('Page Scan button submits scan mode as the default and charges zero',async t=>{
  const host='https://private-tool.example.org';
  const parameters=[];
  t.mock.method(globalThis,'fetch',async raw=>{
    const url=new URL(raw);
    if(url.hostname==='cloudflare-dns.com')return Response.json({Status:0,Answer:url.searchParams.get('type')==='A'?[{type:1,data:'93.184.216.34'}]:[]});
    assert.equal(url.href,'https://example.org/');
    return new Response('',{status:404});
  });
  const headers={'oai-authenticated-user-id':'owner',Origin:host,'Content-Type':'application/json'};
  const env={LIMITS:{prepare:()=>({bind:(...args)=>{parameters.push(args);return {run:async()=>({meta:{changes:1}})};}})}};
  const result=await worker.fetch(new Request(host+'/check',{method:'POST',headers,body:JSON.stringify({mode:'scan',url:'example.org'})}),env);
  assert.equal(result.status,200);assert.equal(parameters[0][2],0);
  assert.equal((await result.json()).singlePage,true);
  const home=await worker.fetch(new Request(host,{headers}),{});
  assert.match(await home.text(),/<select id="mode"><option value="scan">Page Scan<\/option>/);
});


test('mobile opens a report preview and generates a shareable PDF without native print',async()=>{
  const {runInNewContext}=await import('node:vm');
  const {readFileSync}=await import('node:fs');
  const html=readFileSync(new URL('./index.html',import.meta.url),'utf8');
  const script=html.split('<script>')[1].split('</script>')[0];
  const nodes=new Map(), winHandlers={}, classes=new Set();let printed=0, clone, saved, share;
  const make=tag=>({tag,hidden:false,children:[],handlers:{},open:false,textContent:'',innerText:'Needs manual review\nA page https://example.org/',
    append(child){this.children.push(child);},replaceChildren(){this.children=[];},focus(){this.focused=true;},
    addEventListener(k,f){this.handlers[k]=f;},removeAttribute(k){delete this[k];},remove(){this.removed=true;}
  });
  const get=id=>{if(!nodes.has(id))nodes.set(id,make(id));return nodes.get(id);};
  for(const id of ['lighthouse-result','audit-report','quick-report']){
    get(id).cloneNode=()=>{
      const details=make('details'), input=make('input');
      clone={...make(id),details,input,querySelectorAll(s){
        if(s==='details')return [details];
        if(s.includes('[hidden]'))return [input];
        return [];
      }};
      return clone;
    };
  }
  const document={getElementById:get,createElement:make,body:{classList:{add:x=>classes.add(x),remove:x=>classes.delete(x)}}};
  const window={addEventListener:(k,f)=>{winHandlers[k]=f;},print:()=>{printed++;assert.ok(classes.has('printing'));}};
  const context={document,window,Blob,File,navigator:{canShare:()=>true,share:async request=>{share=request;}},
    URL:{createObjectURL:blob=>{saved=blob;return 'blob:report';},revokeObjectURL:()=>{}}};
  runInNewContext(script,context);
  get('offline-note-section').hidden=true;
  get('print-import').handlers.click();
  assert.equal(saved,undefined);
  get('offline-note-section').hidden=false;
  get('print-import').handlers.click();
  assert.equal(printed,0);assert.equal(clone.tag,'lighthouse-result');
  assert.equal(get('export-panel').hidden,false);assert.equal(get('export-panel').focused,true);
  assert.equal(clone.details.open,true);assert.equal(clone.input.removed,true);
  assert.equal(saved.type,'application/pdf');assert.match(await saved.text(),/^%PDF-1\.4/);
  assert.equal(get('download-pdf').href,'blob:report');
  assert.equal(get('share-pdf').hidden,false);
  await get('share-pdf').handlers.click();
  assert.match(share.files[0].name,/lighthouse-report-review.pdf$/);
  get('native-print').handlers.click();assert.equal(printed,1);
  winHandlers.afterprint();assert.equal(classes.size,0);
  get('close-export').handlers.click();assert.equal(get('export-panel').hidden,true);
  runInNewContext("livePrint={id:'audit-report',title:'Full website audit',date:new Date(0)};",context);
  get('print-live').handlers.click();
  assert.equal(clone.tag,'audit-report');
  assert.equal(printed,1);
});
test('report PDF paginates and writes an ASCII xref at the stated offset',async()=>{
  const {runInNewContext}=await import('node:vm');
  const {readFileSync}=await import('node:fs');
  const html=readFileSync(new URL('./index.html',import.meta.url),'utf8');
  const script=html.split('<script>')[1].split('</script>')[0];
  const body=script.slice(script.indexOf('function pdfLiteral'),script.indexOf('function closeExport'));
  const pdf=runInNewContext(body+"\nreportPDF('Website page scan','Checked today',source)",{source:Array.from({length:95},(_,i)=>'Evidence '+i+' — café / https://example.org/'+ 'a'.repeat(85)).join('\n')});
  assert.ok(Number(pdf.match(/\/Count (\d+)/)[1])>1);
  const xref=Number(pdf.match(/startxref\n(\d+)/)[1]);
  assert.equal(Buffer.from(pdf).subarray(xref,xref+4).toString(),'xref');
  for(const m of pdf.matchAll(/^(\d{10}) 00000 n /gm))assert.match(pdf.slice(Number(m[1])),/^\d+ 0 obj/);
});

test('Page Scan groups contact routes and ranks concrete form evidence above generic copy',async()=>{
  const {fullAudit}=await import('./dist/server/full-audit.mjs');
  const url=new URL('https://example.org/');
  const parsed={links:[{href:'tel:5095550123',text:'Call'},{href:'#contact',text:'Contact'},{href:'/about',text:'Learn more'}],ids:new Set(['contact']),top:new Set(),hasForm:true,markers:{phone:true,email:true},
    seo:{title:'Home',description:'What we do',canonical:[],robots:[],viewport:'width=device-width',lang:'en'},
    scan:{headings:['Welcome'],unlabeled:['email','textarea','email'],vague:[{text:'Learn more',kind:'Link'},{text:'Learn more',kind:'Link'}],location:'page text',hours:'structured data'}};
  const r=await fullAudit(url,'tool.test',{singlePage:true,publicURL,net:async()=>({url,status:200,html:'fixture'}),parse:async(_,options)=>{assert.equal(options.scan,true);return parsed;}});
  assert.equal(r.priorities.length,1);
  assert.match(r.priorities[0].evidence,/3 field.*email field.*long-answer field/);
  assert.equal(r.manual.length,2);
  assert.match(r.manual[0].evidence,/2 occurrence.*“Learn more”/);
  assert.match(r.manual[1].evidence,/“Home”.*“Welcome”/);
  const obs=r.pages[0].observations;
  assert.match(obs[0].evidence,/form in HTML.*clickable phone.*email in text.*contact or booking jump link/);
  assert.match(obs[1].evidence,/page text/);
  assert.match(obs[2].evidence,/structured data/);
  assert.equal(r.note.match(/Can customers reach you/g).length,1);
  assert.doesNotMatch(r.note,/add (?:a )?(?:clickable|contact)/i);
});

test('Page Scan does not manufacture a fix for form-first, phone-first, or inconclusive pages',async()=>{
  const {scanEvidence}=await import('./dist/server/page-evidence.mjs');
  const scan={headings:['Residential cleaning in Ellensburg'],unlabeled:[],vague:[]};
  const check=p=>scanEvidence({scan,links:[],...p},'https://example.org/','Residential cleaning');
  for(const [p,claim] of [[{hasForm:true},/form in HTML/],[{links:[{href:'tel:5095550123'}]},/clickable phone/],[{links:[{href:'/booking',text:'Schedule a call'}]},/destination not checked/],[{links:[{href:'#contact',text:'Contact'}]},/No contact route verified/],[{},/No contact route verified/]]){
    const result=check(p);assert.deepEqual(result.findings,[]);assert.match(result.observations[0].evidence,claim);
  }
});

test('PageSpeed uses a same-tab link and keeps a selectable fallback when clipboard access is blocked',async t=>{
  const nodes=new Map(), docEvents={};let copied;
  const get=id=>{
    if(!nodes.has(id))nodes.set(id,{id,children:[],events:{},textContent:'',value:'',hidden:true,
      get options(){return this.children;},
      append(x){this.children.push(x);},replaceChildren(){this.children=[];this.value='';},
      addEventListener(k,f){this.events[k]=f;},querySelectorAll(){return [];},
      removeAttribute(k){delete this[k];},focus(){this.focused=true;},select(){this.selected=true;}
    });
    return nodes.get(id);
  };
  globalThis.document={getElementById:get,createElement:tag=>({tag}),addEventListener(k,f){docEvents[k]=f;}};
  const nav=Object.getOwnPropertyDescriptor(globalThis,'navigator');
  let reject=false;
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{clipboard:{async writeText(value){if(reject)throw Error('Denied');copied=value;}}}});
  try{
    const page=new URL('https://example.org/about/');
    const html=await (await worker.fetch(new Request('https://private-tool.example.org/',{headers:{'oai-authenticated-user-id':'owner'}}),{})).text();
    assert.match(html,/<a id="open-psi" rel="noreferrer">/);
    assert.match(html,/<button id="copy-psi" type="button">/);
    await import('./dist/server/lighthouse.mjs?mobile-psi-test');
    docEvents['checkup-audit-pages']({detail:{pages:[{state:'HTML checked',url:'https://example.org/'},{state:'HTML checked',final:page.href}]}});
    get('deeper-page').value=page.href;
    get('deeper-page').events.change();
    assert.equal(get('open-psi').hidden,false);
    assert.equal(get('copy-psi').hidden,false);
    const target=new URL(get('open-psi').href);
    assert.equal(target.origin,'https://pagespeed.web.dev');
    assert.equal(target.searchParams.get('url'),page.href);
    await get('copy-psi').events.click();
    assert.equal(copied,target.href);
    reject=true;
    await get('copy-psi').events.click();
    assert.equal(get('psi-link-text').hidden,false);
    assert.equal(get('psi-link-url').selected,true);
    assert.equal(get('psi-link-url').value,target.href);
    docEvents['checkup-audit-pages']({detail:{pages:[]}});
    assert.equal(get('open-psi').href,undefined);
    assert.equal(get('copy-psi').hidden,true);
    assert.equal(get('psi-link-text').hidden,true);
  }finally{
    delete globalThis.document;
    if(nav)Object.defineProperty(globalThis,'navigator',nav);
    else delete globalThis.navigator;
  }
});

test('inquiry form evidence does not mistake uploads, login, or newsletter forms for contact',async()=>{
  const {classifyInquiry}=await import('./dist/server/page-evidence.mjs');
  assert.equal(classifyInquiry({reply:true,message:true,submit:true}),'inquiry');
  assert.equal(classifyInquiry({hint:'requestQuote',reply:true,submit:true}),'inquiry');
  assert.equal(classifyInquiry({hint:'newsletter opt-in',reply:true,message:true,submit:true}),'other');
  assert.equal(classifyInquiry({reply:true,password:true,submit:true}),'other');
  assert.equal(classifyInquiry({hint:'contact',reply:true,message:true}),'unverified');
  assert.equal(classifyInquiry({hint:'resume-upload',submit:true}),'other');
  assert.equal(classifyInquiry({reply:true,submit:true}),'unverified');
});

test('form collection distinguishes visible inquiry fields from a bare embed and a hidden form',async()=>{
  const {collectInquiry}=await import('./dist/server/page-evidence.mjs');
  function fixture(){
    const handlers=new Map(),rewriter={on(key,handler){handlers.set(key,handler);return this;}};
    const result=collectInquiry(rewriter);
    const emit=(key,tagName,attrs={})=>{
      let end=()=>{};handlers.get(key).element({tagName,canHaveContent:tagName!=='input',hasAttribute:k=>Object.hasOwn(attrs,k),getAttribute:k=>attrs[k]??null,onEndTag:fn=>{end=fn;}});
      return ()=>end();
    };
    return {emit,result};
  }
  const fields='form input, form textarea, form button';
  const f=fixture();
  const end=f.emit('form','form',{id:'contact'});
  f.emit(fields,'input',{type:'email'});f.emit(fields,'textarea');f.emit(fields,'button');end();
  assert.deepEqual(f.result(),{hasForm:true,unverifiedForm:false});
  const other=fixture();
  other.emit('[data-hs-forms-root], .hbspt-form, .wpforms-container, .wpcf7, .gform_wrapper, iframe[src]','iframe',{src:'https://docs.google.com/forms/d/example/viewform?embedded=true'});
  assert.deepEqual(other.result(),{hasForm:false,unverifiedForm:true});
  const hidden=fixture(),close=hidden.emit('template, noscript, [hidden], [aria-hidden], [style]','div',{hidden:''});
  const hiddenEnd=hidden.emit('form','form',{id:'contact'});
  hidden.emit(fields,'input',{type:'email'});hidden.emit(fields,'textarea');hidden.emit(fields,'button');hiddenEnd();close();
  assert.deepEqual(hidden.result(),{hasForm:false,unverifiedForm:false});
  const plain=fixture(),plainEnd=plain.emit('form','form',{id:'request-quote'});
  plain.emit(fields,'input',{name:'yourEmail'});
  plain.emit(fields,'input',{autocomplete:'section-quote tel'});
  plain.emit(fields,'button');plainEnd();
  assert.deepEqual(plain.result(),{hasForm:true,unverifiedForm:false,inquiryKeyboard:['email','phone numbers']});
  const exclusions=fixture(),excludeEnd=exclusions.emit('form','form',{id:'contact'});
  exclusions.emit(fields,'input',{name:'email',type:'email'});
  exclusions.emit(fields,'input',{name:'telephone',type:'tel'});
  exclusions.emit(fields,'input',{name:'email',inputmode:'email'});
  exclusions.emit(fields,'input',{name:'phone',inputmode:'numeric'});
  exclusions.emit(fields,'input',{name:'email',disabled:''});
  exclusions.emit(fields,'input',{name:'phone',hidden:''});
  exclusions.emit(fields,'input',{name:'phone',list:'choices'});
  exclusions.emit(fields,'input',{name:'email',readonly:''});
  exclusions.emit(fields,'input',{name:'email',form:'another-form'});
  exclusions.emit(fields,'input',{name:'phone',role:'combobox'});
  exclusions.emit(fields,'input',{name:'phone',placeholder:'Email address'});
  exclusions.emit(fields,'input',{name:'phone_extension'});
  const groupEnd=exclusions.emit('fieldset[disabled]','fieldset',{disabled:''});
  exclusions.emit(fields,'input',{name:'phone'});groupEnd();
  exclusions.emit(fields,'textarea');
  exclusions.emit(fields,'button');excludeEnd();
  const newsEnd=exclusions.emit('form','form',{id:'newsletter'});
  exclusions.emit(fields,'input',{name:'email'});exclusions.emit(fields,'button');newsEnd();
  assert.deepEqual(exclusions.result(),{hasForm:true,unverifiedForm:false});

});

test('share-preview and image-sizing evidence use the same one-page request and are not defects',async()=>{
  const {fullAudit}=await import('./dist/server/full-audit.mjs');
  const visited=[];
  const r=await fullAudit(new URL('https://example.org/'),'tool.test',{singlePage:true,publicURL,
    net:async url=>{visited.push(url.pathname);return {url,status:200,html:'fixture'};},
    parse:async()=>({links:[{href:'/contact',text:'Contact'}],top:new Set(),unverifiedForm:true,
      seo:{title:'Residential cleaning',description:'Cleaning',canonical:[],robots:[],viewport:'width=device-width',lang:'en'},
      scan:{headings:['Residential cleaning'],unlabeled:[],vague:[],preview:{title:true,image:true,description:false},images:4,imagesWithoutDimensions:3}})
  });
  assert.deepEqual(visited,['/']);
  assert.deepEqual(r.priorities,[]);
  assert.match(r.note,/Forms to review: A form or embed was detected/);
  assert.match(r.note,/Social link preview: Preview tags found for title, image/);
  assert.match(r.note,/Image layout: 3 of 4 image\(s\).*layout shift was not tested/i);
});

test('optional report observation is copied and exported separately without changing the scanned note',async()=>{
  const {runInNewContext}=await import('node:vm'),{readFileSync}=await import('node:fs');
  const html=readFileSync(new URL('./index.html',import.meta.url),'utf8');
  assert.doesNotMatch(html,/<option value="manual">/);
  const script=html.split('<script>')[1].split('</script>')[0];
  const nodes=new Map();let copied,pdf,requests=0;
  const make=tag=>({tag,hidden:false,value:'',textContent:'',children:[],handlers:{},
    append(child){this.children.push(child);},replaceChildren(){this.children=[];},focus(){},select(){},
    addEventListener(k,f){this.handlers[k]=f;},removeAttribute(){},querySelectorAll(){return [];},
    cloneNode(){return make(tag);}
  });
  const get=id=>{if(!nodes.has(id))nodes.set(id,make(id));return nodes.get(id);};
  const context={document:{getElementById:get,createElement:make,body:{classList:{remove(){}}}},window:{addEventListener(){}},
    Blob,File,navigator:{clipboard:{writeText:async text=>{copied=text;}}},
    fetch:async()=>{requests++;throw Error('Unexpected network');},
    URL:class extends URL{static createObjectURL(b){pdf=b;return 'blob:report';}static revokeObjectURL(){}}
  };
  runInNewContext(script,context);
  runInNewContext("livePrint={id:'audit-report',title:'Page Scan',date:new Date(0)};",context);
  get('note').value='Original scan evidence.';
  get('review-notes').value='Contact button works on my phone.';
  await get('copy').handlers.click();
  assert.equal(copied,'Original scan evidence.\n\nYour observation:\nContact button works on my phone.');
  assert.equal(get('note').value,'Original scan evidence.');
  get('print-live').handlers.click();
  assert.match((await pdf.text()).replace(/\\([0-7]{3})/g,(_,code)=>String.fromCharCode(parseInt(code,8))),/Contact button works on my phone/);
  get('review-notes').value='';await get('copy').handlers.click();assert.equal(copied,'Original scan evidence.');
  assert.equal(requests,0);
});

test('same-page contact targets distinguish missing markup from valid sections, links, and route hashes',async()=>{
  const {scanEvidence}=await import('./dist/server/page-evidence.mjs');
  const page='https://example.org/';
  const scan={headings:['Residential cleaning'],unlabeled:[],vague:[]};
  const link=href=>({href,text:'Contact'});
  const check=(links,ids=[],baseHref)=>scanEvidence({scan,links:links.map(link),ids:new Set(ids),baseHref},page,'Residential cleaning');
  const bad=check(['#request-quote','#request-quote']);
  assert.deepEqual(bad.findings.map(f=>f.state),['manual']);
  assert.match(bad.findings[0].evidence,/points to #request-quote.*JavaScript/);
  const good=check(['/#request%2Dquote'],['request-quote']);
  assert.deepEqual(good.findings,[]);
  assert.match(good.observations[0].evidence,/matching target in HTML/);
  assert.deepEqual(check(['#/contact','#!contact','#contact:~:text=hello','#','#top']).findings,[]);
  const elsewhere=check(['#contact'],[],'/other/');
  assert.deepEqual(elsewhere.findings,[]);
  assert.match(elsewhere.observations[0].evidence,/destination not checked/);
});

test('business metadata recognizes contact channels but ignores authors, invalid values and references',async()=>{
  const {structuredBusinessEvidence}=await import('./dist/server/page-evidence.mjs');
  const structured=JSON.stringify({'@graph':[
    {'@type':'Person',email:'author@example.org',telephone:'509-555-0100'},
    {'@type':'Article',author:{'@type':'Organization',email:'publisher@example.org'}},
    {'@type':['Thing','https://schema.org/ProfessionalService'],
      contactPoint:[{'@type':'ContactPoint',telephone:'tel:+1 (509) 555-0142;ext=12',email:'not a mailbox'},{'@id':'https://example.org/elsewhere'}]}
  ]});
  assert.deepEqual(structuredBusinessEvidence(['{broken',structured]).contact,{phone:true,email:false});
  assert.deepEqual(structuredBusinessEvidence([JSON.stringify({'@type':'Person',email:'author@example.org'})]).contact,{phone:false,email:false});
  const store=JSON.stringify({'@type':'Store',telephone:'000',email:'mailto:info@example.org',address:{streetAddress:'123 Main St'},openingHours:['Mo 09:00-17:00']});
  assert.deepEqual(structuredBusinessEvidence([store]),{address:true,hours:true,contact:{phone:false,email:true}});
});

test('a metadata-only phone or email never passes as a customer-facing contact route or uses another request',async()=>{
  const {fullAudit}=await import('./dist/server/full-audit.mjs');
  const requested=[];
  const url=new URL('https://example.org/');
  const r=await fullAudit(url,'tool.test',{singlePage:true,publicURL,net:async target=>{requested.push(target.href);return {url,status:200,html:'fixture'};},
    parse:async()=>({links:[],top:new Set(),ids:new Set(),
      seo:{title:'Residential cleaning',description:'Book cleaning',canonical:[],robots:[],viewport:'width=device-width',lang:'en'},
      scan:{headings:['Residential cleaning'],vague:[],unlabeled:[],businessContact:{phone:true,email:true}}})
  });
  assert.deepEqual(requested,[url.href]);
  assert.equal(r.pages[0].contactDetails,false);
  assert.equal(r.priorities.length,0);
  assert.match(r.note,/No contact route verified/);
  assert.match(r.note,/Business contact metadata: Business phone and email found in structured data/);
  assert.doesNotMatch(r.note,/clickable phone|clickable email/);
});

test('Page Scan leads with a useful evidence-backed action and does not invent one on a clean page',async()=>{
  const {fullAudit}=await import('./dist/server/full-audit.mjs');
  const url=new URL('https://example.org/'), requested=[];
  const run=async ({links=[],robots=[],status=200,singlePage=true}={})=>fullAudit(url,'tool.test',{
    singlePage,publicURL,net:async target=>{requested.push(target.href);return {url:target,status,html:'fixture'};},
    parse:async()=>({links,ids:new Set(),top:new Set(),
      seo:{title:'Residential cleaning',description:'Cleaning',canonical:[],robots,viewport:'width=device-width',lang:'en'},
      scan:{headings:['Residential cleaning'],unlabeled:[],vague:[]}})
  });
  const contact=await run({links:[{href:'#quote',text:'Request a quote'}]});
  assert.deepEqual(requested,[url.href]);
  assert.equal(contact.focus.level,'Verify in a browser');
  assert.equal(contact.focus.action,'Tap the flagged contact or booking button on a phone.');
  assert.match(contact.note,/Start here \(Verify in a browser\).*\nWhy:.*#quote/);
  assert.equal(contact.priorities.length,0);
  const search=await run({robots:[{name:'robots',content:'noindex'}]});
  assert.equal(search.focus.level,'Found in the page source');
  assert.match(search.focus.action,/meant to appear in search/);
  const clean=await run();assert.equal(clean.focus.level,'No clear priority');
  assert.doesNotMatch(clean.note,/add (?:an? )?(?:contact|email|phone)/i);
  const blocked=await run({status:403});assert.equal(blocked.focus.level,'Could not verify');
  assert.match(blocked.focus.evidence,/403/);
  assert.equal((await run({status:403,singlePage:false})).focus.level,'Verify first');
});

test('the report displays a starting point when either mode supplies one',async()=>{
  const {runInNewContext}=await import('node:vm'),{readFileSync}=await import('node:fs');
  const html=readFileSync(new URL('./index.html',import.meta.url),'utf8');
  assert.match(html,/<section id="scan-focus"[^>]* hidden>/);
  const start=html.indexOf('function showAudit('),end=html.indexOf("$('form').addEventListener",start);
  const nodes=new Map(),make=()=>({hidden:false,children:[],replaceChildren(){this.children=[];},append(el){this.children.push(el);}});
  const get=id=>{if(!nodes.has(id))nodes.set(id,make());return nodes.get(id);};
  const data={singlePage:true,focus:{level:'Verify in a browser',action:'Tap the flagged button',evidence:'No target in page HTML.'},
    page:'https://example.org/',coverage:'One page checked',checked:1,remaining:0,priorities:[],additional:[],manual:[],pages:[]};
  const ctx={data,$:get,add(){},document:{createElement:make,dispatchEvent(){}},CustomEvent:class{}};
  runInNewContext(html.slice(start,end)+'showAudit(data);',ctx);
  assert.equal(get('scan-focus').hidden,false);
  assert.equal(get('scan-focus-action').textContent,'Tap the flagged button');
  assert.equal(get('scan-focus-evidence').textContent,'No target in page HTML.');
  data.singlePage=false;data.focus={level:'Evidence found',action:'Update the contact link',evidence:'The linked page returned HTTP 404.',url:'https://example.org/contact',affectedCount:1};
  runInNewContext('showAudit(data);',ctx);
  assert.equal(get('scan-focus').hidden,false);
  assert.equal(get('scan-focus-url').textContent,'Page: https://example.org/contact');
  data.focus=null;runInNewContext('showAudit(data);',ctx);
  assert.equal(get('scan-focus').hidden,true);
});

test('phone and email links distinguish empty destinations from plausible and unfamiliar formats',async()=>{
  const {contactLinkDestination,contactLinkEvidence}=await import('./dist/server/page-evidence.mjs');
  for(const href of ['tel:','tel:+','tel:%20','tel:;ext=42','mailto:','mailto:?subject=Questions','mailto:%20'])assert.equal(contactLinkDestination(href).state,'missing',href);
  for(const href of ['tel:+44-20-7946-0958;ext=12','tel:1-800-FLOWERS','mailto:hello%40example.org?subject=Hi','mailto:?to=hi%40example.org'])assert.equal(contactLinkDestination(href).state,'present',href);
  for(const href of ['mailto:placeholder','mailto:%ab','tel:CALLUS'])assert.equal(contactLinkDestination(href).state,'unverified',href);
  assert.equal(contactLinkDestination('/contact'),null);
  const row=contactLinkEvidence(['mailto:hi@example.org?subject=One','mailto:hi@example.org?subject=Two'].map(href=>({href})));
  assert.equal(row.email.size,1);
});

test('Page Scan flags missing contact destinations without checking them or overriding an existing form',async()=>{
  const {fullAudit}=await import('./dist/server/full-audit.mjs');
  const url=new URL('https://example.org/'),requested=[];
  const scan=async hasForm=>fullAudit(url,'tool.test',{singlePage:true,publicURL,
    net:async target=>{requested.push(target.href);return {url,status:200,html:'fixture'};},
    parse:async()=>({links:[{href:'tel:+',text:'Call'},{href:'mailto:?subject=Quote',text:'Email a quote'}],top:new Set(),hasForm,ids:new Set(),
      seo:{title:'Residential cleaning',description:'Cleaning',canonical:[],robots:[],viewport:'width=device-width',lang:'en'},
      scan:{headings:['Residential cleaning'],unlabeled:[],vague:[]}})});
  const r=await scan(false);
  assert.deepEqual(requested,[url.href]);
  assert.equal(r.priorities.length,0);
  assert.equal(r.pages[0].contactDetails,false);
  assert.equal(r.focus.level,'Verify in a browser');
  assert.match(r.focus.evidence,/without a number.*without a recipient/);
  assert.match(r.pages[0].observations[0].evidence,/No contact route verified/);
  const form=await scan(true);
  assert.match(form.pages[0].observations[0].evidence,/form in HTML/);
  assert.equal(form.focus.level,'No clear priority');
  assert.equal(form.manual.length,1);
});

test('Quick check reports an empty email button instead of counting it as clickable contact',async()=>{
  const url=new URL('https://example.org/');
  const r=await audit(url,'tool.test',async()=>({url,status:200,html:'fixture'}),async()=>({links:[{href:'mailto:?subject=Quote',text:'Email'}],top:new Set()}));
  assert.equal(r.email_count,0);
  assert.match(r.note,/Contact links to review:.*without a recipient/);
  assert.doesNotMatch(r.note,/add an email/i);
});

test('viewport check recognizes explicit zoom restrictions without claiming a browser or accessibility verdict',async()=>{
  const {viewportZoomEvidence}=await import('./dist/server/page-evidence.mjs');
  assert.deepEqual(viewportZoomEvidence(['width=device-width; USER-SCALABLE = NO maximum-scale=1.5','maximum-scale=1.5','user-scalable=0']),['user-scalable=no','maximum-scale=1.5','user-scalable=0']);
  assert.deepEqual(viewportZoomEvidence(['maximum-scale=yes']),['maximum-scale=yes']);
  assert.deepEqual(viewportZoomEvidence(['width=device-width, initial-scale=1','maximum-scale=2.0, user-scalable=yes','maximum-scale=-1','maximum-scale=bogus','x-maximum-scale=1','user-scalable=no, user-scalable=yes']),[]);
});

test('Page Scan includes mobile zoom evidence in its top action using only the original page response',async()=>{
  const {fullAudit}=await import('./dist/server/full-audit.mjs');
  const url=new URL('https://example.org/'),visited=[];
  const r=await fullAudit(url,'tool.test',{singlePage:true,publicURL,
    net:async target=>{visited.push(target.href);return {url,status:200,html:'fixture'};},
    parse:async()=>({links:[],top:new Set(),seo:{title:'Residential cleaning',description:'Book cleaning',canonical:[],robots:[],
      viewport:'width=device-width',viewports:['width=device-width','maximum-scale=1'],lang:'en'},
      scan:{headings:['Residential cleaning'],unlabeled:[],vague:[]}})});
  assert.deepEqual(visited,[url.href]);
  assert.equal(r.priorities.length,1);
  assert.equal(r.focus.level,'Found in the page source');
  assert.match(r.focus.evidence,/maximum-scale=1.*Some browsers override/);
  assert.match(r.note,/Start here.*Remove the mobile zoom restriction/);
  assert.equal(r.manual.length,0);
});

test('Full Audit groups identical HTML evidence before ranking, without hiding different settings or failed URLs',async()=>{
  const {fullAudit}=await import('./dist/server/full-audit.mjs');
  const root='https://example.org',requests=[];
  const r=await fullAudit(new URL(root+'/'),'tool.test',{publicURL,
    net:async url=>{
      requests.push(url.pathname);
      return {url,status:['/old','/gone','/sitemap.xml'].includes(url.pathname)?404:200,html:url.pathname};
    },
    parse:async path=>({top:new Set(),links:path==='/'?['/contact','/about','/services','/old','/gone'].map(href=>({href,text:href})):[],seo:{
      title:path,description:path==='/'?'Home description':'',canonical:[],robots:[],lang:'en',
      viewport:path==='/services'?'maximum-scale=1.5':'user-scalable=no'}})});
  const verify=[...r.priorities,...r.additional];
  const [group,variant]=verify.filter(x=>x.title.includes('restrict mobile zoom'));
  assert.deepEqual(group.affectedPages,[root+'/',root+'/contact',root+'/about']);
  assert.match(variant.evidence,/maximum-scale=1.5/);
  assert.equal(variant.affectedPages,undefined);
  assert.deepEqual(verify.filter(x=>x.title==='Page not found').map(x=>x.url).sort(),[root+'/gone',root+'/old']);
  assert.deepEqual(r.manual.find(x=>x.title==='No meta description detected').affectedPages,[root+'/contact',root+'/about',root+'/services']);
  assert.match(r.note,/zoom \(3 sampled pages\)/);
  assert.match(r.note,/No meta description detected \(3 sampled pages\)/);
  assert.deepEqual(requests.slice().sort(),['/','/about','/contact','/gone','/old','/services','/sitemap.xml']);
});

test('grouped audit findings show each affected page once in the report used for printing',async()=>{
  const {runInNewContext}=await import('node:vm'),{readFileSync}=await import('node:fs');
  const html=readFileSync(new URL('./index.html',import.meta.url),'utf8');
  const start=html.indexOf('function showAudit('),end=html.indexOf("$('form').addEventListener",start);
  const nodes=new Map(),make=()=>({children:[],replaceChildren(){this.children=[];},append(el){this.children.push(el);}});
  const get=id=>{if(!nodes.has(id))nodes.set(id,make());return nodes.get(id);};
  const urls=['https://example.org/','https://example.org/contact'];
  const data={singlePage:false,page:urls[0],checked:2,remaining:0,pages:[],additional:[],manual:[],contactSummary:'Inquiry form found.',
    priorities:[{title:'Zoom restricted',url:urls[0],evidence:'Zoom setting in HTML.',affectedPages:urls}]};
  const add=(el,tag,txt)=>el.append(txt);
  runInNewContext(html.slice(start,end)+'showAudit(data);',{data,$:get,add,document:{createElement:make,dispatchEvent(){}},CustomEvent:class{}});
  assert.equal(get('audit-contact-summary').hidden,false);
  assert.equal(get('audit-contact-summary').textContent,'Contact options: Inquiry form found.');
  assert.deepEqual(get('audit-priorities').children[0].children,['Zoom restricted','Zoom setting in HTML.','Found on 2 sampled pages:',...urls]);
});

test('canonical URLs resolve against the HTML base and duplicate declarations count once',async()=>{
  const {pageEvidence}=await import('./dist/server/page-evidence.mjs');
  const result=pageEvidence({baseHref:'/catalog/',seo:{title:'Services',description:'Service page',robots:[],
    canonical:['old','https://example.org/catalog/old','javascript:bad'],viewport:'width=device-width',lang:'en'}},'https://example.org/page/');
  assert.deepEqual(result.canonical,['https://example.org/catalog/old']);
  assert.equal(result.findings.length,0);
});

test('Full Audit cross-checks sampled canonical targets and never fetches a URL just because it was declared',async()=>{
  const {fullAudit}=await import('./dist/server/full-audit.mjs');
  const base='https://example.org',requests=[];
  const declarations={'/':['/removed'],'/about':['/removed'],'/booking':['/hidden'],'/other':['/not-sampled'],'/info':['/denied'],
    '/conflict':['/removed','/hidden'],'/fragment':['/removed#contact']};
  const routes=['/about','/booking','/removed','/hidden','/other','/info','/denied','/conflict','/fragment'];
  const net=async url=>{
    requests.push(url.pathname);
    return {url,html:url.pathname,status:{'/removed':410,'/denied':403,'/sitemap.xml':404}[url.pathname]??200,
      robotsHeader:url.pathname==='/hidden'?'noindex':''};
  };
  const parse=async path=>({links:path==='/'?routes.map(href=>({href,text:href})):[],top:new Set(),seo:{
    title:'Page '+path,description:'Service details',canonical:declarations[path]||[],robots:[],viewport:'width=device-width',lang:'en'}});
  const r=await fullAudit(new URL(base+'/'),'tool.test',{publicURL,net,parse});
  const found=[...r.priorities,...r.additional].filter(x=>x.title.startsWith('Preferred search URL'));
  assert.equal(found.length,2);
  assert.deepEqual(found.find(x=>x.title.endsWith('not found')).affectedPages,[base+'/',base+'/about']);
  assert.match(found.find(x=>x.title.endsWith('not found')).evidence,/HTTP 410/);
  assert.match(found.find(x=>x.title.endsWith('not to be indexed')).evidence,/hidden.*asks not to be indexed/);
  assert.match(r.note,/Preferred search URL was not found.*2 sampled pages/);
  assert.equal(requests.length,11);
  assert.equal(requests.includes('/not-sampled'),false);
  requests.length=0;
  const single=await fullAudit(new URL(base+'/'),'tool.test',{publicURL,net,parse,singlePage:true});
  assert.deepEqual(requests,['/']);
  assert.equal(single.priorities.length,0);
});

test('Full Audit names sampled inquiry links to missing pages without rechecking or upgrading uncertain responses',async()=>{
  const {fullAudit}=await import('./dist/server/full-audit.mjs');
  const base='https://example.org',requests=[];
  const links={
    '/':[{href:'/old-intake',text:'Request a Free Consultation'},{href:'/services',text:'Services'},{href:'/blocked',text:'Book now'},{href:'/story',text:'Read our story'},{href:'/resources',text:'Resources'},{href:'https://external.org/book',text:'Book now'}],
    '/services':[{href:'/old-intake',text:'Contact us'},{href:'/old-intake',text:'Contact us'}],
    '/resources':[{href:'old-intake',text:'Contact us'}]
  };
  const parse=async path=>({baseHref:path==='/resources'?'/different/':null,links:links[path]||[],top:new Set(),seo:{
    title:'Page '+path,description:'Service details',canonical:[],robots:[],viewport:'width=device-width',lang:'en'}});
  const net=async url=>{
    requests.push(url.href);
    return {url,status:{'/old-intake':404,'/blocked':403,'/story':410,'/sitemap.xml':404}[url.pathname]??200,html:url.pathname};
  };
  const result=await fullAudit(new URL(base+'/'),'tool.test',{publicURL,net,parse});
  const important=result.priorities[0];
  assert.match(important.title,/Contact or booking link/);
  assert.equal(important.url,base+'/old-intake');
  assert.match(important.evidence,/HTTP 404.*2 sampled pages.*Request a Free Consultation.*Contact us.*\/services/);
  assert.doesNotMatch(important.evidence,/resources/);
  assert.equal(result.priorities.find(x=>x.url===base+'/story').title,'Page not found');
  assert.equal(result.manual.find(x=>x.url===base+'/blocked').title,'Page could not be verified');
  assert.match(result.note,/Contact or booking link leads to a missing page/);
  assert.equal(new Set(requests).size,requests.length);
  assert.equal(requests.length,7);
});

test('Page Scan distinguishes image-only controls with no static name from decorative or named controls',async()=>{
  const {collectScan,scanEvidence}=await import('./dist/server/page-evidence.mjs');
  const handlers=new Map(),rewriter={on(key,handler){handlers.set(key,handler);return this;}};
  const collect=collectScan(rewriter,'');
  const emit=(key,tagName,attrs={})=>{
    let end=()=>{};handlers.get(key).element({tagName,canHaveContent:tagName!=='img',hasAttribute:k=>Object.hasOwn(attrs,k),getAttribute:k=>attrs[k]??null,onEndTag:fn=>{end=fn;}});
    return ()=>end();
  };
  const controls='a[href],button';const maybeName='svg, object, [aria-label], [aria-labelledby], [title]';
  const image=(tag,attrs,img,body)=>{
    const close=emit(controls,tag,attrs);
    emit('img','img',img);
    body?.();close();
  };
  emit('img','img',{alt:''}); // A decorative standalone image is not a control.
  image('a',{href:'/appointments/?source=campaign'},{alt:''});
  image('button',{},{src:'save.svg'});
  image('a',{href:'/shop'},{alt:'Shop'});
  image('a',{href:'/contact','aria-label':'Contact us'},{alt:''});
  image('button',{'aria-labelledby':'label-from-script'},{alt:''});
  image('button',{title:'Print'},{alt:''});
  image('button',{disabled:''},{alt:''});
  image('button',{}, {alt:''},()=>handlers.get(controls).text({text:'Save'}));
  image('button',{}, {alt:''},()=>emit(maybeName,'svg'));
  image('a',{href:'/hidden'}, {hidden:'',alt:''});
  const result=collect();
  assert.deepEqual(result.imageControlsWithoutName,[{kind:'Link',href:'/appointments/?source=campaign'},{kind:'Button',href:''}]);
  const report=scanEvidence({scan:result,links:[]},'https://example.org/','Example shop');
  assert.equal(report.findings.length,1);
  assert.equal(report.findings[0].state,'manual');
  assert.match(report.findings[0].evidence,/1 image link and 1 image button.*\/appointments\//);
  assert.doesNotMatch(report.findings[0].evidence,/campaign|\/hidden/);
});

test('image-only control evidence is included in Page Scan using its original request',async()=>{
  const {fullAudit}=await import('./dist/server/full-audit.mjs');
  const target=new URL('https://example.org/'),seen=[];
  const r=await fullAudit(target,'tool.test',{singlePage:true,publicURL,
    net:async url=>{seen.push(url.href);return {url,status:200,html:'fixture'};},
    parse:async()=>({links:[],top:new Set(),seo:{title:'About the shop',description:'About',canonical:[],robots:[],viewport:'width=device-width',lang:'en'},
      scan:{vague:[],unlabeled:[],headings:[],imageControlsWithoutName:[{kind:'Link',href:'/shop'}]}})});
  assert.deepEqual(seen,[target.href]);assert.equal(r.focus.level,'Verify in a browser');
  assert.match(r.note,/Start here.*flagged image links or buttons/);
  assert.match(r.note,/Why:.*\/shop/);
});

test('Page Scan reads known embedded content without treating unnamed frames as failed content or exposing their URLs',async()=>{
  const {collectScan,scanEvidence}=await import('./dist/server/page-evidence.mjs');
  const handlers=new Map(),rewriter={on(key,handler){handlers.set(key,handler);return this;}};
  const scan=collectScan(rewriter,'');
  const emit=(key,tagName,attrs={})=>{
    let end=()=>{};handlers.get(key).element({tagName,canHaveContent:true,hasAttribute:k=>Object.hasOwn(attrs,k),getAttribute:k=>attrs[k]??null,onEndTag:fn=>{end=fn;}});
    return ()=>end();
  };
  const frame=attrs=>emit('iframe','iframe',attrs);
  frame({src:'https://www.google.com/maps/embed?private=unknown'});
  frame({src:'about:blank','data-src':'//calendly.com/demo/booking','aria-labelledby':'added-by-script'});
  frame({src:'https://player.vimeo.com/video/42',title:'Meet the staff'});
  frame({src:'https://docs.google.com/forms/d/demo/viewform'});
  frame({src:'https://www.youtube.com.evil.org/embed/not-video'});
  frame({src:'/native-widget'});
  frame({src:'https://www.youtube.com/embed/private',srcdoc:'standalone'});
  frame({src:'https://www.youtube.com/embed/private',hidden:''});
  const hidden=emit('template, noscript, [hidden], [aria-hidden], [style]','template');
  frame({src:'https://www.youtube.com/embed/private'});hidden();
  const r=scanEvidence({scan:scan(),links:[]},'https://example.org/','Example shop');
  assert.match(r.observations.find(p=>p.label==='Embedded content').evidence,/1 map, 1 scheduling \(deferred\), 1 video, 1 form.*not checked/);
  assert.match(r.observations[0].evidence,/No contact route verified/);
  const result=r.findings.find(f=>f.title==='Check labels on embedded content');
  assert.equal(result.state,'manual');
  assert.match(result.evidence,/2 detected frames.*map, form/);
  assert.doesNotMatch(JSON.stringify(r),/private=|evil\.org|calendly\.com/);
});

test('embed label evidence reaches Page Scan notes without requesting any frame',async()=>{
  const {fullAudit}=await import('./dist/server/full-audit.mjs');
  const target=new URL('https://example.org/'),seen=[];
  const r=await fullAudit(target,'tool.test',{singlePage:true,publicURL,
    net:async url=>{seen.push(url.href);return {url,status:200,html:'fixture'};},
    parse:async()=>({links:[],top:new Set(),seo:{title:'About the shop',description:'About',canonical:[],robots:[],viewport:'width=device-width',lang:'en'},
      scan:{vague:[],unlabeled:[],headings:[],frames:[{source:'https://www.youtube.com/embed/demo',named:false}]}})});
  assert.deepEqual(seen,[target.href]);assert.equal(r.focus.level,'Verify in a browser');
  assert.match(r.note,/Start here.*flagged embeds/);
  assert.match(r.note,/Embedded content: Recognized embeds declared in HTML: 1 video/);
});

test('a site challenge with HTTP 200 is not parsed as page content or retried',async t=>{
  const host='https://private-tool.example.org',external=[];
  t.mock.method(globalThis,'fetch',async raw=>{
    const url=new URL(raw);
    if(url.hostname==='cloudflare-dns.com')return Response.json({Status:0,Answer:url.searchParams.get('type')==='A'?[{type:1,data:'93.184.216.34'}]:[]});
    external.push(url.href);
    return new Response('<title>Just a moment</title><a href="/extra">Another link</a>',{headers:{'Content-Type':'text/html','cf-mitigated':'challenge'}});
  });
  const env={LIMITS:{prepare:()=>({bind:()=>({run:async()=>({meta:{changes:1}})})})}};
  const run=mode=>worker.fetch(new Request(host+'/check',{method:'POST',headers:{'oai-authenticated-user-id':'owner',Origin:host,'Content-Type':'application/json'},body:JSON.stringify({url:'example.org',mode})}),env);
  for(const mode of ['scan','full']){
    const res=await run(mode),report=await res.json();
    assert.equal(res.status,200);assert.equal(report.checked,0);assert.equal(report.pages[0].state,'Browser challenge');
    assert.equal(report.priorities.length,0);
    assert.match(report.coverage,/browser challenge instead of page content/);
    assert.match(report.manual[0].evidence,/does not establish an outage/);
    assert.doesNotMatch(report.note,/no page title|missing contact/i);
  }
  const quick=await run('quick');assert.equal(quick.status,422);assert.match((await quick.json()).error,/browser challenge/);
  assert.deepEqual(external,Array(3).fill('https://example.org/'));
});

test('a challenge at a Quick Check contact destination is manual, not reached or broken',async()=>{
  const url=new URL('https://example.org/');
  const report=await audit(url,'tool.test',async target=>target.pathname==='/'?{url,status:200,html:'fixture'}:{url:target,status:200,challenge:true},
    async()=>({top:new Set(['/contact']),links:[{href:'/contact',text:'Contact'}]}));
  assert.equal(report.checks[0].state,'Needs a manual check');
  assert.match(report.recommendation.reason,/browser challenge instead of the contact page/);
  assert.match(report.note,/Browser challenge instead of page content/);
});

test('Full Audit accounts separately for readable pages, challenge responses, and other unverified content',async()=>{
  const {fullAudit}=await import('./dist/server/full-audit.mjs');
  const net=async url=>({url,status:url.pathname==='/sitemap.xml'?404:url.pathname==='/blocked-link'?403:200,challenge:url.pathname==='/challenge',html:url.pathname});
  const parse=async body=>({top:new Set(),links:body==='/'?['/challenge','/blocked-link'].map(href=>({href,text:href})):[]});
  const r=await fullAudit(new URL('https://example.org/'),'tool.test',{net,parse,publicURL});
  assert.match(r.coverage,/1 of 3 sampled HTTPS URLs.*1 URL returned a browser challenge.*1 other URL had no page-content verdict/);
  assert.equal(r.checked,1);
});

test('contact text collection ignores template and hidden markup, then resumes after each section',async()=>{
  const {collectContactMarkup}=await import('./dist/server/index.js');
  const handlers=new Map();let doc;
  const rewriter={on(key,handler){handlers.set(key,handler);return this;},onDocument(h){doc=h;return this;}};
  const source=collectContactMarkup(rewriter);
  const fixture=(tagName,attrs={})=>{
    let onEnd;const element={tagName,canHaveContent:true,hasAttribute:k=>Object.hasOwn(attrs,k),getAttribute:k=>attrs[k]??null,onEndTag:fn=>{onEnd=fn;}};
    return {element,close:()=>onEnd?.()};
  };
  const hidden=[...handlers.values()][0],linkHandler=handlers.get('[data-cfemail], a[href]');
  const template=fixture('template'),nested=fixture('div',{style:'display: none !important'}),link=fixture('a',{href:'mailto:example@example.org','data-cfemail':'example'});
  hidden.element(template.element);hidden.element(nested.element);
  assert.equal(source.inactive(link.element),true);
  linkHandler.element(link.element);doc.text({text:'example@example.org (509) 555-0199'});
  nested.close();template.close();
  assert.deepEqual(source.markers(),{email:false,phone:false,protectedEmail:false});
  assert.equal(source.inactive(link.element),false);
  const visible=fixture('a',{'aria-hidden':'true','data-cfemail':'live'});
  assert.equal(source.inactive(visible.element),false);
  linkHandler.element(visible.element);
  doc.text({text:'sales&#64;'});doc.text({text:'example.org (509) 555-0123'});
  assert.deepEqual(source.markers(),{email:true,phone:true,protectedEmail:true});
});

test('hidden contact links do not become reachable routes or crawl targets',async()=>{
  const {fullAudit}=await import('./dist/server/full-audit.mjs'),url=new URL('https://example.org/'),visited=[];
  const parsed={top:new Set(['/contact']),links:[{href:'/contact',text:'Contact us',inactive:true},{href:'mailto:test@example.org',inactive:true}],markers:{},
    seo:{title:'House cleaning',description:'Local service',canonical:[],robots:[],viewport:'width=device-width',lang:'en'},
    scan:{vague:[],unlabeled:[],headings:[]}};
  const net=async target=>{visited.push(target.href);return {url:target,status:target.pathname==='/sitemap.xml'?404:200,html:'fixture'};};
  const scan=await fullAudit(url,'tool.test',{singlePage:true,publicURL,net,parse:async()=>parsed});
  assert.match(scan.note,/No contact route verified/);
  assert.match(scan.note,/Found 2 contact links in templates/);
  assert.equal(scan.pages[0].contactDetails,false);
  assert.deepEqual(visited,[url.href]);
  visited.length=0;
  const quick=await audit(url,'tool.test',net,async()=>parsed);
  assert.equal(quick.email_count,0);assert.equal(quick.contacts.length,0);
  assert.match(quick.note,/links in hidden markup were not counted/);
  assert.deepEqual(visited,[url.href]);
  visited.length=0;
  await fullAudit(url,'tool.test',{publicURL,net,parse:async()=>parsed});
  assert.deepEqual(visited,[url.href,url.origin+'/sitemap.xml']);
});

test('contact link comparison flags only unambiguous label mismatches and ignores formatting, hidden links, and aliases that cannot be compared',async()=>{
  const {contactLinkEvidence}=await import('./dist/server/page-evidence.mjs');
  const links=[
    {href:'tel:+15095550123',labelText:'(509) 555-0124'},
    {href:'tel:+15095550123',labelText:'(509) 555-0123'},
    {href:'tel:1-800-FLOWERS',labelText:'1 (800) 555-0123'},
    {href:'tel:5550123;phone-context=+1-509',labelText:'(509) 555-0123'},
    {href:'tel:+442079460958',labelText:'020 7946 0958'},
    {href:'mailto:service%40example.org?subject=Quote',labelText:'hello&#64;example.org'},
    {href:'mailto:Hello@example.org',labelText:'HELLO@example.ORG'},
    {href:'mailto:other@example.org?cc=display@example.org',labelText:'display@example.org'},
    {href:'mailto:a@example.org,b@example.org',labelText:'a@example.org'},
    {href:'mailto:hidden@example.org',labelText:'other@example.org',inactive:true},
    {href:'mailto:hidden@example.org',text:'ariaonly@example.org'}
  ];
  const evidence=contactLinkEvidence(links);
  assert.deepEqual(evidence.mismatch,{phone:1,email:1});
  assert.equal(evidence.inactive,1);
});

test('single and full reports flag a contact label discrepancy without contacting either destination',async()=>{
  const {fullAudit}=await import('./dist/server/full-audit.mjs'),url=new URL('https://example.org/'),visited=[];
  const parsed={top:new Set(),links:[{href:'mailto:service@example.org',labelText:'hello@example.org'}],
    seo:{title:'House cleaning',description:'Local service',canonical:[],robots:[],viewport:'width=device-width',lang:'en'},scan:{vague:[],unlabeled:[],headings:[]}};
  const net=async target=>{visited.push(target.href);return {url:target,status:target.pathname==='/sitemap.xml'?404:200,html:'fixture'};};
  const scan=await fullAudit(url,'tool.test',{singlePage:true,publicURL,net,parse:async()=>parsed});
  assert.equal(scan.focus.level,'Verify in a browser');
  assert.match(scan.note,/Start here.*intended phone number or email/);
  assert.doesNotMatch(scan.note,/hello@example|service@example/);
  assert.deepEqual(visited,[url.href]);
  visited.length=0;
  const full=await fullAudit(url,'tool.test',{publicURL,net,parse:async()=>parsed});
  assert.match(full.note,/Contact link text differs from the destination/);
  assert.deepEqual(visited,[url.href,url.origin+'/sitemap.xml']);
  visited.length=0;
  const quick=await audit(url,'tool.test',net,async()=>parsed);
  assert.match(quick.labelMismatch,/1 email link.*text and destination differ/);
  assert.deepEqual(visited,[url.href]);
});

test('Full Audit leads with the observed broken inquiry path and omits the recommendation for a clean sample',async()=>{
  const {fullAudit}=await import('./dist/server/full-audit.mjs'),url=new URL('https://example.org/'),visited=[];
  const run=broken=>fullAudit(url,'tool.test',{publicURL,net:async target=>{
    visited.push(target.pathname);
    return {url:target,status:target.pathname==='/sitemap.xml'?404:broken&&target.pathname==='/contact'?404:200,html:target.pathname};
  },parse:async path=>({top:new Set(),links:path==='/'?[{href:'/contact',text:'Contact us'}]:[],
    seo:{title:path,description:'Business site',robots:[],canonical:[],viewport:'width=device-width',lang:'en'}})});
  const issue=await run(true);
  assert.equal(issue.focus.level,'Evidence found');
  assert.equal(issue.focus.url,url.origin+'/contact');
  assert.match(issue.focus.action,/working destination/);
  assert.match(issue.focus.evidence,/HTTP 404/);
  assert.match(issue.note,/Start here.*working destination.*\nPage: https:\/\/example.org\/contact/);
  assert.deepEqual(visited,['/','/sitemap.xml','/contact']);
  visited.length=0;
  const clean=await run(false);
  assert.equal(clean.focus,null);assert.doesNotMatch(clean.note,/Start here/);
  assert.deepEqual(visited,['/','/sitemap.xml','/contact']);
});

test('Page Scan and Full Audit flag mobile inquiry keyboards using only the existing HTML responses',async()=>{
  const {fullAudit}=await import('./dist/server/full-audit.mjs'),url=new URL('https://example.org/'),visited=[];
  const run=singlePage=>fullAudit(url,'tool.test',{singlePage,publicURL,net:async target=>{
    visited.push(target.pathname);
    return {url:target,status:target.pathname==='/sitemap.xml'?404:200,html:target.pathname};
  },parse:async path=>({top:new Set(),links:path==='/'?[{href:'/contact',text:'Contact'}]:[],
    hasForm:true,inquiryKeyboard:['email','phone numbers'],
    seo:{title:'House cleaning',description:'Business site',robots:[],canonical:[],viewport:'width=device-width',lang:'en'}})});
  const page=await run(true);
  assert.equal(page.focus.level,'Verify in a browser');
  assert.match(page.note,/inputmode=email and inputmode=tel/);
  assert.deepEqual(visited,['/']);
  visited.length=0;
  const full=await run(false);
  assert.equal(full.focus.level,'Verify first');
  assert.equal(full.focus.affectedCount,2);
  assert.equal(full.manual.filter(f=>f.title==='Check mobile keyboards on inquiry forms').length,1);
  assert.deepEqual(visited,['/','/sitemap.xml','/contact']);
});

test('shared title review uses distinct sampled pages and excludes intentional variants without extra requests',async()=>{
  const {fullAudit}=await import('./dist/server/full-audit.mjs');
  const url=new URL('https://example.org/'),visited=[];
  const targets=['/services','/contact','/alias','/hidden','/missing','/services/','/long-a','/long-b'];
  const run=singlePage=>fullAudit(url,'tool.test',{singlePage,publicURL,net:async target=>{
    visited.push(target.pathname);
    return {url:target,status:['/sitemap.xml','/missing'].includes(target.pathname)?404:200,html:target.pathname};
  },parse:async path=>({links:path==='/'?targets.map(href=>({href,text:href})):[],top:new Set(),
    seo:{title:path.startsWith('/long-')?'Shared prefix '.repeat(17)+path:path==='/contact'?'House   Cleaning':'House cleaning',
      description:'Business site',robots:path==='/hidden'?[{name:'robots',content:'noindex'}]:[],canonical:path==='/alias'?['/never-fetched']:[],
      viewport:'width=device-width',lang:'en'}})});
  const full=await run(false),matches=full.manual.filter(x=>x.kind==='shared-page-title');
  assert.equal(matches.length,1);
  assert.deepEqual(new Set(matches[0].affectedPages),new Set([url.href,url.origin+'/services',url.origin+'/contact']));
  assert.match(full.note,/Found “House cleaning” in the HTML title of 3 sampled pages/);
  assert.deepEqual(new Set(visited),new Set(['/',...targets,'/sitemap.xml']));
  assert.equal(visited.length,10);
  visited.length=0;
  const page=await run(true);
  assert.equal(page.manual.some(x=>x.kind==='shared-page-title'),false);
  assert.deepEqual(visited,['/']);
});

test('Full Audit reports inquiry links redirected home as review items without extra requests',async()=>{
  const {fullAudit}=await import('./dist/server/full-audit.mjs');
  const url=new URL('https://example.org/'),visited=[];
  const run=(form,singlePage=false)=>fullAudit(url,'tool.test',{singlePage,publicURL,net:async target=>{
    visited.push(target.pathname);
    const dest=['/booking','/news'].includes(target.pathname)?url:target;
    return {url:dest,status:target.pathname==='/sitemap.xml'?404:target.pathname==='/contact'?403:200,html:dest.pathname};
  },parse:async path=>({hasForm:form,top:new Set(),links:path==='/'?[{href:'/booking',text:'Book online'},{href:'/news',text:'News'},{href:'/contact',text:'Contact'}]:[],
    seo:{title:'Local business',description:'A service',robots:[],canonical:[],viewport:'width=device-width',lang:'en'}})});
  const noForm=await run(false);
  const findings=noForm.manual.filter(f=>f.kind==='inquiry-home-redirect');
  assert.equal(findings.length,1);
  assert.equal(findings[0].url,url.origin+'/booking');
  assert.equal(noForm.priorities.length,0);
  assert.match(noForm.focus.action,/promised contact or booking option/);
  assert.match(noForm.note,/“Book online”/);
  assert.deepEqual(new Set(visited),new Set(['/','/sitemap.xml','/booking','/news','/contact']));
  assert.equal(visited.length,5);
  visited.length=0;
  const form=await run(true);
  assert.equal(form.focus,null);
  assert.match(form.manual.find(f=>f.kind==='inquiry-home-redirect').evidence,/may be intentional/);
  visited.length=0;
  await run(false,true);
  assert.deepEqual(visited,['/']);
});

test('Full Audit carries scope, sitemap, and distinct destinations into the copied note',async()=>{
  const {fullAudit}=await import('./dist/server/full-audit.mjs'),url=new URL('https://example.org/'),visited=[];
  const run=(count,singlePage=false)=>fullAudit(url,'tool.test',{singlePage,publicURL,net:async target=>{
    visited.push(target.pathname);
    const dest=target.pathname==='/alias'?url:target;
    return {url:dest,status:target.pathname==='/sitemap.xml'?404:200,html:dest.pathname};
  },parse:async path=>({top:new Set(),links:path==='/'&&count?[{href:'/alias',text:'Alias'},...Array.from({length:count-1},(_,i)=>({href:'/page-'+i,text:'Details'}))]:[]})});
  const limited=await run(12);
  assert.match(limited.coverage,/10 of 10 sampled HTTPS URLs.*9 distinct pages after redirects.*10-URL sample limit.*3 more discovered URLs were not sampled/);
  assert.match(limited.note,/Sitemap discovery: No sitemap URL list read \(HTTP 404\)/);
  assert.match(limited.note,/3 more discovered URLs were not sampled/);
  assert.equal(visited.length,11);
  visited.length=0;
  const small=await run(1);
  assert.match(small.coverage,/1 distinct page after redirects.*sample, not a sitewide crawl/);
  assert.doesNotMatch(small.coverage,/sample limit/);
  assert.equal(visited.length,3);
  visited.length=0;
  const scan=await run(0,true);
  assert.match(scan.coverage,/No eligible links were found/);
  assert.doesNotMatch(scan.note,/Sitemap discovery/);
  assert.deepEqual(visited,['/']);
});

test('Full Audit groups repeated empty phone and email links and surfaces them without visiting a destination',async()=>{
  const {fullAudit}=await import('./dist/server/full-audit.mjs'),base='https://example.org',visited=[];
  const r=await fullAudit(new URL(base+'/'),'tool.test',{publicURL,async net(target){
    visited.push(target.href);
    return {url:target,status:target.pathname==='/sitemap.xml'?404:200,html:target.pathname};
  },parse:async path=>({top:new Set(),links:[
    ...(path==='/'?[{href:'/services',text:'Services'},{href:'/contact',text:'Contact'}]:[]),
    ...(path==='/contact'?[{href:'mailto:hidden@example.org',labelText:'other@example.org',inactive:true}]:
      [{href:'tel:+',text:'Call us'},{href:'mailto:?subject=Quote',text:'Email for quote'},
       {href:'mailto:team@example.org',labelText:'hello@example.org'}])
  ]})});
  const missing=r.manual.filter(x=>x.kind==='missing-contact-destination');
  const mismatch=r.manual.filter(x=>x.kind==='contact-label-mismatch');
  assert.equal(missing.length,1);
  assert.equal(mismatch.length,1);
  assert.deepEqual(missing[0].affectedPages,[base+'/',base+'/services']);
  assert.deepEqual(mismatch[0].affectedPages,missing[0].affectedPages);
  // A real alternate mail link makes the mismatch a higher-priority review.
  assert.match(r.focus.action,/correct phone number or email/);
  assert.match(r.note,/without a number.*without a recipient/);
  assert.doesNotMatch(r.note,/team@example\.org|hello@example\.org/);
  assert.equal(r.priorities.length,0);
  assert.deepEqual(new Set(visited),new Set([base+'/',base+'/services',base+'/contact',base+'/sitemap.xml']));
  assert.equal(visited.length,4);
});

test('Full Audit summarizes distinct customer contact routes without contacting anyone or counting redirects twice',async()=>{
  const {fullAudit}=await import('./dist/server/full-audit.mjs'),base='https://example.org',visited=[];
  const r=await fullAudit(new URL(base+'/'),'tool.test',{publicURL,async net(target){
    visited.push(target.href);const dest=target.pathname==='/alias'?new URL('/contact',target):target;
    return {url:dest,status:target.pathname==='/sitemap.xml'?404:200,html:dest.pathname};
  },parse:async path=>({top:new Set(),hasForm:path==='/contact',unverifiedForm:path==='/details',markers:path==='/details'?{phone:true}:null,
    links:path==='/'?[{href:'/alias',text:'About'},{href:'/contact',text:'Contact'},{href:'/details',text:'Details'},{href:'tel:+15095550123'},{href:'mailto:team@example.org'}]:[]})});
  assert.match(r.contactSummary,/inquiry forms on 1 page; clickable phone links on 1 page; clickable email links on 1 page/);
  assert.match(r.contactSummary,/details in text without a detected phone or email link on 1 page; forms or embeds of unclear purpose on 1 page/);
  assert.match(r.note,/Contact options: Found in sampled HTML/);
  assert.doesNotMatch(r.note,/5095550123|team@example/);
  assert.deepEqual(new Set(visited),new Set(['','/alias','/contact','/details','/sitemap.xml'].map(x=>x?base+x:base+'/')));
  assert.equal(visited.length,5);
});

test('Full Audit shows where ordinary broken links were found and distinguishes sitemap-only entries',async()=>{
  const {fullAudit}=await import('./dist/server/full-audit.mjs'),root='https://example.org',visited=[];
  const result=await fullAudit(new URL(root+'/'),'tool.test',{publicURL,async net(target){
    const path=target.pathname;visited.push(path);
    const html=path==='/sitemap.xml'?'<urlset><url><loc>'+root+'/old</loc></url><url><loc>'+root+'/archive</loc></url></urlset>':path;
    return {url:target,status:path==='/old'?410:path==='/archive'?404:200,html};
  },parse:async path=>({top:new Set(),links:path==='/'?[{href:'/old',text:'Old catalog'},{href:'/info',text:'Info'}]:
    path==='/info'?[{href:'/old',text:'Browse the catalog'},{href:'/archive',text:'Hidden link',inactive:true}]:[]})});
  const catalog=result.priorities.find(f=>f.url===root+'/old');
  assert.match(catalog.evidence,/HTTP 410.*2 sampled pages.*Old catalog.*Browse the catalog.*Listed in the sitemap/);
  assert.match(result.focus.action,/Update the links on the listed pages/);
  const archive=result.priorities.find(f=>f.url===root+'/archive');
  assert.match(archive.evidence,/HTTP 404.*Listed in the sitemap/);
  assert.match(archive.focus.action,/update the sitemap/);
  assert.doesNotMatch(archive.evidence,/Hidden link|Found in the checked HTML/);
  assert.match(result.note,/Browse the catalog/);
  assert.deepEqual(new Set(visited),new Set(['/','/info','/old','/archive','/sitemap.xml']));
  assert.equal(visited.length,5);
});

test('overlapping visibility and ID handlers do not overwrite one another at the end of a tag',async()=>{
  const {collectContactMarkup,multiplexEndTags}=await import('./dist/server/index.js');
  const registrations=[];
  const native={on(s,h){registrations.push([s,h]);return this;},onDocument(h){return this;},transform(r){return r;}};
  const rw=multiplexEndTags(native),contact=collectContactMarkup(rw),refEnds=[];
  rw.on('[id]',{element(e){e.onEndTag(()=>refEnds.push(e.getAttribute('id')));}});
  rw.transform(null);
  function start(tag,attrs,match){
    let end;
    for(const [key,h] of registrations)if(key==='*'||match.includes(key)){
      // Each matching selector can receive a distinct wrapper; the runtime
      // still keeps only the last end callback for this start tag.
      h.element({tagName:tag,canHaveContent:true,
        hasAttribute:k=>Object.hasOwn(attrs,k),getAttribute:k=>attrs[k]??null,onEndTag:fn=>{end=fn;}});
    }
    return ()=>end?.({});
  }
  const selector=registrations[1][0];
  const script=start('script',{id:'theme-script'},[selector,'[id]']);
  assert.equal(contact.inactive(),true);
  script();
  assert.deepEqual(refEnds,['theme-script']);
  assert.equal(contact.inactive(),false);
  const outer=start('div',{id:'hidden-wrapper',hidden:''},[selector,'[id]']);
  const inner=start('div',{id:'hidden-child',style:'display:none'},[selector,'[id]']);
  inner();
  assert.equal(contact.inactive(),true);
  outer();
  assert.equal(contact.inactive(),false);
  assert.deepEqual(refEnds,['theme-script','hidden-child','hidden-wrapper']);
});

test('Page Scan can use the first 750,000 HTML bytes without raising the read cap',async()=>{
  const {limitedHTML}=await import('./dist/server/index.js');
  const bytes=new TextEncoder().encode('x'.repeat(749999)+'é'+'<a href="/tail">Tail</a>');
  let cancelled=false;
  const response=new Response(new ReadableStream({
    start(controller){controller.enqueue(bytes);},cancel(){cancelled=true;}
  }),{headers:{'Content-Type':'text/html; charset=UTF-8'}});
  const partial=await limitedHTML(response,false,true);
  assert.equal(partial.truncated,true);
  assert.equal(partial.html,'x'.repeat(749999));
  assert.equal(cancelled,true);
  const headers={'Content-Type':'text/html'};
  const exact=await limitedHTML(new Response('x'.repeat(750000),{headers}),false,true);
  assert.equal(exact.truncated,false);
  await assert.rejects(limitedHTML(new Response(bytes,{headers})),/larger/);
  await assert.rejects(limitedHTML(new Response('x'.repeat(200001),{headers:{'Content-Type':'text/xml'}}),true,true),/larger/);
});

test('a partial scan preserves observed contact paths without inferring missing page content or requesting more',async()=>{
  const {fullAudit}=await import('./dist/server/full-audit.mjs'),url=new URL('https://example.org/'),visits=[];
  const run=links=>fullAudit(url,'tool.test',{singlePage:true,publicURL,net:async (target,_dns,_host,_body,opts)=>{
    visits.push(target.href);assert.equal(opts.allowPartial,true);return {url:target,status:200,html:'prefix',truncated:true};
  },parse:async()=>({links,ids:new Set(),top:new Set(),scan:{unlabeled:['email'],vague:[],headings:[]},seo:{
    title:'',description:'',canonical:[],robots:[{name:'robots',content:'noindex'}],viewport:'',lang:''
  }})});
  const report=await run([{href:'/contact',text:'Contact'},{href:'#booking',text:'Book now'}]);
  assert.equal(report.partial,true);
  assert.equal(report.checked,0);
  assert.equal(report.pages[0].state,'Partial HTML');
  assert.equal(report.focus.level,'Partial scan');
  assert.equal(report.priorities.length+report.manual.length,0);
  assert.match(report.note,/Found contact or booking link.*Example paths: \/contact/);
  assert.match(report.note,/No full-page verdict was made/);
  assert.doesNotMatch(report.note,/No page title|not to be indexed|adds the destination/);
  assert.deepEqual(visits,[url.href]);
  const none=await run([]);
  assert.match(none.note,/Other parts of the page may contain one/);
});
