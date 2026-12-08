import HTML from './html.mjs';

const MAX_BODY = 750000, MAX_LINKS = 12;
const ACTION = /\/(?:wp-admin|wp-login\.php|wp-json|cart|checkout|my-account|logout|sign-out|unsubscribe|delete|remove)(?:\/|$)/i;
const CONTACT = /\b(contact|consultation|get in touch|talk to us|reach us|request a quote)\b/i;
const SITE_HOST = u => u.hostname.replace(/^www\./, '');
const short = s => s.replace(/\s+/g, ' ').trim().slice(0,160);
const json = (data, status=200) => Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const budgetSql = `INSERT INTO audit_budget(slot,day,used,last_ms) VALUES(1,?1,1,?2)
ON CONFLICT(slot) DO UPDATE SET day=excluded.day,
used=CASE WHEN audit_budget.day=excluded.day THEN audit_budget.used+1 ELSE 1 END,
last_ms=excluded.last_ms
WHERE excluded.last_ms-audit_budget.last_ms>=8000 AND (audit_budget.day<>excluded.day OR audit_budget.used<30)`;

export function publicURL(input, base) {
  if (typeof input!=='string' || !input.trim() || input.length>2048 || /[\\\x00-\x1f\x7f]/.test(input)) throw Error('Enter a public website URL.');
  let u;
  try {
    const raw=input.trim();
    u=base?new URL(raw,base):new URL(!/^[a-z][a-z\d+.-]*:\/\//i.test(raw)?'https://'+raw:raw);
    const labels=u.hostname.replace(/\.$/,'').split('.');
    const tld=labels.at(-1);
    if(!['https:','http:'].includes(u.protocol) || u.username || u.password || u.port || u.search ||
        labels.length<2 || !/^[a-z]/.test(tld) ||
        /^(local|localhost|internal|home|lan|test|example|invalid|onion|arpa)$/.test(tld) ||
        !labels.every(x=>/^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/.test(x)) ||
        ACTION.test(decodeURIComponent(u.pathname))) throw Error();
    u.hostname=labels.join('.');
    u.hash='';
  } catch { throw Error('Use a public HTTP(S) page URL without credentials, special ports, or query parameters.'); }
  return u;
}

export function publicIP(ip) {
  if (/^\d+\.\d+\.\d+\.\d+$/.test(ip)) {
    const [a,b,c,d]=ip.split('.').map(Number);
    return [a,b,c,d].every(x=>x>=0&&x<=255) && a>0 && a<224 &&
      ![10,127].includes(a) && !(a===100&&b>=64&&b<=127) &&
      !(a===169&&b===254) && !(a===172&&b>=16&&b<=31) &&
      !(a===192&&(b===0||b===168||(b===88&&c===99))) &&
      !(a===198&&(b===18||b===19||(b===51&&c===100))) &&
      !(a===203&&b===0&&c===113);
  }
  // Accept only globally routable IPv6 space, further excluding special-use subnets.
  if (!/^[23][0-9a-f]{3}:[0-9a-f:]+$/i.test(ip) || ip.includes('.')) return false;
  const [a,b='0']=ip.toLowerCase().split(':');
  const bv=parseInt(b||'0',16);
  return a!=='2002' && a!=='3fff' && !(a==='2001'&&(bv<512||bv===0xdb8));
}

async function resolvePublic(host, dnsCache, signal) {
  if(!dnsCache.has(host)) dnsCache.set(host, (async()=>{
    const records = await Promise.all(['A','AAAA'].map(async(type)=>{
      const url=new URL('https://cloudflare-dns.com/dns-query');
      url.searchParams.set('name',host); url.searchParams.set('type',type);
      const res=await fetch(url,{redirect:'manual',headers:{Accept:'application/dns-json'},signal});
      if(!res.ok) throw Error('The website address could not be verified.');
      const doc=await res.json();
      if(doc.Status!==0) throw Error('The website address could not be verified.');
      return (doc.Answer||[]).filter(r=>r.type===1||r.type===28).map(r=>r.data);
    }));
    if(!records.flat().length||!records.flat().every(publicIP)) throw Error('Only public website addresses are allowed.');
  })());
  return dnsCache.get(host);
}

async function limitedHTML(res) {
  if(!/^(text\/html|application\/xhtml\+xml)(?:\s*;|\s*$)/i.test(res.headers.get('Content-Type')||'')) {
    await res.body?.cancel();
    throw Error('The URL did not return an HTML page.');
  }
  const reader=res.body.getReader(), decoder=new TextDecoder();
  let size=0, text='';
  try {
    for(;;) {
      const {done,value}=await reader.read();
      if(done) break;
      size+=value.length;
      if(size>MAX_BODY){await reader.cancel();throw Error('This page is larger than the checkup can read.');}
      text+=decoder.decode(value,{stream:true});
    }
    return text+decoder.decode();
  } finally { reader.releaseLock(); }
}

async function fetchPage(start, dnsCache, ownHost, body=false) {
  let u=start;
  const scope=SITE_HOST(u), signal=AbortSignal.timeout(7000);
  for(let step=0;step<4;step++){
    if(SITE_HOST(u)!==scope || SITE_HOST(u)===ownHost) throw Error('This redirect leaves the website being checked.');
    try{await resolvePublic(u.hostname,dnsCache,signal);}catch(e){throw Error('DNS: '+e.name+' '+e.message);}
    let res;try{res=await fetch(u,{redirect:'manual',signal,headers:{Accept:'text/html,application/xhtml+xml,*/*;q=0.2','User-Agent':'ClarkOperations-WebsiteCheckup/1.0'}});}catch(e){throw Error('Website fetch: '+e.name+' '+e.message);}
    if([301,302,303,307,308].includes(res.status)&&res.headers.has('Location')){
      await res.body?.cancel(); u=publicURL(res.headers.get('Location'),u); continue;
    }
    if(body&&res.ok)return {status:res.status,url:u,html:await limitedHTML(res)};
    await res.body?.cancel();
    return {status:res.status,url:u};
  }
  throw Error('Too many redirects; check the page manually.');
}

async function parse(html) {
  const links=[], top=new Set(); let current;
  const nav={element(e){const href=e.getAttribute('href');if(href)top.add(href.trim());}};
  const rewriter=new HTMLRewriter().on('header a',nav).on('nav a',nav).on('a',{
    element(e){
      const href=(e.getAttribute('href')||'').trim();
      if(!href || e.hasAttribute('download')) {current=undefined;return;}
      const link={href,text:e.getAttribute('aria-label')||''};
      current=link;links.push(link);e.onEndTag(()=>{if(current===link)current=undefined;});
    },
    text(t){if(current&&current.text.length<300)current.text+=t.text;}
  });
  await rewriter.transform(new Response(html,{headers:{'Content-Type':'text/html; charset=utf-8'}})).arrayBuffer();
  return {links,top};
}

export async function audit(start, ownHost, net=fetchPage, parser=parse) {
  const cache=new Map(), page=await net(start,cache,ownHost,true);
  if(page.status<200||page.status>=300)throw Error('The page responded with HTTP '+page.status+'. No link verdicts were made.');
  let parsed;try{parsed=await parser(page.html);}catch(e){throw Error('HTML parser: '+e.name+' '+e.message);}
  const {links,top}=parsed;
  const contacts=new Map(), phones=new Set(), emails=new Set(), candidates=new Map();
  for(const {href,text} of links) {
    if(/^tel:.+/i.test(href)){phones.add(href);continue;}
    if(/^mailto:.+/i.test(href)){emails.add(href.split('?')[0]);continue;}
    if(href.startsWith('#'))continue;
    let target;try{target=publicURL(href,page.url);}catch{continue;}
    const url=target.href;
    if(SITE_HOST(target)!==SITE_HOST(page.url)||url===page.url.href)continue;
    const label=short(text), inNav=top.has(href), path=target.pathname;
    const isContact=CONTACT.test(label)||/\/contact(?:[-/]|$)/i.test(path);
    if(isContact){
      const old=contacts.get(url)||{url,labels:[],top:false};
      if(label&&!old.labels.includes(label)&&old.labels.length<4)old.labels.push(label);
      old.top||=inNav;contacts.set(url,old);
    }
    if(!/\.(pdf|jpe?g|png|gif|svg|zip|mp4|webp|docx?)$/i.test(path)){
      candidates.set(url,Math.min(candidates.get(url)??3,isContact?0:inNav?1:2));
    }
  }
  const sample=[...candidates].sort((a,b)=>a[1]-b[1]).slice(0,MAX_LINKS);
  const checks=[];
  for(let i=0;i<sample.length;i+=4){
    checks.push(...await Promise.all(sample.slice(i,i+4).map(async ([url])=>{
      let status=null;try{status=(await net(new URL(url),cache,ownHost)).status;}catch{}
      return {url,status,state:status>=200&&status<300?'Reached':[404,410].includes(status)?'Broken':'Needs a manual check'};
    })));
  }
  const broken=checks.filter(x=>x.state==='Broken'), unclear=checks.filter(x=>x.state==='Needs a manual check');
  const cs=[...contacts.values()], primary=cs.find(x=>x.top)||cs[0];
  const contact=primary?((primary.labels[0]||'Contact link')+' found '+(primary.top?'in header/navigation markup':'elsewhere on the page')+': '+primary.url+'.'):'No on-site contact or consultation link detected in the page HTML.';
  const note=[
    'Website checkup: '+page.url.href, 'Contact path: '+contact,
    'Clickable contact details: '+phones.size+' phone link(s), '+emails.size+' email link(s).',
    'Links: '+checks.length+' sampled of '+candidates.size+' eligible; '+broken.length+' returned 404/410; '+unclear.length+' need a manual check.',
    ...broken.map(x=>'- HTTP '+x.status+': '+x.url),
    'Next step: '+(broken.length?'Confirm the broken link in a browser before mentioning it.':'Check the contact path on a phone and confirm the form is usable without submitting it.')
  ].join('\n');
  return {page:page.url.href,contacts:cs,phone_count:phones.size,email_count:emails.size,eligible:candidates.size,checks,note};
}

export default { async fetch(request, env) {
  const url=new URL(request.url);
  const identity=request.headers.get('oai-authenticated-user-id');
  const verificationKey=request.headers.get('X-Checkup-Self-Test');
  const verification=!!env.CHECKUP_SELF_TEST_KEY && verificationKey===env.CHECKUP_SELF_TEST_KEY &&
    request.method==='POST' && url.pathname==='/check';
  if(!identity&&!verification) return json({error:'Sign in to ChatGPT to use this private checkup.'},401);
  if(request.method==='GET'&&url.pathname==='/')return new Response(HTML,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'self'"}});
  if(request.method!=='POST'||url.pathname!=='/check')return json({error:'Not found.'},404);
  if(request.headers.get('Origin')!==url.origin || !request.headers.get('Content-Type')?.toLowerCase().startsWith('application/json'))return json({error:'Start the check from the signed-in tool page.'},403);
  let start;
  try{
    const reader=request.body.getReader(), decoder=new TextDecoder();let size=0, raw='';
    for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>4096){await reader.cancel();throw Error();}raw+=decoder.decode(value,{stream:true});}
    const data=JSON.parse(raw+decoder.decode());start=publicURL(data.url);
    if(verification && start.href!=='https://clarkoperations.com/')throw Error();
    if(SITE_HOST(start)===SITE_HOST(url))throw Error();
  }catch{return json({error:'Enter a public website URL without credentials, special ports, or query parameters.'},400);}
  const now=Date.now();
  try{
    const taken=await env.LIMITS.prepare(budgetSql).bind(Math.floor(now/86400000),now).run();
    if(taken.meta.changes!==1)return json({error:'Check limit reached. Wait eight seconds between checks. The daily limit is 30 and resets at midnight UTC.'},429);
  }catch{return json({error:'The checkup is temporarily unavailable. Please try again later.'},503);}
  try{return json(await audit(start,SITE_HOST(url)));}
  catch(e){const message=String(e.message||'');if(verification)return json({error:'Verification request failed.',detail:message.slice(0,250)},422);return json({error:/^(Only public|The page responded|The website address|This redirect|The URL did not|This page is larger|Too many redirects|Use a public)/.test(message)?message:'The website could not be reached. Try opening it in your browser first.'},422);}
} };
