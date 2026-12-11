import {collectScan,collectInquiry,contactLinkEvidence,missingContactDestinationText,contactLabelMismatchText} from './page-evidence.mjs';
import HTML from './html.mjs';
import LIGHTHOUSE from './lighthouse-script.mjs';
import {fullAudit} from './full-audit.mjs';

const MAX_BODY = 750000, MAX_LINKS = 12;
const ACTION = /\/(?:wp-admin|wp-login\.php|wp-json|cart|checkout|my-account|logout|sign-out|unsubscribe|delete|remove)(?:\/|$)/i;
const CONTACT = /\b(contact|consultation|get in touch|talk to us|reach us|request a quote)\b/i;
const SITE_HOST = u => u.hostname.replace(/^www\./, '');
const short = s => s.replace(/\s+/g, ' ').trim().slice(0,160);
const json = (data, status=200) => Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
export const budgetSql = `INSERT INTO audit_budget(slot,day,used,last_ms) VALUES(1,?1,?3,?2)
ON CONFLICT(slot) DO UPDATE SET day=excluded.day,
used=CASE WHEN audit_budget.day=excluded.day THEN audit_budget.used+excluded.used ELSE excluded.used END,
last_ms=excluded.last_ms
WHERE excluded.last_ms-audit_budget.last_ms>=8000 AND (excluded.used=0 OR audit_budget.day<>excluded.day OR audit_budget.used<30)`;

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

export async function limitedHTML(res, xml=false, allowPartial=false) {
  const type=res.headers.get('Content-Type')||'';
  if(!(xml?/^(?:application|text)\/xml(?:\s*;|\s*$)/i.test(type):/^(text\/html|application\/xhtml\+xml)(?:\s*;|\s*$)/i.test(type))) {
    await res.body?.cancel();
    throw Error('The URL did not return an HTML page.');
  }
  const reader=res.body.getReader(), decoder=new TextDecoder();
  let size=0, text='';
  const limit=xml?200000:MAX_BODY;
  try {
    for(;;) {
      const {done,value}=await reader.read();
      if(done) break;
      if(size+value.length>limit){
        if(!xml&&allowPartial){
          text+=decoder.decode(value.subarray(0,limit-size),{stream:true});
          await reader.cancel();
          return {html:text,truncated:true};
        }
        await reader.cancel();throw Error('This page is larger than the checkup can read.');
      }
      size+=value.length;
      text+=decoder.decode(value,{stream:true});
    }
    return {html:text+decoder.decode(),truncated:false};
  } finally { reader.releaseLock(); }
}

async function fetchPage(start, dnsCache, ownHost, body=false, {httpsOnly=false,allowPartial=false}={}) {
  let u=start;
  const scope=SITE_HOST(u), signal=AbortSignal.timeout(7000);
  for(let step=0;step<4;step++){
    if(SITE_HOST(u)!==scope || SITE_HOST(u)===ownHost) throw Error('This redirect leaves the website being checked.');
    try{await resolvePublic(u.hostname,dnsCache,signal);}catch(e){throw Error('DNS: '+e.name+' '+e.message);}
    let res;try{res=await fetch(u,{redirect:'manual',signal,headers:{Accept:'text/html,application/xhtml+xml,*/*;q=0.2','User-Agent':'ClarkOperations-WebsiteCheckup/1.0'}});}catch(e){throw Error('Website fetch: '+e.name+' '+e.message+' '+(e.code||e.cause?.code||''));}
    if(res.headers.get('cf-mitigated')?.trim().toLowerCase()==='challenge'){
      await res.body?.cancel();
      return {status:res.status,url:u,challenge:true};
    }
    if([301,302,303,307,308].includes(res.status)&&res.headers.has('Location')){
      await res.body?.cancel(); u=publicURL(res.headers.get('Location'),u);
      if(httpsOnly&&u.protocol!=='https:')throw Object.assign(Error('HTTPS redirects to HTTP'),{code:'https-downgrade'});
      continue;
    }
    if(body&&res.ok)return {status:res.status,url:u,...await limitedHTML(res,body==='xml',allowPartial),robotsHeader:res.headers.get('X-Robots-Tag')||''};
    await res.body?.cancel();
    return {status:res.status,url:u};
  }
  throw Error('Too many redirects; check the page manually.');
}

export function contactText(html='') {
  // Heuristics on text in the response, not a claim about what a browser renders.
  const text=html
    .replace(/<!--[\s\S]*?-->/g,' ')
    .replace(/<(script|style|template|noscript|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,' ')
    .replace(/<[\/]?(?:p|div|li|td|br|section|footer|header|h[1-6]|address)\b[^>]*>/gi,'\n')
    .replace(/<[a-z/!][^>]*>/gi,'');
  return contactMarkers(text,/\bdata-cfemail\s*=|\/cdn-cgi\/l\/email-protection/i.test(html.replace(/<!--[\s\S]*?-->/g,'')));
}

function contactMarkers(words,protectedEmail){
  const text=words
    .replace(/&#(x[\da-f]+|\d+);/gi,(_,v)=>{
      const point=v[0].toLowerCase()==='x'?parseInt(v.slice(1),16):Number(v);
      return point>=32&&point<=0x10ffff?String.fromCodePoint(point):' ';
    }).replace(/&(commat|period|nbsp|lpar|rpar|hyphen|ndash|ensp|emsp);/gi,(_,v)=>
      ({commat:'@',period:'.',nbsp:' ',lpar:'(',rpar:')',hyphen:'-',ndash:'-',ensp:' ',emsp:' '})[v.toLowerCase()]
    );
  return {
    email:/\b[a-z0-9][a-z0-9.!#$%&'*+/=?^_`{|}~-]*@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\b/i.test(text),
    phone:/(?:^|[^\d])(?:\+?1[ .-]*)?(?:\([2-9]\d{2}\)[ .-]*|[2-9]\d{2}[ .-]+)[2-9]\d{2}[ .-]+\d{4}(?!\d)/m.test(text),
    protectedEmail
  };
}

function hasContactText(markers={}){return !!(markers.email||markers.phone||markers.protectedEmail);}

const contactHiddenTags=new Set(['template','noscript','title','script','style','svg']);
const contactHiddenSelector='template, noscript, head title, script, style, svg, [hidden], [style]';
const isContactHidden=e=>contactHiddenTags.has(e.tagName)||e.hasAttribute('hidden')||
  /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\s*(?:!important\s*)?(?:;|$)/i.test(e.getAttribute('style')||'');

export function collectContactMarkup(rewriter){
  let depth=0,protectedEmail=false;
  const chunks=[];
  const breakText=()=>{if(chunks.length&&chunks.at(-1)!=='\n')chunks.push('\n');};
  rewriter.on(contactHiddenSelector,{element(e){
    if(!isContactHidden(e)||e.canHaveContent===false)return;
    try{e.onEndTag(()=>{depth--;if(!depth)breakText();});depth++;if(depth===1)breakText();}catch{}
  }}).on('p, div, li, td, br, section, footer, header, h1, h2, h3, h4, h5, h6, address',{element(e){
    if(depth||isContactHidden(e))return;
    breakText();
    if(e.canHaveContent!==false)try{e.onEndTag(breakText);}catch{}
  }}).on('[data-cfemail], a[href]',{element(e){
    if(depth||isContactHidden(e))return;
    protectedEmail||=e.hasAttribute('data-cfemail')||(e.getAttribute('href')||'').includes('/cdn-cgi/l/email-protection');
  }}).onDocument({text(t){if(!depth&&t.text)chunks.push(t.text);}});
  return {inactive:e=>depth>0||(e?isContactHidden(e):false),markers:()=>contactMarkers(chunks.join(''),protectedEmail)};
}

// Several selectors can match the same element. In HTMLRewriter runtimes
// that retain only the last end-tag hook, a later collector would replace
// the visibility reset, leaving the rest of the page marked inactive.
// Start a shared queue before the matching selectors run. The first
// registration installs the native callback and preserves its normal errors
// (for example, on void tags); later registrations only append to the queue.
export function multiplexEndTags(native) {
  let pending;
  native.on('*',{element(){pending=[];}});
  const api={
    on(selector,handlers){
      if(!handlers.element){native.on(selector,handlers);return api;}
      native.on(selector,{...handlers,element(element){
        const callbacks=pending;
        const wrapped=new Proxy(element,{get(target,key){
          if(key==='onEndTag')return callback=>{
            if(!callbacks.length)target.onEndTag(tag=>{for(const fn of callbacks)fn(tag);});
            callbacks.push(callback);
          };
          const value=Reflect.get(target,key,target);
          return typeof value==='function'?value.bind(target):value;
        }});
        handlers.element(wrapped);
      }});
      return api;
    },
    onDocument(handlers){native.onDocument(handlers);return api;},
    transform(response){return native.transform(response);}
  };
  return api;
}

export async function parse(html, {extended=false,scan=false}={}) {
  const links=[], top=new Set(), ids=new Set(); let current, baseHref=null;
  const rewriter=multiplexEndTags(new HTMLRewriter());
  const sourceContact=collectContactMarkup(rewriter);
  const nav={element(e){const href=e.getAttribute('href');if(href&&!sourceContact.inactive(e))top.add(href.trim());}};
  rewriter.on('header a',nav).on('nav a',nav).on('a',{
    element(e){
      const href=(e.getAttribute('href')||'').trim();
      if(!href || e.hasAttribute('download')) {current=undefined;return;}
      const link={href,text:e.getAttribute('aria-label')||'',labelText:'',inactive:sourceContact.inactive(e)};
      current=link;links.push(link);e.onEndTag(()=>{if(current===link)current=undefined;});
    },
    text(t){
      if(!current)return;
      if(current.text.length<300)current.text+=t.text.slice(0,300-current.text.length);
      if(!sourceContact.inactive()&&current.labelText.length<300)current.labelText+=t.text.slice(0,300-current.labelText.length);
    }
  })
    .on('[id]',{element(e){ids.add(e.getAttribute('id'));}})
    .on('a[name]',{element(e){ids.add(e.getAttribute('name'));}})
    .on('head base[href]',{element(e){if(baseHref===null)baseHref=e.getAttribute('href');}});
  const inquiry=collectInquiry(rewriter);
  const seo={title:'',description:'',canonical:[],robots:[],viewport:'',viewports:[],lang:'',imagesMissingAlt:0};
  if(extended){
    rewriter.on('html',{element(e){seo.lang=(e.getAttribute('lang')||'').slice(0,50).trim();}})
      .on('head title',{text(t){if(seo.title.length<400)seo.title+=t.text.slice(0,400);}})
      .on('head meta[name]',{element(e){
        const name=(e.getAttribute('name')||'').toLowerCase().trim(),content=(e.getAttribute('content')||'').slice(0,1000);
        if(name==='description'&&!seo.description)seo.description=content;
        if(name==='viewport'&&content.trim()){
          if(!seo.viewport)seo.viewport=content.trim().slice(0,200);
          if(seo.viewports.length<12)seo.viewports.push(content);
        }
        if((name==='robots'||name==='googlebot')&&seo.robots.length<20)seo.robots.push({name,content});
      }})
      .on('head link[rel]',{element(e){
        const href=(e.getAttribute('href')||'').trim().slice(0,1000);
        if(href&&seo.canonical.length<8&&(e.getAttribute('rel')||'').toLowerCase().split(/[\t\n\f\r ]+/).includes('canonical'))seo.canonical.push(href);
      }})
      .on('img:not([alt])',{element(){seo.imagesMissingAlt++;}});
  }
  const scanResult=scan?collectScan(rewriter,html):null;
  await rewriter.transform(new Response(html,{headers:{'Content-Type':'text/html; charset=utf-8'}})).arrayBuffer();
  return {links,top,...inquiry(),ids,baseHref,markers:sourceContact.markers(),...(extended?{seo}:{}),...(scanResult?{scan:scanResult()}:{})};
}

export function chooseNext({primary, contactCheck, profile, broken, unclear, external, direct, landingForm=false}) {
  const result=(kind,action,reason)=>({kind,action,reason});
  if(contactCheck?.state==='Broken') return result('broken-contact',
    'Fix the contact link or point it to a working inquiry page.',
    'The main contact destination returned HTTP '+contactCheck.status+': '+contactCheck.url+'.');
  if(contactCheck?.state==='Needs a manual check') return result('verify-contact',
    'Open the main contact link in a browser before suggesting a fix.',
    contactCheck.challenge?'The checkup received a browser challenge instead of the contact page. No visitor outage was confirmed.':contactCheck.status?'The checkup got HTTP '+contactCheck.status+' at '+contactCheck.url+'; that does not prove visitors are blocked.':'The tool could not confirm that '+contactCheck.url+' loads.');
  if(broken.length) return result('broken-link',
    'Open the flagged page in a browser. If it still fails, replace or remove the link.',
    broken[0].url+' returned HTTP '+broken[0].status+(broken.length>1?' and '+(broken.length-1)+' other sampled link(s) also failed.':'.'));
  if(!primary&&!landingForm&&external) return result('external-contact',
    'Tap the external contact or booking link on a phone and confirm it reaches the right place.',
    'The landing page points visitors off-site for “'+external.label+'”. The destination was not checked.');
  if(!primary&&!landingForm&&direct) return result('surface-direct-contact',
    'Contact details found. Check how easy they are to spot on a phone before suggesting a change.',
    'The page markup contains contact information, even though no dedicated on-site contact link was detected.');
  if(!primary&&!landingForm)return result('missing-contact',
    'Contact info unverified. Open the page on a phone and look for the contact details before suggesting any changes.',
    'The checkup could not verify a contact route from the page HTML. A menu, image, or script may show one in the browser.');
  if(primary&&!primary.top&&!landingForm)return result('buried-contact',
    'Check how easy it is to find the existing contact link on a phone before suggesting a navigation change.',
    'A contact link already exists at '+primary.url+'. The checkup could not verify its placement in the rendered menu.');
  if(profile&&!profile.hasForm&&!profile.direct&&!direct&&!landingForm)return result('contact-page-options',
    'Open the contact page on a phone and make sure there is an obvious way to send an inquiry.',
    'The contact page loads, but the checkup could not verify how to send an inquiry from its HTML. This is not proof that contact options are missing.');
  if(unclear.length)return result('manual-link',
    'Open the unverified link in a browser before suggesting any changes.',
    'The checkup could not confirm '+unclear[0].url+'; it was not counted as broken.');
  return result('no-obvious-fix',
    'No priority fix found in this check. If you reach out, ask how the business handles inquiries rather than pitching a repair.',
    landingForm?'A contact form was detected on the checked page. No form was submitted, and no sampled link returned 404 or 410.':'A contact route was found in the header or navigation, and no sampled link returned 404 or 410.');
}

export async function audit(start, ownHost, net=fetchPage, parser=parse) {
  const cache=new Map(), page=await net(start,cache,ownHost,true);
  if(page.challenge)throw Error('The page responded with a browser challenge. No page or link verdicts were made.');
  if(page.status<200||page.status>=300)throw Error('The page responded with HTTP '+page.status+'. No link verdicts were made.');
  let parsed;try{parsed=await parser(page.html);}catch(e){throw Error('HTML parser: '+e.name+' '+e.message);}
  const {links,top,ids=new Set(),markers={}}=parsed;
  const contacts=new Map(), candidates=new Map();
  const {phone:phones,email:emails,missing,inactive,mismatch}=contactLinkEvidence(links);
  const missingDestination=missingContactDestinationText(missing), labelMismatch=contactLabelMismatchText(mismatch);
  let external=null;
  for(const {href,text,inactive} of links) {
    if(inactive)continue;
    if(/^(?:tel|mailto):/i.test(href))continue;
    const label=short(text), inNav=top.has(href);
    let target, rawURL;try{rawURL=new URL(href,page.url);target=publicURL(href,page.url);}catch{continue;}
    const url=target.href, path=target.pathname;
    if(url===page.url.href&&rawURL.hash){
      let section;try{section=decodeURIComponent(rawURL.hash.slice(1));}catch{continue;}
      if(ids.has(section)&&(CONTACT.test(label)||CONTACT.test(section.replace(/[-_]/g,' ')))){
        const anchor=rawURL.href, old=contacts.get(anchor)||{url:anchor,labels:[],top:false,anchor:true};
        if(label&&!old.labels.includes(label)&&old.labels.length<4)old.labels.push(label);
        old.top||=inNav;contacts.set(anchor,old);
      }
      continue;
    }
    if(SITE_HOST(target)!==SITE_HOST(page.url)){
      if(label&&CONTACT.test(label)&&(!external||(!external.top&&inNav)))external={label,top:inNav};
      continue;
    }
    if(url===page.url.href)continue;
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
  const cs=[...contacts.values()], primary=cs.find(x=>x.top)||cs[0];
  if(primary&&!primary.anchor)candidates.set(primary.url,-1);
  const sample=[...candidates].sort((a,b)=>a[1]-b[1]).slice(0,MAX_LINKS);
  const landingForm=!!parsed.hasForm;
  const landingDirect=phones.size+emails.size>0||hasContactText(markers);
  const checks=[];let profile=primary?.anchor?{hasForm:!!parsed.hasForm,direct:landingDirect}:null;
  for(let i=0;i<sample.length;i+=4){
    checks.push(...await Promise.all(sample.slice(i,i+4).map(async ([url])=>{
      let status=null;
      try{
        const isPrimary=url===primary?.url;
        const pageResult=await net(new URL(url),cache,ownHost,isPrimary);
        status=pageResult.status;
        if(pageResult.challenge)return {url,status,state:'Needs a manual check',challenge:true};
        if(isPrimary&&status>=200&&status<300&&pageResult.html){
          try{
            const data=await parser(pageResult.html);
            const routes=contactLinkEvidence(data.links);
            profile={hasForm:!!data.hasForm,direct:hasContactText(data.markers)||routes.phone.size+routes.email.size>0};
          }catch{}
        }
      }catch{}
      return {url,status,state:status>=200&&status<300?'Reached':[404,410].includes(status)?'Broken':'Needs a manual check'};
    })));
  }
  const broken=checks.filter(x=>x.state==='Broken'), unclear=checks.filter(x=>x.state==='Needs a manual check');
  const recommendation=chooseNext({primary,contactCheck:checks.find(x=>x.url===primary?.url),profile,broken,unclear,external,direct:landingDirect,landingForm});
  const contact=landingForm?'Contact form detected on the checked page; submission and delivery were not tested.':primary?((primary.labels[0]||'Contact link')+' found '+(primary.top?'in header/navigation markup':'elsewhere on the page')+': '+primary.url+'.'):landingDirect?'Contact details found in the page markup; no separate on-site contact link verified.':'Contact route not verified from the page HTML.';
  const note=[
    'Website checkup: '+page.url.href, 'Contact path: '+contact,
    ...(parsed.unverifiedForm&&!landingForm?['A form or embed was detected, but its purpose needs browser review.']:[]),
    ...(missingDestination?['Contact links to review: '+missingDestination]:[]),
    ...(labelMismatch?['Contact link labels to review: '+labelMismatch]:[]),
    ...(inactive?['Phone or email links in hidden markup were not counted as customer routes. A menu or script may reveal them.']:[]),
    'Clickable details on landing page: '+phones.size+' phone link(s), '+emails.size+' email link(s).',
    'Contact details in landing-page text: '+(hasContactText(markers)?'detected or indicated in the markup.':'not verified; the browser may show additional information.'),
    'Links: '+checks.length+' sampled of '+candidates.size+' eligible; '+broken.length+' returned 404/410; '+unclear.length+' need a manual check.',
    ...broken.map(x=>'- HTTP '+x.status+': '+x.url),
    ...unclear.filter(x=>x.challenge).map(x=>'- Browser challenge instead of page content: '+x.url),
    'Next step: '+recommendation.action,
    'Why: '+recommendation.reason
  ].join('\n');
  return {page:page.url.href,contacts:cs,phone_count:phones.size,email_count:emails.size,eligible:candidates.size,checks,recommendation,contactTextDetected:hasContactText(markers),landingForm,unverifiedForm:!!parsed.unverifiedForm,missingDestination,labelMismatch,note};
}

export default { async fetch(request, env) {
  const url=new URL(request.url);
  const identity=request.headers.get('oai-authenticated-user-id');
  const verificationKey=request.headers.get('X-Checkup-Self-Test');
  const verification=!!env.CHECKUP_SELF_TEST_KEY && verificationKey===env.CHECKUP_SELF_TEST_KEY &&
    request.method==='POST' && url.pathname==='/check';
  if(!identity&&!verification) return json({error:'Sign in to ChatGPT to use this private checkup.'},401);
  if(request.method==='GET'&&url.pathname==='/lighthouse.mjs')return new Response(LIGHTHOUSE,{headers:{'Content-Type':'text/javascript; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
  if(request.method==='GET'&&url.pathname==='/')return new Response(HTML,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src data:; connect-src 'self'; base-uri 'none'; form-action 'self'"}});
  if(request.method!=='POST'||url.pathname!=='/check')return json({error:'Not found.'},404);
  if(request.headers.get('Origin')!==url.origin || !request.headers.get('Content-Type')?.toLowerCase().startsWith('application/json'))return json({error:'Start the check from the signed-in tool page.'},403);
  let start,mode;
  try{
    const reader=request.body.getReader(), decoder=new TextDecoder();let size=0, raw='';
    for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>4096){await reader.cancel();throw Error();}raw+=decoder.decode(value,{stream:true});}
    const data=JSON.parse(raw+decoder.decode());start=publicURL(data.url); mode=data.mode;
    if(mode!=null && mode!=='quick' && mode!=='full' && mode!=='scan')throw Error();
    if(verification && start.href!=='https://clarkoperations.com/')throw Error();
    if(SITE_HOST(start)===SITE_HOST(url))throw Error();
  }catch{return json({error:'Enter a public website URL without credentials, special ports, or query parameters.'},400);}
  const now=Date.now();
  try{
    const taken=await env.LIMITS.prepare(budgetSql).bind(Math.floor(now/86400000),now,mode==='scan'?0:1).run();
    if(taken.meta.changes!==1)return json({error:mode==='scan'?'Wait eight seconds between checks, then try again. Page Scan does not use the daily link-check and audit allowance.':'Link-check or audit limit reached. Wait eight seconds between runs. If the daily cap of 30 is reached, select Page Scan or try after midnight UTC.'},429);
  }catch{return json({error:'The checkup is temporarily unavailable. Please try again later.'},503);}
  try{return json((mode==='full'||mode==='scan')?await fullAudit(start,SITE_HOST(url),{net:fetchPage,parse,publicURL,singlePage:mode==='scan'}):await audit(start,SITE_HOST(url)));}
  catch(e){const message=String(e.message||'');if(verification)return json({error:'Verification request failed.',detail:message.slice(0,250)},422);return json({error:/^(Only public|The page responded|The website address|This redirect|The URL did not|This page is larger|Too many redirects|Use a public)/.test(message)?message:'The website could not be reached. Try opening it in your browser first.'},422);}
} };
