'use strict';
const $ = (id) => document.getElementById(id);
const labels = {unreviewed:'Unreviewed', keep:'Keep', revise:'Needs changes', drop:'Drop'};
const groups = {future:'Future Technology', inventions:'Invention', support:'Supporting card', canon:'Asimov foundation', early:'Gap candidate'};
const priorLabels = {kept:'kept', proposed:'proposed', 'needs-work':'needs work', rejected:'dropped'};
const empty = () => ({vote:'unreviewed',note:'',links:{},revision:0});
const draft = new Map();
let cards = [], decisions = {}, coverage = {}, order = [], selected = '', visible = [], busy = false, messageTimer;
function el(tag, text, cls) {
  const n = document.createElement(tag);
  if (text != null) n.textContent = text;
  if (cls) n.className = cls;
  return n;
}
function button(title, run, cls) {
  const b = el('button', title, cls);
  b.type = 'button';
  b.onclick = run;
  return b;
}
function notice(text, error = false) {
  clearTimeout(messageTimer);
  $('message').textContent = text;
  if (!error) messageTimer = setTimeout(() => { $('message').textContent = ''; }, 3500);
}
function isSelectionQueue(group) {
  return group === 'remaining' || group === 'gap-calls';
}
function matches(c, group) {
  if (isSelectionQueue(group)) {
    if (group === 'gap-calls' && !(c.batch === 3 && c.recommendation === 'borderline')) return false;
    const vote = state(c.key).vote;
    return c.group === 'inventions' && ['proposed', 'needs-work'].includes(c.prior) &&
      vote !== 'keep' && vote !== 'drop';
  }
  if (group === 'rules') return Boolean(c.ruleReview);
  if (group === 'judgments') {
    const q = c.ruleReview?.question;
    return Boolean(q && !state(c.key).rulings?.[q.id]);
  }
  if (group === 'all') return true;
  if (group === 'software') return c.software && c.group !== 'early';
  if (group === 'batch3') return c.group === 'inventions' && c.batch === 3;
  if (group === 'batch2') return c.group === 'inventions' && c.batch === 2;
  return c.group === group;
}
function state(key) {
  return decisions[key] || empty();
}
function editing(key) {
  if (!draft.has(key)) {
    const saved = state(key);
    draft.set(key, {...saved, links:{...saved.links}});
  }
  return draft.get(key);
}
function year(c) {
  return c.year < 0 ? Math.abs(c.year)+' BCE' : String(c.year ?? '');
}
function select(key, scroll = false) {
  if (busy) return;
  selected = key;
  render();
  const url = new URL(location.href);
  url.searchParams.set('collection',$('collection').value);
  if (!$('filter').disabled && $('filter').value !== 'all') url.searchParams.set('status',$('filter').value);
  else url.searchParams.delete('status');
  url.hash = selected ? encodeURIComponent(selected) : '';
  history.replaceState(null, '', url);
  const active = $('queue').querySelector('[aria-current=true]');
  if (active) {
    const q = $('queue');
    const a = active.getBoundingClientRect(), b = q.getBoundingClientRect();
    if (a.top < b.top || a.bottom > b.bottom) q.scrollTop += a.top-b.top-q.clientHeight/3;
  }
  if (scroll) $('main').scrollIntoView({block:'start'});
}
function render() {
  const group = $('collection').value, filter = $('filter').value, query = $('query').value.trim().toLowerCase();
  const collection = cards.filter(c => matches(c, group));
  const remaining = isSelectionQueue(group);
  const overview = remaining || group === 'batch3';
  const fixedQueue = remaining || group === 'judgments';
  const reviewed = collection.filter(c => state(c.key).vote !== 'unreviewed').length;
  $('progress').textContent = remaining ? collection.length+' awaiting Keep or Drop' : group === 'judgments' ? collection.length+' open decisions' :
    group === 'rules' ? collection.length+' cards with rule decisions' : reviewed+' of '+collection.length+' reviewed';
  $('filter').disabled = fixedQueue;
  document.body.classList.toggle('remaining',remaining);
  visible = collection.filter(c => (fixedQueue || filter === 'all' || state(c.key).vote === filter) &&
    (c.title+' '+year(c)).toLowerCase().includes(query)).sort((a,b) => {
      if ((remaining || group === 'batch3') && a.year !== b.year) return a.year-b.year;
      if (group === 'software') {
        const ai = order.indexOf(a.id), bi = order.indexOf(b.id);
        const delta = (ai < 0 ? order.length : ai) - (bi < 0 ? order.length : bi);
        if (delta) return delta;
      }
      return a.title.localeCompare(b.title) || a.key.localeCompare(b.key);
    });
  const current = visible.find(c => c.key === selected) || (overview ? null : visible[0]);
  document.body.classList.toggle('queue-overview',overview && !current);
  selected = current?.key || '';
  const items = document.createDocumentFragment();
  for (const c of visible) {
    const item = button('', () => select(c.key), 'item');
    item.setAttribute('aria-current',String(c.key===selected));
    item.append(el('span', c.title),el('span', year(c), 'year'));
    if (group === 'all') item.append(el('span',groups[c.group],'status'));
    const saved = state(c.key);
    if (saved.vote !== 'unreviewed' || saved.revision || draft.has(c.key))
      item.append(el('span',draft.has(c.key) ? 'Unsaved edits' : saved.vote === 'unreviewed' ? 'Notes saved' : labels[saved.vote], 'status'));
    items.append(item);
  }
  $('queue').replaceChildren(items);
  if (overview && !current) {
    renderRemaining(collection.length);
    return;
  }
  if (!current) {
    if (group === 'judgments' && !query && !collection.length) {
      $('main').replaceChildren(el('h1','All judgment calls answered'),el('p','You can revisit your answers in Rule decisions.'));
    } else {
      $('main').replaceChildren(el('h1','No matching cards'),el('p','Change the collection, review status or search to see more cards.'));
    }
    return;
  }
  renderCard(current);
}
function renderRemaining(total) {
  const overview = el('section',null,'remaining-list');
  const calls = $('collection').value === 'gap-calls';
  const full = $('collection').value === 'batch3';
  overview.append(el('h1',calls ? 'Decade judgment calls' : full ? 'All decade proposals' : 'Remaining inventions'));
  if (!visible.length) {
    overview.append(el('p',total ? 'No titles or years match your search.' : calls ? 'Every decade judgment call has a decision.' : 'Every proposed invention has a Keep or Drop decision.'));
  }
  let previousDecade;
  for (const c of visible) {
    const decade = Math.floor(c.year / 10) * 10;
    if (c.batch === 3 && decade !== previousDecade) {
      overview.append(el('h2',decade+'–'+Math.min(decade+9,2025)));
      if ((calls || full) && coverage[decade]) {
        const totals = coverage[decade];
        const n = cards.filter(card => card.batch === 3 && Math.floor(card.year / 10) * 10 === decade).length;
        overview.append(el('p',totals.onBoard+' on the local board · '+n+' in this batch · Target '+totals.target,'queue-update'));
      }
      previousDecade = decade;
    }
    const row = button('',()=>select(c.key,true),'remaining-row');
    const text = el('span',null,'remaining-copy');
    text.append(el('strong',c.title));
    if (c.significance) {
      text.append(el('span','Recommendation · '+c.significance.advice,'queue-update'),
        el('span',c.significance.assessment,'queue-note'));
    } else if (c.recommendation) text.append(el('span',proposalLabel(c)+' · '+c.priorNote,'queue-update'));
    const feedback = draft.get(c.key) || state(c.key);
    const comment = feedback.note.trim();
    if (comment) text.append(el('span','Your note · '+comment,'queue-note'));
    else {
      const questioned = [...c.links,...c.removed].find(link =>
        ['question','remove','restore'].includes(feedback.links[link.key]));
      if (questioned) text.append(el('span','Your link feedback · '+questioned.title,'queue-note'));
    }
    const updates = c.ruleReview?.decisions || [];
    if (updates.length) text.append(el('span',updates[updates.length-1].note,'queue-update'));
    row.append(el('span',year(c),'queue-year'),text,el('span','Review ›','queue-open'));
    overview.append(row);
  }
  $('main').replaceChildren(overview);
}
function proposalLabel(c) {
  if (c.prior === 'kept') return 'Kept';
  if (c.prior === 'rejected') return 'Dropped';
  const rules = {m1:'Everyday or field-wide use',m4:'Distinct from an existing card?',m5:'Recent impact'};
  return (c.recommendation === 'borderline' ? 'Judgment call' : 'Suggested keep')+' · '+(rules[c.selectionRule] || c.selectionRule);
}
function section(title) {
  const node = el('section',null,'section');
  node.append(el('h2',title));
  return node;
}
function relation(row, c, removed) {
  const r = el('div',null,'row '+(removed ? 'removed' : row.kind));
  const detail = el('div');
  detail.append(el('strong',row.title || row.label));
  const line = [row.label !== row.title ? row.label : '', row.part].filter(Boolean).join(' · ');
  if (line) detail.append(el('span',line));
  if (row.note) detail.append(el('small',row.note));
  if (row.later.length) detail.append(el('small','Later: '+row.later.join(', ')));
  const s = el('select');
  const opts = removed ? {'':'Review omission',restore:'Restore link',omit:'Leave out'} :
                          {'':'Review link',keep:'Keep link',question:'Question link',remove:'Remove link'};
  Object.entries(opts).forEach(([v,t]) => s.add(new Option(t,v)));
  s.setAttribute('aria-label','Review '+row.title+' ('+(row.label || row.kind)+')');
  s.value = (draft.get(c.key) || state(c.key)).links[row.key] || '';
  s.onchange = () => {
    const edit = editing(c.key);
    if (s.value) edit.links[row.key] = s.value;
    else delete edit.links[row.key];
    dirty();
  };
  r.append(detail,s);
  return r;
}
function dirty() {
  const n = $('saveState');
  if(n) n.textContent = 'Unsaved edits';
}
function renderCard(c) {
  const current = draft.get(c.key) || state(c.key);
  const article = el('article'), hero = el('div',null,'hero'+(c.image?'':' no-art')), heading = el('div');
  heading.append(el('div',[groups[c.group],year(c)].filter(Boolean).join('  /  '),'meta'),el('h1',c.title));
  if (c.inventor || c.location) heading.append(el('div',[c.inventor,c.location].filter(Boolean).join(' · '),'byline'));
  hero.append(heading);
  if(c.image) {
    const img = el('img');
    img.src = '/art/'+encodeURIComponent(c.id)+'.jpg';
    img.alt = c.title;
    hero.append(img);
  }
  article.append(hero);
  const body = el('div',null,'body');
  body.append(el('p',c.description));
  if(c.job) body.append(el('p','Job · '+c.job,'meta'));
  if (c.significance) {
    const impact = section('Significant enough for a card?');
    const source = el('a','Read the impact evidence');
    source.href = c.significance.source;
    source.target = '_blank';
    source.rel = 'noopener noreferrer';
    impact.append(el('strong','Recommendation · '+c.significance.advice),
      el('p',c.significance.assessment),source);
    body.append(impact);
    if (c.priorNote) {
      const history = el('details',null,'section');
      history.append(el('summary','Earlier selection rationale'),el('p',c.priorNote));
      body.append(history);
    }
  } else if(c.recommendation) body.append(el('p',proposalLabel(c)+' · '+c.priorNote,'prior'));
  else if(c.prior || c.priorNote) body.append(el('p',[c.prior ? 'Earlier selection: '+(priorLabels[c.prior] || c.prior) : '', c.priorNote].filter(Boolean).join(' · '),'prior'));
  if (c.ruleReview) {
    const batch = section('Rule decisions');
    for (const decision of c.ruleReview.decisions) {
      const detail = el('details',null,'rule-decision');
      detail.append(el('summary',decision.note),el('p',decision.text,'small'));
      if (decision.source && /^https:\/\//.test(decision.source)) {
        const source = el('a','Read the source');
        source.href = decision.source;
        source.target = '_blank';
        source.rel = 'noopener noreferrer';
        detail.append(source);
      }
      batch.append(detail);
    }
    const q = c.ruleReview.question;
    if (q) {
      const label = el('label',q.text,'ruling-label');
      const choice = el('select');
      choice.id='ruling';
      label.htmlFor=choice.id;
      choice.add(new Option('Select a ruling',''));
      q.options.forEach(t=>choice.add(new Option(t,t)));
      const saved = state(c.key).rulings?.[q.id] || '';
      choice.value = current.answer ?? saved;
      const submit = button('Save ruling',()=>save(c,state(c.key).vote,false),'keep');
      submit.disabled=choice.value===saved;
      choice.onchange=()=>{
        const edit=editing(c.key);
        edit.question=q.id;edit.answer=choice.value;submit.disabled=choice.value===saved;dirty();
      };
      batch.append(label,choice,submit);
      if (saved) batch.append(el('p','Saved ruling: '+saved,'small'));
    }
    body.append(batch);
  }
  for (const [kind,title] of [['part','Parts'],['effect','Works by']]) {
    const rows = c.links.filter(r => r.kind===kind);
    if (!rows.length) continue;
    const area = section(title);
    rows.forEach(r=>area.append(relation(r,c,false)));
    body.append(area);
  }
  if (!c.links.length) body.append(el('p','No parts or effects listed.','small'));
  if(c.removed.length) {
    const old = el('details',null,'section');
    old.append(el('summary','Removed from the earlier draft ('+c.removed.length+')'));
    c.removed.forEach(r=>old.append(relation(r,c,true)));
    body.append(old);
  }
  if(c.obstacle || c.evidence || c.source) {
    const more = section(c.obstacle ? 'What stands in the way' : 'Source');
    if(c.obstacle) more.append(el('p',c.obstacle));
    if(c.evidence) more.append(el('p',c.evidence,'small'));
    if(c.source && /^https?:\/\//i.test(c.source)) {
      const a = el('a','Read source');
      a.href=c.source; a.target='_blank'; a.rel='noopener noreferrer'; more.append(a);
    }
    body.append(more);
  }
  article.append(body);
  const review = el('div',null,'review');
  const title = el('h2','Your review');
  const summary = el('p',state(c.key).vote==='unreviewed' ? 'Awaiting your decision' : 'Your decision: '+labels[state(c.key).vote], 'small');
  summary.id='saveState';
  if(draft.has(c.key)) summary.textContent='Unsaved edits';
  const label = el('label','Review note');label.htmlFor='note';
  const note = el('textarea'); note.id='note';note.rows=2;note.maxLength=12000;note.placeholder='What should change?';note.value=current.note;
  note.oninput=()=>{ editing(c.key).note=note.value; dirty(); };
  const actions=el('div',null,'actions');
  for(const [v,t] of [['keep','Keep card'],['revise','Needs changes'],['drop','Drop card']])
    actions.append(button(t,()=>save(c,v,true),v));
  actions.append(button('Save notes & links',()=>save(c,state(c.key).vote,false)));
  if(state(c.key).vote!=='unreviewed') actions.append(button('Reopen',()=>save(c,'unreviewed',false)));
  review.append(title,summary,label,note,actions);
  if (isSelectionQueue($('collection').value)) article.insertBefore(review,body);
  else article.append(review);
  const nav=el('div',null,'nav'),i=visible.indexOf(c);
  const prev=button('Previous',()=>select(visible[i-1].key,true)), next=button('Next',()=>select(visible[i+1].key,true));
  prev.disabled=i===0;next.disabled=i===visible.length-1;
  nav.append(prev,el('span',(i+1)+' of '+visible.length+' in queue'),next);
  $('main').replaceChildren(article,nav);
}
async function save(c,vote,advance) {
  if(busy) return;
  const current=draft.get(c.key) || state(c.key);
  const i=visible.findIndex(r=>r.key===c.key);
  const rest=[...visible.slice(i+1),...visible.slice(0,i)];
  busy=true;
  document.querySelectorAll('select, textarea, input, button').forEach(n=>{n.disabled=true;});
  try {
    const res=await fetch('/api/decision',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({...current,key:c.key,vote})});
    const result=await res.json();
    if(!res.ok) throw new Error(result.error || 'Could not save');
    decisions[c.key]=result;draft.delete(c.key);
    const next=advance && (isSelectionQueue($('collection').value) ? rest[0] : rest.find(r=>state(r.key).vote==='unreviewed'));
    selected=next ? next.key : c.key;
    notice('Saved · '+c.title);
    if (next) $('main').scrollIntoView({block:'start'});
  } catch(err) {
    notice(err.message,true);
  } finally {
    busy=false;
    for (const id of ['collection','filter','query']) $(id).disabled=false;
    select(selected);
  }
}
for(const id of ['collection','filter','query']) $(id).addEventListener(id==='query'?'input':'change',()=>select(''));
$('remainingLink').onclick=e=>{
  if(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  if(busy) return;
  $('collection').value='remaining';
  $('query').value='';
  select('',true);
};
window.addEventListener('beforeunload',e=>{if(draft.size){e.preventDefault();e.returnValue='';}});
(async()=>{
  try {
    const res=await fetch('/api/cards');if(!res.ok) throw new Error('The card catalog could not be loaded.');
    const data=await res.json();cards=data.cards;decisions=data.decisions;order=data.softwareOrder;coverage=data.coverage || {};
    $('collection').value=cards.some(c=>matches(c,'gap-calls')) ? 'gap-calls' :
      cards.some(c=>matches(c,'remaining')) ? 'remaining' :
      cards.some(c=>matches(c,'judgments')) ? 'judgments' : 'software';
    const params=new URLSearchParams(location.search);
    const initialGroup=params.get('collection');
    if ([...$('filter').options].some(o=>o.value===params.get('status'))) $('filter').value=params.get('status');
    if([...$('collection').options].some(o=>o.value===initialGroup)) $('collection').value=initialGroup;
    const hash=decodeURIComponent(location.hash.slice(1));
    const target=cards.find(c=>c.key===hash);
    if(target && !matches(target,$('collection').value)) $('collection').value=target.group==='canon'?'all':target.group;
    selected=target?.key || ($('collection').value==='software' && cards.find(c=>c.id==='world-wide-web' && c.group==='inventions' && state(c.key).vote==='unreviewed')?.key) || '';
    render();
  } catch(err) {
    $('progress').textContent='Could not load cards';
    $('main').replaceChildren(el('h1','Review desk unavailable'),el('p',err.message));
  }
})();
