import {pageEvidence,scanEvidence,contactLinkEvidence,missingContactDestinationText,isInquiryLink,contactLabelMismatchText} from './page-evidence.mjs';
const MAX_PAGES = 10;
const CONCURRENCY = 3;
const IMPORTANT = /\b(contact|consultation|quote|booking|book|appointments?|services?|shop|products?|about)\b/i;
const isAsset = /\.(?:avif|css|csv|docx?|gif|ico|jpe?g|js|json|mp[34]|mjs|pdf|png|svg|webp|woff2?|xlsx?|xml|zip)$/i;
const siteKey = u => u.hostname.replace(/^www\./,'');
const tlsMismatch = /(?:ERR_TLS_CERT_ALTNAME_INVALID|ERR_CERT_COMMON_NAME_INVALID|certificate(?:'s)? (?:name|hostname).*mismatch|hostname.*does not match.*certificate)/i;
const tlsCertificate = /(?:CERT_HAS_EXPIRED|ERR_CERT_DATE_INVALID|UNABLE_TO_VERIFY_LEAF_SIGNATURE|CERTIFICATE_VERIFY_FAILED|ERR_CERT_AUTHORITY_INVALID|certificate (?:has expired|is not trusted|verify failed)|self[- ]signed certificate)/i;

export function auditFailure(error) {
  const msg=String(error?.message||'');
  if (error?.code==='https-downgrade') return {state:'verified',title:'HTTPS redirects to HTTP',evidence:'The HTTPS endpoint returned a redirect to an unencrypted HTTP address; the checker did not follow it.',focus:{action:'Check the site’s redirect rules and keep the destination on HTTPS.'}};
  if (tlsMismatch.test(msg)) return {state:'verified',title:'Certificate does not match the hostname',evidence:'The HTTPS connection reported a certificate hostname mismatch.',focus:{action:'Check that the certificate is issued for the exact hostname in the report.'}};
  if (tlsCertificate.test(msg)) return {state:'verified',title:'HTTPS certificate was rejected',evidence:'The HTTPS connection reported an invalid or untrusted certificate.',focus:{action:'Ask the host to check the certificate and its chain for the affected hostname.'}};
  if (/^(DNS:|Only public)/i.test(msg)) return {state:'manual',title:'Public DNS could not be verified',evidence:'The checker could not confirm a public DNS address for this hostname.'};
  if (/too many redirects/i.test(msg)) return {state:'manual',title:'Redirect chain exceeded the check limit',evidence:'The checker stopped after reaching its redirect limit. Open the address in a browser to confirm where it lands.'};
  if (/redirect|special ports|credentials/i.test(msg)) return {state:'manual',title:'Redirect not followed',evidence:'The checker stopped at a redirect outside its supported URL or same-site scope.'};
  if (/larger than/i.test(msg)) return {state:'manual',title:'Page exceeded the reading limit',evidence:'Full page HTML was not read. Try Page Scan for evidence from the beginning of the page without a daily check.'};
  if (/HTML page/i.test(msg)) return {state:'manual',title:'Page response was not HTML',evidence:'The response was not an HTML page. Open the address directly before recommending changes.'};
  return {state:'manual',title:'Could not verify the connection',evidence:'The checker could not complete the HTTPS request. This does not establish an SSL problem or visitor outage.'};
}

function httpFinding(status) {
  if(status===526) return {state:'verified',title:'Server reports an invalid SSL certificate',evidence:'The HTTPS request returned HTTP 526. The server or proxy reports a certificate validation failure; the exact certificate problem was not verified.',focus:{action:'Ask the host to verify the origin certificate and chain before changing HTTPS settings.'}};
  if(status===525) return {state:'verified',title:'Server reports an SSL handshake failure',evidence:'The HTTPS request returned HTTP 525. The server or proxy reports that its upstream TLS handshake failed.',focus:{action:'Ask the host to check HTTPS between the proxy and origin.'}};
  if(status===404||status===410) return {state:'verified',title:'Page not found',evidence:'The sampled URL returned HTTP '+status+'.',focus:{action:'Confirm the address, then restore the page or update any links that point to it.'}};
  if(status>=500) return {state:'manual',title:'Server error needs a recheck',evidence:'The checker received HTTP '+status+'. A single response does not establish an ongoing outage.'};
  return {state:'manual',title:'Page could not be verified',evidence:'The checker received HTTP '+status+'. The content was not evaluated.'};
}

const xmlDecode=s=>s.replace(/&(amp|lt|gt|quot|apos);/g,(_,k)=>({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"}[k]));
export function sitemapPages(xml) {
  if(!/<urlset\b/i.test(xml)||/<sitemapindex\b|<!DOCTYPE/i.test(xml))return [];
  return [...xml.matchAll(/<url(?:\s[^>]*)?>\s*<loc(?:\s[^>]*)?>\s*([^<]+?)\s*<\/loc\s*>/gi)].slice(0,100).map(m=>xmlDecode(m[1]).trim());
}

function sitemapIndex(xml) {
  if(!/<sitemapindex\b/i.test(xml)||/<!DOCTYPE/i.test(xml))return [];
  return [...xml.matchAll(/<sitemap(?:\s[^>]*)?>\s*<loc(?:\s[^>]*)?>\s*([^<]+?)\s*<\/loc\s*>/gi)].slice(0,25).map(m=>xmlDecode(m[1]).trim());
}

export function selectScanFocus(checked,verified,manual){
  if(!checked){
    const evidence=verified[0]||manual[0];
    return evidence?{level:evidence.state==='verified'?'Response observed':'Could not verify',action:'Open this page directly before recommending changes.',evidence:evidence.evidence,title:evidence.title}
      :{level:'Could not verify',action:'No page-content recommendation yet.',evidence:'The checker could not read the page HTML.'};
  }
  const ranked=[...verified,...manual].filter(x=>x.focus).sort((a,b)=>a.focus.rank-b.focus.rank);
  const lead=ranked[0];
  return lead?{level:lead.state==='verified'?'Found in the page source':'Verify in a browser',action:lead.focus.action,evidence:lead.evidence,title:lead.title}
    :{level:'No clear priority',action:'No priority issue found in this page’s HTML.',evidence:'Review the other findings if they apply. This scan did not test the rendered layout or form delivery.'};
}

export function selectAuditFocus(checked,verified,manual){
  const lead=verified.find(f=>f.focus?.action)||
    [...manual].filter(f=>f.focus?.action).sort((a,b)=>a.priority-b.priority)[0]||
    (!checked?(verified[0]||manual[0]):null);
  if(!lead)return null; // A clean or inconclusive sample does not need an invented fix.
  return {
    title:lead.title,
    level:lead.state==='verified'?'Evidence found':'Verify first',
    action:lead.focus?.action||'Open the reported address directly to see what a visitor gets.',
    evidence:lead.evidence,
    url:lead.url,
    affectedCount:lead.affectedPages?.length??1
  };
}

function summarizeContact(samples){
  if(!samples.size)return '';
  const counts={};
  for(const signals of samples.values())for(const kind of signals){
    if(kind==='unverified'&&signals.has('form'))continue;
    if(kind==='text'&&(signals.has('phone')||signals.has('email')))continue;
    counts[kind]=(counts[kind]||0)+1;
  }
  const parts=[
    ['form','inquiry forms'],['phone','clickable phone links'],['email','clickable email links'],
    ['text','phone or email details in text without a detected phone or email link'],
    ['unverified','forms or embeds of unclear purpose']
  ].flatMap(([kind,label])=>counts[kind]?[label+' on '+counts[kind]+' '+(counts[kind]===1?'page':'pages')]:[]);
  return (parts.length?'Found in sampled HTML: '+parts.join('; ')+'.':'No inquiry form, phone link, email link, or contact details were detected in the sampled HTML. Other pages or scripts may provide them.')+
    ' No calls, emails, or form submissions were tested.';
}

export async function fullAudit(start,ownHost,{net,parse,publicURL,singlePage=false}) {
  const scope=siteKey(start),dns=new Map(),queue=new Map(),attempted=new Set(),landed=new Set(),pages=[],verified=[],manual=[];
  const opts={httpsOnly:true,...(singlePage?{allowPartial:true}:{})}, pageFindingGroups=new Map(), searchSamples=[], inquiryOrigins=new Map(), linkOrigins=new Map(), sitemapOrigins=new Map(), contactSamples=new Map();
  const entered=start.href, homepage=new URL('/',start);
  function add(raw,base,source,label='',weight=4,sourceMarkup=null,fromSitemap=false){
    let url;try{url=publicURL(raw,base);}catch{return;}
    if(siteKey(url)!==scope||siteKey(url)===ownHost||url.protocol!=='https:'||isAsset.test(url.pathname))return;
    if(fromSitemap)sitemapOrigins.set(url.href,source);
    if(!singlePage&&sourceMarkup&&source!==url.href){
      // Do not attribute a link if a declared base gives it another
      // destination. Attribution alone never changes what gets sampled.
      let declared=url;
      if(sourceMarkup.baseHref)try{declared=publicURL(raw,new URL(sourceMarkup.baseHref,base));}catch{declared=null;}
      if(declared?.href===url.href){
        const displayLabel=label.replace(/\s+/g,' ').trim().slice(0,80);
        const tables=isInquiryLink(label,url.pathname)?[linkOrigins,inquiryOrigins]:[linkOrigins];
        for(const table of tables){
          const origins=table.get(url.href)||new Map();
          if(!origins.get(source))origins.set(source,displayLabel);
          table.set(url.href,origins);
        }
      }
    }
    if(attempted.has(url.href)||landed.has(url.href))return;
    const priority=IMPORTANT.test(label+' '+url.pathname.replace(/[-_/]/g,' '))?Math.min(2,weight):weight;
    const old=queue.get(url.href);
    if(!old||old.priority>priority)queue.set(url.href,{url,priority,source});
  }
  function finding(out,url,from,priority,{groupPageEvidence=false,affectedPages}={}){
    const store=out.state==='verified'?verified:manual;
    const item={...out,url,from,priority,...(affectedPages?{affectedPages}:{})};
    if(groupPageEvidence&&!singlePage){
      const key=JSON.stringify([out.state,out.title,out.evidence]);
      const group=pageFindingGroups.get(key);
      if(group){
        const urls=group.affectedPages||[group.url];
        if(!urls.includes(url))group.affectedPages=[...urls,url];
        group.priority=Math.min(group.priority,priority);
        return;
      }
      pageFindingGroups.set(key,item);
    }
    store.push(item);
  }
  async function check(item) {
    const u=item.url;
    try {
      const r=await net(u,dns,ownHost,true,opts), end=r.url.href;
      if(r.challenge)return {item,url:u.href,end,status:r.status,challenge:true,error:{state:'manual',title:'Browser challenge prevented checking the page',
        evidence:'The site returned a browser challenge instead of the page. The checker stopped there; this does not establish an outage or missing page content.'}};
      if(r.status<200||r.status>=300)return {item,url:u.href,end,status:r.status,error:httpFinding(r.status)};
      let parsed;try{parsed=await parse(r.html,singlePage?{extended:true,scan:true}:{extended:true});}catch{return {item,url:u.href,end,status:r.status,error:{state:'manual',title:'Page markup could not be checked',evidence:'HTTPS returned a page, but the checker could not inspect its HTML.'}};}
      return {item,url:u.href,end,status:r.status,parsed,truncated:r.truncated===true,robotsHeader:r.robotsHeader};
    } catch(e){return {item,url:u.href,end:null,status:null,error:auditFailure(e)};}
  }
  async function crawlBatch(batch) {
    batch.forEach(x=>{attempted.add(x.url.href);queue.delete(x.url.href);});
    for(const r of await Promise.all(batch.map(check))){
      if(r.end)landed.add(r.end);
      if(r.error)finding(r.error,r.url,r.item.source,r.item.priority);
      const signals=r.parsed?pageEvidence(r.parsed,r.end,r.robotsHeader):null;
      if(!singlePage&&r.end)searchSamples.push({url:r.end,status:r.status,challenge:r.challenge,signals,priority:r.item.priority});
      if(signals&&!r.truncated)for(const f of signals.findings)finding(f,r.end,r.item.source,12+r.item.priority,{groupPageEvidence:true});
      const scan=singlePage&&r.parsed?scanEvidence(r.parsed,r.end,signals.title,{partial:r.truncated}):null;
      if(scan)for(const f of scan.findings){
        const {rank,...result}=f;
        finding(result,r.end,r.item.source,rank);
      }
      const direct=r.parsed?contactLinkEvidence(r.parsed.links):null;
      const missingDestination=direct?missingContactDestinationText(direct.missing):'';
      if(!singlePage&&direct){
        const observed=contactSamples.get(r.end)||new Set();
        if(r.parsed.hasForm)observed.add('form');
        else if(r.parsed.unverifiedForm)observed.add('unverified');
        if(direct.phone.size)observed.add('phone');
        if(direct.email.size)observed.add('email');
        if(!direct.phone.size&&!direct.email.size&&(r.parsed.markers?.phone||r.parsed.markers?.email||r.parsed.markers?.protectedEmail))observed.add('text');
        contactSamples.set(r.end,observed);
        if(missingDestination){
          const alternative=r.parsed.hasForm||direct.phone.size||direct.email.size;
          finding({state:'manual',kind:'missing-contact-destination',title:'A phone or email link has no destination in the HTML',
            evidence:missingDestination,focus:{action:'Check the flagged phone or email link before relying on it as a contact path.'}},
            r.end,r.item.source,(alternative?15:6)+r.item.priority,{groupPageEvidence:true});
        }
        const mismatch=contactLabelMismatchText(direct.mismatch);
        if(mismatch)finding({state:'manual',kind:'contact-label-mismatch',focus:{action:'Confirm the correct phone number or email address before changing the link.'},title:'Contact link text differs from the destination',evidence:mismatch},r.end,r.item.source,9+r.item.priority,{groupPageEvidence:true});
      }
      pages.push({url:r.url,final:r.end,status:r.status,state:r.error?r.challenge?'Browser challenge':r.error.state==='verified'?'Issue found':'Not verified':r.truncated?'Partial HTML':'HTML checked',via:r.item.source,
        observations:scan?.observations,contactForm:r.parsed?.hasForm===true,unverifiedForm:r.parsed?.unverifiedForm===true,missingDestination,contactDetails:!!(r.parsed?.markers?.phone||r.parsed?.markers?.email||r.parsed?.markers?.protectedEmail||direct?.phone.size||direct?.email.size),title:signals?.title||'',viewport:signals?.viewport||null,canonical:signals?.canonical||[]});
      if(!r.parsed)continue;
      for(const l of r.parsed.links.slice(0,300)){
        if(l.inactive||l.href.startsWith('#'))continue;
        add(l.href,r.end,r.end,l.text,r.parsed.top.has(l.href)?3:6,r.parsed);
      }
    }
  }
  const https=new URL(entered);https.protocol='https:';
  const homeHttps=new URL(homepage);homeHttps.protocol='https:';
  await crawlBatch([{url:https,priority:0,source:null}]);
  if(!singlePage&&homeHttps.href!==https.href&&!landed.has(homeHttps.href))await crawlBatch([{url:homeHttps,priority:1,source:null}]);
  let sitemap='Not read';
  if(!singlePage&&pages.some(p=>p.state==='HTML checked')){
    const canonical=pages.find(p=>p.state==='HTML checked').final;
    const siteMapURL=new URL('/sitemap.xml',canonical);
    try{
      const res=await net(siteMapURL,dns,ownHost,'xml',opts);
      if(res.challenge)sitemap='Not read: the site returned a browser challenge';
      else if(res.status>=200&&res.status<300){
        let paths=sitemapPages(res.html), source=res.url.href, challengedChild=false;
        if(!paths.length){
          const children=sitemapIndex(res.html).flatMap(raw=>{
            try{
              const u=publicURL(raw,res.url);
              return siteKey(u)===scope&&u.protocol==='https:'&&/\.xml$/i.test(u.pathname)&&u.href!==res.url.href?[u]:[];
            }catch{return [];}
          }).sort((a,b)=>Number(/page/i.test(b.pathname))-Number(/page/i.test(a.pathname)));
          if(children.length){
            const child=await net(children[0],dns,ownHost,'xml',opts);
            if(child.challenge)challengedChild=true;
            else if(child.status>=200&&child.status<300){paths=sitemapPages(child.html);source=child.url.href;}
          }
        }
        sitemap=challengedChild?'Not read: the site returned a browser challenge':paths.length?'Used URLs from '+new URL(source).pathname:'No supported URL list in sitemap.xml';
        for(const raw of paths)add(raw,source,source,'',5,null,true);
      }else sitemap='No sitemap URL list read (HTTP '+res.status+')';
    }catch{sitemap='No sitemap URL list read';}
    while(attempted.size<MAX_PAGES&&queue.size){
      const batch=[...queue.values()].sort((a,b)=>a.priority-b.priority).slice(0,Math.min(CONCURRENCY,MAX_PAGES-attempted.size));
      await crawlBatch(batch);
      for(const u of landed)queue.delete(u);
    }
  }
  // Compare exact final response URLs already observed. Canonical tags never
  // add to the crawl queue, and an unsampled or blocked target gets no verdict.
  if(!singlePage){
    const observed=new Map();
    for(const p of searchSamples){
      const rows=observed.get(p.url)||[];
      rows.push(p);
      observed.set(p.url,rows);
    }
    for(const p of searchSamples){
      if(!p.signals||p.signals.noindex||p.signals.canonical.length!==1)continue;
      const [destination]=p.signals.canonical;
      if(destination===p.url)continue;
      const sampled=observed.get(destination);
      if(!sampled)continue;
      const missing=sampled.every(x=>!x.challenge&&(x.status===404||x.status===410));
      const noindex=sampled.every(x=>x.signals?.noindex===true);
      if(!missing&&!noindex)continue;
      const result=missing
        ?'returned '+[...new Set(sampled.map(x=>'HTTP '+x.status))].join(' and ')
        :'explicitly asks not to be indexed';
      finding({state:'verified',title:missing?'Preferred search URL was not found':'Preferred search URL asks not to be indexed',
        focus:{action:'Confirm which page should appear in search, then update the preferred URL if needed.'},
        evidence:'The page declares '+destination+' as its preferred URL, but that address '+result+' in this audit. Confirm the intended page before changing the canonical tag.'},
        p.url,null,8+p.priority,{groupPageEvidence:true});
    }
  }
  if(!singlePage){
    const titleGroups=new Map();
    for(const p of searchSamples){
      const info=p.signals;
      if(p.status!==200||p.challenge||!info?.titleKey||info.noindex||info.canonical.length>1)continue;
      const page=new URL(p.url);
      // Query, fragment, and trailing-slash variants are not distinct pages
      // for this check. An alternate canonical is a reason to hold the verdict.
      const identity=u=>u.origin+u.pathname.replace(/\/+$/,'');
      const key=identity(page);
      if(page.search||info.canonical.some(u=>identity(new URL(u))!==key||new URL(u).search))continue;
      const group=titleGroups.get(info.titleKey)||{label:info.title,pages:new Map()};
      if(!group.pages.has(key))group.pages.set(key,p.url);
      titleGroups.set(info.titleKey,group);
    }
    for(const {label,pages:matches} of titleGroups.values())if(matches.size>1){
      const urls=[...matches.values()];
      finding({state:'manual',kind:'shared-page-title',title:'Distinct sampled pages share a title',
        evidence:'Found “'+label+'” in the HTML title of '+urls.length+' sampled pages. If they serve different purposes, give each a title that describes its own content. This does not show what search engines display.',
        focus:{action:'Check the listed pages and give each a descriptive title if they serve different purposes.'}},
        urls[0],null,22,{affectedPages:urls});
    }
  }
  if(!singlePage)for(const page of pages){
    const origins=inquiryOrigins.get(page.url);
    if(page.state!=='HTML checked'||!page.final||!origins?.size)continue;
    const start=new URL(page.url), end=new URL(page.final);
    if(start.pathname==='/'||end.pathname!=='/'||siteKey(start)!==siteKey(end))continue;
    const [origin,label]=origins.entries().next().value;
    const details=(label?'The link “'+label+'”':'The link')+' on '+origin+' landed on '+end.href+' rather than the linked address.';
    const landing=page.contactForm?' An inquiry form was detected on the homepage; the redirect may be intentional.':' Check whether the homepage gives visitors the contact or booking option the link promises.';
    finding({state:'manual',kind:'inquiry-home-redirect',title:'Contact or booking link redirects to the homepage',
      evidence:details+landing,
      ...(!page.contactForm?{focus:{action:'Follow the flagged link and confirm it takes customers to the promised contact or booking option.'}}:{})},
      page.url,origin,page.contactForm?24:7);
  }
  if(!singlePage)for(const f of verified){
    if(f.title!=='Page not found')continue;
    const inquiries=inquiryOrigins.get(f.url), links=linkOrigins.get(f.url), sitemapSource=sitemapOrigins.get(f.url);
    const origins=inquiries?.size?inquiries:links;
    if(origins?.size){
      const examples=[...origins].slice(0,3).map(([url,label])=>(label?'“'+label+'” on ':'')+url);
      f.evidence+=' Found in the checked HTML on '+origins.size+' sampled '+(origins.size===1?'page':'pages')+': '+examples.join('; ')+(origins.size>examples.length?'; plus '+(origins.size-examples.length)+' more':'')+'.';
      f.from=null; // The evidence already lists the link sources.
      if(inquiries?.size){
        f.title='Contact or booking link leads to a missing page';
        f.priority=Math.min(f.priority,1);
        f.focus={action:'Update the contact or booking link to a working destination, or restore the missing page.'};
      }else{
        f.priority=Math.min(f.priority,3);
        f.focus={action:'Update the links on the listed pages, or restore the missing page if it should still exist.'};
      }
    }
    if(sitemapSource){
      f.evidence+=' Listed in the sitemap at '+sitemapSource+'.';
      f.from=null;
      if(!origins?.size)f.focus={action:'Restore the page if it should still exist, or update the sitemap to remove the old address.'};
    }
  }
  const ranked=verified.sort((a,b)=>a.priority-b.priority);
  if(singlePage)manual.sort((a,b)=>a.priority-b.priority);
  const priorities=ranked.slice(0,3),checked=pages.filter(p=>p.state==='HTML checked').length;
  const partial=singlePage&&pages.some(p=>p.state==='Partial HTML');
  const challenges=pages.filter(p=>p.state==='Browser challenge').length;
  const otherUnchecked=pages.length-checked-challenges;
  const distinctReadable=new Set(pages.filter(p=>p.state==='HTML checked').map(p=>p.final)).size;
  const remaining=queue.size;
  const limitReached=!singlePage&&attempted.size>=MAX_PAGES;
  const scopeNote=singlePage?'':limitReached
    ?'Reached the '+MAX_PAGES+'-URL sample limit.'+(remaining
      ?' '+remaining+' more discovered '+(remaining===1?'URL was':'URLs were')+' not sampled.'
      :' Other pages may exist beyond this sample.')
    :'This is a sample, not a sitewide crawl.';
  const coverage=(singlePage
    ?(partial?'Only the beginning of the page HTML was read. Links found there were not visited.':checked?'The entered page had readable HTML. '+(remaining?'Eligible links were found but not visited.':'No eligible links were found in the checked HTML.'):'No sampled page HTML was checked. Contact paths and links were not assessed.')
    :checked+' of '+pages.length+' sampled HTTPS URLs had readable page HTML.')+
    (challenges?' '+challenges+(challenges===1?' URL returned':' URLs returned')+' a browser challenge instead of page content.':'')+
    (!singlePage&&otherUnchecked?' '+otherUnchecked+(otherUnchecked===1?' other URL had':' other URLs had')+' no page-content verdict.':'')+
    (!singlePage&&!checked?' Contact paths and links were not assessed.':'')+
    (!singlePage&&distinctReadable<checked?' The readable responses covered '+distinctReadable+' distinct '+(distinctReadable===1?'page':'pages')+' after redirects.':'')+
    (scopeNote?' '+scopeNote:'');
  const focus=partial?{level:'Partial scan',action:'Open the page to verify anything the scan could not see.',evidence:'The page exceeded the HTML reading limit. Only evidence found before that limit is listed.'}:singlePage?selectScanFocus(checked,ranked,manual):selectAuditFocus(checked,ranked,manual);
  const noteFinding=f=>f.affectedPages
    ?['- '+f.title+' ('+f.affectedPages.length+' sampled pages) — '+f.evidence,...f.affectedPages.map(url=>'  '+url)]
    :['- '+f.title+' at '+f.url+' — '+f.evidence];
  const contactSummary=summarizeContact(contactSamples);
  const note=[(singlePage?'Website page scan: ':'Website audit: ')+entered,coverage,
    ...(!singlePage?['Sitemap discovery: '+sitemap+'.']:[]),
    ...(focus?['Start here ('+focus.level+'): '+focus.action,
      ...(focus.url?[(focus.affectedCount>1?'Example page: ':'Page: ')+focus.url]:[]),
      ...(singlePage||focus.level==='Verify first'?['Why: '+focus.evidence]:[])]:[]),
    ...(singlePage?(pages[0].observations||[]).filter(x=>x.label!=='Not tested').map(x=>x.label+': '+x.evidence):[]),
    ...(contactSummary?['Contact options: '+contactSummary]:[]),
    ...(priorities.length?priorities.flatMap(noteFinding):[partial?'No full-page verdict was made.':checked?'No verified priority issues in this sample.':'No page-content verdict was made.']),
    ...(manual.length?[(singlePage?'Manual review: '+manual.map(f=>f.title).slice(0,3).join('; ')+(manual.length>3?'; plus '+(manual.length-3)+' more':'')+'. ':manual.length+' result(s) need a manual check. ')+'These are not confirmed defects.',...(!singlePage?manual.filter(f=>f.affectedPages||['contact-label-mismatch','inquiry-home-redirect','missing-contact-destination'].includes(f.kind)).slice(0,3).flatMap(noteFinding):[])]:[])].join('\n');
  return {page:entered,singlePage,pages,focus,priorities,additional:ranked.slice(3),manual,coverage,sitemap,remaining,checked,partial,contactSummary,note};
}
