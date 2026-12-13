import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowLeft, ArrowUpRight, BarChart3, Building2, CalendarDays, ChevronLeft, ChevronRight,
  ClipboardList, Eye, List, PlayCircle, RotateCcw, Search, Users, X } from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import UserAvatar from '@/components/UserAvatar';
import { PlanningAgenda } from '@/app/w/[workspaceId]/planning/PlanningAgenda';
import { PlanningStatusBadge } from '@/app/w/[workspaceId]/planning/PlanningAppointment';
import { ResourceSchedule } from '@/app/w/[workspaceId]/planning/ResourceSchedule';
import { bookedMinutes, durationLabel, entriesForDay, moveMonth, timeRangeLabel,
  type PlanningDisplayEntry } from '@/app/w/[workspaceId]/planning/planning-presentation';
import { locale, say as t } from './adapters';
import { records, type Visit } from './records';

const sections = {
  planning: [CalendarDays, t('Planning', '排班')],
  orders: [ClipboardList, t('Work orders', '工单')],
  customers: [Building2, t('Customers', '客户')],
  reports: [BarChart3, t('Reports', '报表')],
} as const;
type Section = keyof typeof sections;
type Period = 'day' | 'week' | 'month';
const periods = {day: t('Day','日'), week: t('Week','周'), month: t('Month','月')};
const statuses = {confirmed: t('Confirmed','已确认'), tentative: t('Tentative','待确认'),
  in_progress: t('In progress','服务中'), completed: t('Completed','已完成'), cancelled: t('Cancelled','已取消')};
const home = '/' + locale + '/';
const statusOf = (v: Visit) => v.status === 'scheduled' ? v.schedule_status : v.status;
const dayAt = (d: Date, n = 0) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const dateLabel = (d: Date) => d.toLocaleDateString(locale, {month:'short', day:'numeric', weekday:'short'});
const historyFirst = (a: Visit, b: Visit) => b.start_at.localeCompare(a.start_at);
function daysOf(date: Date, mode: Period) {
  if (mode === 'day') return [date];
  if (mode === 'week') return Array.from({length:7}, (_, i) => dayAt(date, i - (date.getDay()+6)%7));
  const first = new Date(date.getFullYear(),date.getMonth(),1);
  const count = new Date(date.getFullYear(),date.getMonth()+1,0).getDate();
  return Array.from({length:count}, (_, i) => dayAt(first,i));
}

function OrderList({ visits, select }: { visits: Visit[]; select: (order:Visit) => void }) {
  const [limit, setLimit] = useState(12);
  return <div className="app-card orders">{visits.slice(0, limit).map(v =>
    <button key={v.id} className="order" onClick={() => select(v)}>
      <span><small>{v.work_order_number} · {dateLabel(new Date(v.start_at))} · {timeRangeLabel(v,locale)}</small>
        <strong>{v.subject_name}</strong><span>{v.customer_name}</span></span>
      <span className="person"><UserAvatar name={v.resource_name} avatarUrl={v.resource_avatar_url} size="sm"/>{v.resource_name}</span>
      <PlanningStatusBadge entry={v}/><ChevronRight size={15}/>
    </button>)}
    {visits.length > limit && <button className="more" onClick={() => setLimit(limit + 12)}>
      {t('Show more','加载更多')} · {visits.length - limit}</button>}
  </div>;
}

function Details({visit, customer, close, showCustomer, select, all}: {
  visit:Visit; customer:boolean; close:()=>void; showCustomer:()=>void; select:(order:Visit)=>void; all:Visit[]
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const panel = ref.current!;
    panel.showModal();
    return () => panel.close();
  }, []);
  const history = all.filter(v => v.customerId === visit.customerId).sort(historyFirst);
  const fields = [
    [t('Appointment','上门时间'), dateLabel(new Date(visit.start_at)) + ' · ' + timeRangeLabel(visit, locale)],
    [t('Service site','服务地点'), visit.location_name],
    [t('Address','地址'), visit.address],
    [t('Equipment','设备'), visit.equipment],
    [t('Service notes','服务说明'), visit.notes],
    [t('Visit outcome','服务结果'), visit.result],
  ];
  return <dialog ref={ref} aria-labelledby="panel-title" onCancel={close}
      onClick={e => {if (e.target === ref.current) close();}}>
    <div className="panel">
      <header><span>{customer ? t('Customer','客户') : visit.work_order_number}</span>
        <button className="tool" aria-label={t('Close','关闭')} onClick={close}><X size={18}/></button></header>
      <h2 id="panel-title">{customer ? visit.customer_name : visit.subject_name}</h2>
      {customer ? <>
        <p className="muted">{t('Service history and upcoming visits','历史记录和未来预约')} · {history.length}</p>
        <OrderList visits={history} select={select}/>
      </> : <>
        <PlanningStatusBadge entry={visit}/>
        <button className="customer-link" onClick={showCustomer}>{visit.customer_name}<ArrowUpRight size={16}/></button>
        <div className="person"><UserAvatar name={visit.resource_name} avatarUrl={visit.resource_avatar_url} size="md"/>
          {visit.resource_name} · {visit.trade}</div>
        <dl>{fields.map(([label,value]) => value && <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        <a className="guide" href={home+'demo/tour/'}><PlayCircle size={17}/>{t('Try a sample repair step by step','体验一次维修流程')}</a>
      </>}
    </div>
  </dialog>;
}

function Report({ all, today }: {all: Visit[]; today: Date}) {
  const cutoff = dayAt(today, -30);
  const history = all.filter(v => new Date(v.start_at) >= cutoff && new Date(v.start_at) < today);
  const done = history.filter(v => v.status === 'completed');
  const cancelled = history.filter(v => v.status === 'cancelled');
  const max = Math.max(...Array.from({length:30},(_,i) => entriesForDay(done, dayAt(cutoff,i)).length), 1);
  return <>
    <div className="stats">
      <div>{t('Completed','已完成')}<strong>{done.length}</strong></div>
      <div>{t('Cancelled','已取消')}<strong>{cancelled.length}</strong></div>
      <div>{t('Booked hours','预约工时')}<strong>{durationLabel(bookedMinutes(done), locale)}</strong></div>
    </div>
    <section className="app-card chart">
      <h2>{t('Completed visits by day','每日完工量')}</h2>
      <div className="bars">{Array.from({length:30},(_,i) => {
        const d = dayAt(cutoff,i);
        const n = entriesForDay(done,d).length;
        const label = dateLabel(d) + ' · ' + n;
        return <div key={i} title={label} aria-label={label} role="img" style={{height:n/max*100+'%'}}>{n}</div>;
      })}</div>
      <div className="range"><span>{dateLabel(cutoff)}</span><span>{dateLabel(dayAt(today,-1))}</span></div>
      {Array.from(new Map(done.map(v=>[v.resource_id,v])).values()).map(v => {
        const own = done.filter(a => a.resource_id === v.resource_id);
        return <div className="person" key={v.resource_id}>
          <UserAvatar name={v.resource_name} avatarUrl={v.resource_avatar_url} size="md"/>{v.resource_name}
          <span className="ml-auto">{own.length} {t('visits','次上门')} · {durationLabel(bookedMinutes(own),locale)}</span>
        </div>;
      })}
    </section>
  </>;
}

function Workspace({reset}: {reset:()=>void}) {
  const [today] = useState(() => dayAt(new Date()));
  const [all] = useState(() => records(today,locale));
  const [page, setPage] = useState<Section>('planning');
  const [day, setDay] = useState(today);
  const [period, setPeriod] = useState<Period>('day');
  const [team, setTeam] = useState(true);
  const [query, setQuery] = useState('');
  const [person, setPerson] = useState('all');
  const [status, setStatus] = useState('all');
  const [drawer, setDrawer] = useState<{visit:Visit; customer:boolean} | null>(null);
  const trigger = useRef<HTMLElement | null>(null);
  function openDrawer(visit:Visit, customer = false) {
    if (!drawer && document.activeElement instanceof HTMLElement) trigger.current = document.activeElement;
    setDrawer({visit, customer});
  }
  function closeDrawer() {
    setDrawer(null);
    requestAnimationFrame(() => trigger.current?.focus({preventScroll:true}));
  }
  const people = Array.from(new Map(all.map(v=>[v.resource_id,v])).values());
  const days = daysOf(day, period);
  const shift = (step:number) => period === 'month' ? moveMonth(day, step) : dayAt(day, (period==='week'?7:1)*step);
  const canGo = (step:number) => step < 0 ? days[0] > dayAt(today,-30)
    : days[days.length-1] < dayAt(today,14);
  const matches = all.filter(v => (person === 'all' || person === v.resource_id)
    && (status === 'all' || statusOf(v) === status)
    && [v.customer_name, v.equipment, v.location_name, v.address, v.subject_name, v.resource_name, v.work_order_number]
      .join(' ').toLowerCase().includes(query.toLowerCase().trim()));
  const dayEntries = days.map(d => entriesForDay(matches,d));
  const visible = page === 'planning' ? dayEntries.flat() : matches;
  const resources = people.filter(v=>person==='all' || v.resource_id === person).map(v => ({
    id:v.resource_id, name:v.resource_name, avatarUrl:v.resource_avatar_url,
    entries:visible.filter(entry=>entry.resource_id===v.resource_id),
  }));
  const clients = Array.from(new Map(matches.map(v=>[v.customerId,v])).values())
    .sort((a,b)=>a.customer_name.localeCompare(b.customer_name));
  const select = (entry:PlanningDisplayEntry) => openDrawer(all.find(v=>v.id===entry.id)!);
  function openDay(date:Date, id?:string) {
    setDay(date); setPeriod('day');
    if (id && id !== 'all') setPerson(id);
    window.scrollTo(0,0);
  }
  function clear() {setQuery(''); setPerson('all'); setStatus('all');}
  const selectedId = drawer?.visit.id ?? null;
  const heading = period === 'month' ? day.toLocaleDateString(locale,{month:'long',year:'numeric'})
    : period === 'week' ? dateLabel(days[0])+' – '+dateLabel(days[6]) : dateLabel(day);
  const subtitle = {
    planning: t('Select a visit to see the work order and customer history.','选择预约，查看工单和客户历史记录。'),
    orders:t('All work orders in the sample schedule.','样例排班中的全部工单。'),
    customers:t('Open a customer to see past and upcoming visits.','选择客户，查看历史服务和未来预约。'),
    reports:t('Last 30 full days · Acme Service Co.','过去 30 个完整自然日 · Acme Service Co.'),
  }[page];
  return <>
    <header className="banner">
      <a className="brand" href={home}><span>R</span>Runory</a>
      <span className="notice"><Eye size={15}/>{t('Read-only demo','只读演示')}<span>{t(' · Sample data',' · 样例数据')}</span></span>
      <button onClick={reset}><RotateCcw size={14}/>{t('Reset','重置')}</button>
      <a href={locale==='en'?'/zh/demo/':'/en/demo/'}>{t('中文','EN')}</a>
      <a className="back" href={home}><ArrowLeft size={14}/>{t('Website','官网')}</a>
    </header>
    <div className="layout">
      <aside>
        <strong>Acme Service Co.</strong>
        <nav aria-label={t('Workspace','工作区')}>{(Object.keys(sections) as Section[]).map(key=>{
          const [Icon,label] = sections[key];
          return <button key={key} aria-current={page===key?'page':undefined}
            onClick={()=>{setPage(key);clear();window.scrollTo(0,0);}}><Icon size={17}/>{label}</button>;
        })}</nav>
        <div className="help">
          <a href={home+'demo/tour/'}><PlayCircle size={16}/>{t('Guided tour','分步体验')}</a>
          <a href={home+'templates/repair-work-order/'}>{t('Work order template','维修工单模板')}<ArrowUpRight size={14}/></a>
        </div>
      </aside>
      <main>
        <PageHeader title={sections[page][1]} subtitle={subtitle}
          actions={page==='planning' && <>
            <button className="tool" aria-pressed={team} onClick={()=>setTeam(true)}><Users size={15}/>{t('Team','团队')}</button>
            <button className="tool" aria-pressed={!team} onClick={()=>setTeam(false)}><List size={15}/>{t('Agenda','日程')}</button>
          </>}/>
        {page==='reports' ? <Report all={all} today={today}/> : <>
          {page==='planning' && <div className="calendar">
            <button className="tool" onClick={()=>openDay(today)}>{t('Today','今天')}</button>
            <button className="tool" aria-label={t('Previous','上一时段')} disabled={!canGo(-1)} onClick={()=>setDay(shift(-1))}><ChevronLeft size={16}/></button>
            <strong aria-live="polite">{heading}</strong>
            <button className="tool" aria-label={t('Next','下一时段')} disabled={!canGo(1)} onClick={()=>setDay(shift(1))}><ChevronRight size={16}/></button>
            <div className="period">{(Object.keys(periods) as Period[]).map(p=>
              <button className="tool" key={p} onClick={()=>setPeriod(p)} aria-pressed={p===period}>{periods[p]}</button>)}</div>
          </div>}
          <div className="filters">
            <label><Search size={16}/><input type="search" value={query} onChange={e=>setQuery(e.target.value)}
              aria-label={t('Search','搜索')} placeholder={t('Search jobs, customers, equipment…','搜索工单、客户、设备…')}/></label>
            <select aria-label={t('Technician','技师')} value={person} onChange={e=>setPerson(e.target.value)}>
              <option value="all">{t('All technicians','所有技师')}</option>
              {people.map(v=><option key={v.resource_id} value={v.resource_id}>{v.resource_name}</option>)}
            </select>
            <select aria-label={t('Status','状态')} value={status} onChange={e=>setStatus(e.target.value)}>
              <option value="all">{t('All statuses','所有状态')}</option>
              {Object.entries(statuses).map(([key,label])=><option key={key} value={key}>{label}</option>)}
            </select>
            <small aria-live="polite">{page==='customers' ? clients.length+' '+t('customers','位客户') :
              visible.length+' '+t(visible.length===1?'visit':'visits','次预约')+' · '+durationLabel(bookedMinutes(visible),locale)}</small>
          </div>
          {!visible.length ? <div className="app-card empty"><h2>{t('No matches here','没有匹配记录')}</h2>
            <button className="tool" onClick={()=>{clear();openDay(today);}}>{t('Clear filters and reset dates','清除筛选并重置日期')}</button></div>
          : page==='customers' ? <div className="app-card clients">{clients.map(v=>
              <button className="order" key={v.customerId} onClick={()=>openDrawer(v,true)}>
                <strong>{v.customer_name}</strong><span>{all.filter(i=>i.customerId===v.customerId).length} {t('visits','次上门')}</span>
                <ChevronRight size={15}/></button>)}</div>
          : page==='orders' ? <OrderList key={[query,status,person].join('|')} visits={matches.sort(historyFirst)} select={select}/>
          : team ? <ResourceSchedule resources={resources} days={days} mode={period} selectedId={selectedId} onSelect={select} onDay={openDay}/>
          : <PlanningAgenda days={days} dayEntries={dayEntries} selectedId={selectedId} onSelect={select} onDay={openDay}/>}
        </>}
        <p className="footnote">{t('Acme Service Co. · Fictional data · Times shown in your local time zone.','Acme Service Co. · 虚构样例数据 · 时间按浏览器所在时区显示。')}</p>
      </main>
      {drawer && <Details key={drawer.visit.id+String(drawer.customer)} {...drawer} all={all} close={closeDrawer}
        showCustomer={()=>setDrawer({...drawer,customer:true})} select={select}/>}
    </div>
  </>;
}

// No browser storage or server session. A fresh workspace also clears stale
// date filters after a visitor returns from an extended idle period.
function Viewer() {
  const [version, setVersion] = useState(0);
  const reset = () => { setVersion(v=>v+1); window.scrollTo(0,0); };
  useEffect(()=>{
    const idle = 30*60*1000;
    let timer: number;
    let last = Date.now();
    function activity() {
      if (Date.now()-last >= idle) reset();
      last = Date.now();
      window.clearTimeout(timer);
      timer = window.setTimeout(reset, idle);
    }
    const events = ['pointerdown','keydown','scroll','pageshow','focus'];
    events.forEach(e=>window.addEventListener(e,activity));
    activity();
    return ()=>{window.clearTimeout(timer); events.forEach(e=>window.removeEventListener(e,activity));};
  },[version]);
  return <Workspace key={version} reset={reset}/>;
}
createRoot(document.getElementById('viewer')!).render(<Viewer/>);
