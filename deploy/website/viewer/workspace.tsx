import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { LocaleProvider } from '@/i18n/locale-provider';
import DemoBanner from '@/components/DemoBanner';
import Planning from '@/app/w/[workspaceId]/planning/page';
import Dashboard from '@/app/w/[workspaceId]/dashboard/page';
import List from '@/app/w/[workspaceId]/[objectKey]/page';
import Detail from '@/app/w/[workspaceId]/[objectKey]/[id]/page';
import { locale, say } from './adapters';
import { useParams, usePathname } from './navigation';
import { useRecord } from './record-hooks';
import Shell from './Shell';

// Measure only a mounted screen and a resolved synthetic record. The shared
// consent handler can become ready before or after the React commit.
function onView(name: 'demo_start' | 'demo_view_work_order') {
  const track = () => {
    const analytics = window as Window & { runoryTrack?: (event: string) => boolean };
    return analytics.runoryTrack?.(name);
  };
  if (track()) return;
  window.addEventListener('runory:analytics-enabled', track, { once: true });
  return () => window.removeEventListener('runory:analytics-enabled', track);
}

function Workspace() {
  const { objectKey, id } = useParams();
  const path = usePathname();
  const order = useRecord('acme', 'work_order', id, objectKey === 'work-orders' && Boolean(id)).data;
  useEffect(() => onView('demo_start'), []);
  useEffect(() => order ? onView('demo_view_work_order') : undefined, [order]);
  useEffect(() => { window.scrollTo(0,0); },[path]);
  const Page = objectKey === 'planning' ? Planning : objectKey === 'dashboard' ? Dashboard : id ? Detail : List;
  const [session, setSession] = useState(0);
  function reset() {
    history.replaceState(null,'',location.pathname);
    window.dispatchEvent(new Event('hashchange'));
    window.scrollTo(0,0);
    setSession(s=>s+1);
  }
  useEffect(() => {
    const idle = 30*60*1000;
    let timer:number;
    let last = Date.now();
    function activity() {
      if (Date.now()-last >= idle) reset();
      last = Date.now();
      window.clearTimeout(timer);
      timer = window.setTimeout(reset, idle);
    }
    const events = ['pointerdown','keydown','scroll','pageshow','focus'];
    events.forEach(event=>window.addEventListener(event,activity));
    activity();
    return ()=>{window.clearTimeout(timer); events.forEach(event=>window.removeEventListener(event,activity));};
  },[session]);
  return <LocaleProvider initialLocale={locale} fixedLocale>
    <DemoBanner visitorActions={
      <nav className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 font-medium sm:gap-x-5">
        <strong>{say('Read-only','只读')}</strong>
        <button type="button" className="cursor-pointer hover:underline" onClick={reset}>{say('Reset','重置')}</button>
        <a className="hover:underline" href={'/'+locale+'/demo/tour/'}>{say('Guided tour','分步体验')}</a>
        <a className="hover:underline" href={say('/zh/demo/','/en/demo/')}>{say('中文','EN')}</a>
        <a className="hidden hover:underline sm:inline" href={'/'+locale+'/'}>{say('Website','官网')}</a>
      </nav>
    }/>
    <Shell key={session}><Page key={path}/></Shell>
  </LocaleProvider>;
}
createRoot(document.getElementById('viewer')!).render(<Workspace/>);
