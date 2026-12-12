import Link from "next/link";
import { CopyRepairBrief } from "./copy-repair-brief";
import type { ReactNode } from "react";
import { ArrowRight, CalendarClock, ClipboardList, MapPin, ShieldCheck } from "lucide-react";
import { MarketingHeader } from "@/components/marketing-header";
import { MarketingFooter } from "@/components/marketing-footer";
import { publicPageUrl } from "@/lib/public-site";
import {
  REPAIR_EVALUATION_BRIEF, REPAIR_VARIANTS, REPAIR_EVALUATION_LINKS, REPAIR_SOLUTION_PATH,
  REPAIR_GUIDE_PATH, REPAIR_STARTING_POINT, REPAIR_TEMPLATE_PATH,
} from "@/lib/repair-workflow-content";

const sectionClass = "mx-auto max-w-7xl px-5 py-14 sm:px-6 sm:py-20 lg:px-10";
const primaryClass = "inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-neutral-950 px-6 py-3 font-semibold text-white";
const secondaryClass = "inline-flex min-h-12 items-center justify-center gap-2 rounded-full border border-black/15 bg-white px-6 py-3 font-semibold text-neutral-900";

function StructuredPage({ title, description, path, section }: { title: string; description: string; path: string; section: string }) {
  const data = {
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "WebPage", name: title, description, url: publicPageUrl(path), inLanguage: "en" },
      { "@type": "BreadcrumbList", itemListElement: [
        { "@type": "ListItem", position: 1, name: "Runory", item: publicPageUrl("") },
        { "@type": "ListItem", position: 2, name: section, item: publicPageUrl(path) },
      ] },
    ],
  };
  return <>
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }} />
    <nav aria-label="Breadcrumb" className="mx-auto max-w-7xl px-5 pt-8 text-sm text-neutral-500 sm:px-6 lg:px-10"><ol className="flex flex-wrap items-center gap-2"><li><Link href="/en" className="hover:text-neutral-950">Runory</Link></li><li aria-hidden="true"><ArrowRight size={14} /></li><li aria-current="page">{section}</li></ol></nav>
  </>;
}

function EvaluationStart() {
  return <section id="evaluate" className="scroll-mt-24 border-y border-black/10 bg-neutral-950 text-white">
    <div className={`${sectionClass} grid gap-10 lg:grid-cols-[1fr_1.1fr]`}>
      <div>
        <p className="text-sm font-semibold uppercase tracking-[.18em] text-orange-300">Evaluate the preview</p>
        <h2 className="mt-4 max-w-xl font-serif text-4xl tracking-[-.035em]">Try the workflow with sample data.</h2>
        <p className="mt-5 max-w-xl leading-7 text-neutral-300">Start with the official release index and installation guide. Choose an available verified engineering preview and check its supported scope before installing it.</p>
        <div className="mt-7 flex flex-wrap gap-3">
          <Link href="/en/login?starter=repair" className="inline-flex min-h-12 items-center rounded-full bg-white px-6 py-3 font-semibold text-neutral-950">Set up a repair workspace</Link>
          <a href={REPAIR_EVALUATION_LINKS.releases} className="inline-flex min-h-12 items-center gap-2 rounded-full bg-orange-600 px-6 py-3 font-semibold text-white">Check preview releases <ArrowRight size={18} /></a>
          <a href={REPAIR_EVALUATION_LINKS.installation} className="inline-flex min-h-12 items-center rounded-full border border-white/25 px-6 py-3 font-semibold text-white">Read the installation guide</a>
        </div>
      </div>
      <div className="rounded-3xl border border-white/15 bg-white/5 p-6 sm:p-8">
        <h3 className="text-lg font-semibold">Current evaluation profile</h3>
        <dl className="mt-5 space-y-5 text-sm">
          <div><dt className="font-semibold text-orange-200">Local engineering preview</dt><dd className="mt-1 leading-6 text-neutral-300">FSM and Sales Quote on one Linux amd64 Docker/Compose instance, with local SQLite and attachment storage. Owner-authorized setup and synthetic data.</dd></div>
          <div><dt className="font-semibold text-orange-200">Bring a supported Agent</dt><dd className="mt-1 leading-6 text-neutral-300">The bundled interface uses stdio MCP and scoped workspace credentials. Inspect the tools in the selected release; source features may be newer than its bundle. <a className="underline underline-offset-4" href={REPAIR_EVALUATION_LINKS.agentUsage}>Check connection requirements.</a></dd></div>
          <div><dt className="font-semibold text-orange-200">Before real business use</dt><dd className="mt-1 leading-6 text-neutral-300">The preview is for private evaluation. Production deployment, live providers, installed-device push and weak-network behavior need their own acceptance. A complete self-serve Cloud starting flow is still being validated.</dd></div>
        </dl>
        <p className="mt-5 border-t border-white/15 pt-4 text-xs leading-6 text-neutral-400">The release index lists available bundles and their verification evidence. A supported installation is available only when a matching verified preview is published.</p>
      </div>
    </div>
  </section>;
}

export function RepairEvaluationLayout({ children, ...page }: {
  children: ReactNode; title: string; description: string; path: string; section: string;
}) {
  return <div className="min-h-screen bg-[#fbf8f1] text-neutral-950">
    <MarketingHeader primaryAction={{ href: "#evaluate", label: "Evaluate the preview" }} />
    <main lang="en">
      <StructuredPage {...page} />
      {children}
      <EvaluationStart />
    </main>
    <MarketingFooter evaluation />
  </div>;
}

export function RepairJobSolution() {
  return <RepairEvaluationLayout title="Repair job management for small field teams" description="Connect the customer, service site, work order and visit using Runory's maintained field-service assets." path={REPAIR_SOLUTION_PATH} section="Repair job management">
    <section className={`${sectionClass} grid gap-12 lg:grid-cols-[1.2fr_.8fr] lg:items-center`}>
      <div>
        <p className="text-sm font-semibold uppercase tracking-[.18em] text-orange-600">Repair job management</p>
        <h1 className="mt-5 max-w-4xl font-serif text-5xl leading-[1.04] tracking-[-.045em] sm:text-6xl">Keep the repair request, site and next visit connected.</h1>
        <p className="mt-6 max-w-2xl text-lg leading-8 text-neutral-600">A practical starting point for a small repair team: reusable customer, work order and visit capabilities that your supported AI Agent can help configure, with PC web for the office and an installable PWA for the field.</p>
        <div className="mt-8 flex flex-wrap gap-3"><Link href={`/en${REPAIR_TEMPLATE_PATH}`} className={primaryClass}>See the work order template <ArrowRight size={18} /></Link><a href="#evaluate" className={secondaryClass}>Evaluate the preview</a></div>
      </div>
      <aside className="rounded-[28px] border border-black/10 bg-white p-6 shadow-[0_20px_60px_rgba(50,35,20,.07)] sm:p-8" aria-label="Illustrative repair example">
        <p className="text-xs font-semibold uppercase tracking-[.16em] text-orange-600">Illustrative example · synthetic data</p>
        <h2 className="mt-5 text-2xl font-semibold">Leak beneath a kitchen sink</h2>
        <dl className="mt-6 space-y-5 text-sm">
          <div><dt className="flex items-center gap-3 font-semibold"><MapPin size={18} aria-hidden="true" className="shrink-0 text-orange-600" />Service site</dt><dd className="ml-[30px] mt-1 leading-6 text-neutral-600">Sample Building, Unit 4. Include access instructions with the address.</dd></div>
          <div><dt className="flex items-center gap-3 font-semibold"><ClipboardList size={18} aria-hidden="true" className="shrink-0 text-orange-600" />Work order</dt><dd className="ml-[30px] mt-1 leading-6 text-neutral-600">Record the reported leak, customer and priority together.</dd></div>
          <div><dt className="flex items-center gap-3 font-semibold"><CalendarClock size={18} aria-hidden="true" className="shrink-0 text-orange-600" />Service visit</dt><dd className="ml-[30px] mt-1 leading-6 text-neutral-600">Agree a time and assign an authorized technician after reviewing availability.</dd></div>
        </dl>
        <p className="mt-6 border-t border-black/10 pt-4 text-xs leading-6 text-neutral-500">A workflow example, not a live booking or a product screenshot.</p>
      </aside>
    </section>
    <section className="border-y border-black/10 bg-white">
      <div className={sectionClass}>
        <h2 className="max-w-3xl font-serif text-4xl tracking-[-.035em]">One job, understood by the whole team.</h2>
        <div className="mt-9 grid gap-5 md:grid-cols-2 xl:grid-cols-4">
          {[
            ["01", "Capture the request", "Record the problem, customer, service site and priority in a work order."],
            ["02", "Plan the visit", "Keep the agreed appointment and technician details linked to the job."],
            ["03", "Record field work", "Use the mobile web experience for assigned work, configured forms and evidence."],
            ["04", "Review the result", "Let the authorized supervisor review submitted work and complete it or request changes."],
          ].map(([number, title, body]) => <article key={number} className="rounded-2xl border border-black/10 bg-[#fbf8f1] p-6"><p className="text-sm font-semibold text-orange-600">{number}</p><h3 className="mt-5 text-lg font-semibold">{title}</h3><p className="mt-3 text-sm leading-7 text-neutral-600">{body}</p></article>)}
        </div>
      </div>
    </section>
    <section className={sectionClass}>
      <div className="grid gap-9 lg:grid-cols-[.85fr_1.15fr]">
        <div><p className="text-sm font-semibold uppercase tracking-[.18em] text-orange-600">A maintained starting point</p><h2 className="mt-4 font-serif text-4xl tracking-[-.035em]">Adapt the workflow around your team.</h2><p className="mt-5 leading-8 text-neutral-600">Start from the official Field Service Management Pack and Small Business Field Service template. Review the installed objects, roles and supported extension points with your Agent before changing a field or view.</p>
          <div className="mt-6 flex flex-wrap gap-x-6">
            <Link href={`/en${REPAIR_TEMPLATE_PATH}`} className="inline-flex min-h-11 items-center gap-2 font-semibold text-orange-700">Inspect the template <ArrowRight size={18} /></Link>
            <Link href={`/en${REPAIR_GUIDE_PATH}`} className="inline-flex min-h-11 items-center gap-2 font-semibold text-orange-700">Follow the AI setup guide <ArrowRight size={18} /></Link>
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">{[
          ["Office · PC web", "Owners and dispatchers review work, coordinate visits and manage configuration."],
          ["Field · installable PWA", "Technicians open assigned work and capture field inputs through the same business capabilities."],
          ["Your supported Agent", "Inspect installed capabilities and propose authorized configuration changes through the governed interface."],
          ["Human decisions", "Keep permissions, professional judgment, review and required approvals with the responsible people."],
        ].map(([title, body]) => <article key={title} className="rounded-2xl border border-black/10 bg-white p-6"><h3 className="font-semibold">{title}</h3><p className="mt-3 text-sm leading-7 text-neutral-600">{body}</p></article>)}</div>
      </div>
    </section>
  </RepairEvaluationLayout>;
}

export function RepairWorkOrderTemplate() {
  return <RepairEvaluationLayout title="Repair work order template" description="Inspect the official Runory field-service starting template, its customer/site/job/visit fields and a brief to evaluate with your own supported Agent." path={REPAIR_TEMPLATE_PATH} section="Repair work order template">
    <section className={sectionClass}>
      <p className="text-sm font-semibold uppercase tracking-[.18em] text-orange-600">Repair work order template</p>
      <h1 className="mt-5 max-w-4xl font-serif text-5xl leading-[1.04] tracking-[-.045em] sm:text-6xl">Start with the records a repair team needs.</h1>
      <p className="mt-6 max-w-3xl text-lg leading-8 text-neutral-600">The official Small Business Field Service template organizes the customer, service site, work order, technician and visit. Use this field guide to decide what fits your process and what your Agent should help configure.</p>
      <div className="mt-8 flex flex-wrap gap-3"><a href="#evaluation-brief" className={primaryClass}>Use the evaluation brief <ArrowRight size={18} /></a><a href="#evaluate" className={secondaryClass}>Check the available preview</a></div>
      <p className="mt-5 text-sm leading-6 text-neutral-500">This is a guide to the maintained Runory template. Its installable form is part of a compatible Runory release.</p>
    </section>
    <section className="border-y border-black/10 bg-white">
      <div className={sectionClass}>
        <div className="flex flex-wrap items-end justify-between gap-4"><h2 className="max-w-2xl font-serif text-4xl tracking-[-.035em]">Keep the right information together.</h2><Link href={`/en${REPAIR_SOLUTION_PATH}`} className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-orange-700">See the repair workflow <ArrowRight size={16} /></Link></div>
        <div className="mt-9 grid gap-5 md:grid-cols-2">
          {REPAIR_STARTING_POINT.objects.map((object) => <article key={object.key} className="rounded-2xl border border-black/10 bg-[#fbf8f1] p-6 sm:p-7"><h3 className="text-xl font-semibold">{object.label}</h3><p className="mt-3 text-sm leading-7 text-neutral-600">{object.purpose}</p><ul className="mt-5 flex flex-wrap gap-2" aria-label={`${object.label} fields`}>{object.fields.map((field) => <li key={field.key} className="rounded-lg border border-black/10 bg-white px-3 py-2 text-sm text-neutral-700">{field.label}</li>)}</ul></article>)}
        </div>
        <p className="mt-6 max-w-3xl text-sm leading-7 text-neutral-600">These are selected fields from the current official modules. A service site links to its customer; a work order links to the customer and site; each visit links to its work order and technician. Status changes and scheduling still use the authorized business actions.</p>
      </div>
    </section>
    <section className={sectionClass}>
      <div className="grid gap-8 lg:grid-cols-2">
        <div><h2 className="font-serif text-4xl tracking-[-.035em]">Choose the differences that matter.</h2><p className="mt-5 leading-8 text-neutral-600">Begin with the Pack&apos;s existing responsibilities. An owner may coordinate a small team; a separate dispatcher can take over that work as the team grows. Review actual membership and permissions before assigning responsibilities.</p><dl className="mt-5 space-y-4">{REPAIR_STARTING_POINT.roles.map((role) => <div key={role.key}><dt className="text-sm font-semibold">{role.label}</dt><dd className="mt-1 text-sm leading-7 text-neutral-600">{role.purpose}</dd></div>)}</dl><p className="mt-5 leading-8 text-neutral-600">Supported Workspace Extensions can add fields and adjust views. A company-specific field belongs in a managed extension so the official modules remain maintained. <a className="font-semibold text-orange-700 underline underline-offset-4" href={REPAIR_EVALUATION_LINKS.customization}>Read the customization boundary.</a></p></div>
        <div className="rounded-3xl border border-black/10 bg-white p-6 sm:p-8"><ShieldCheck size={24} className="text-orange-600" /><h3 className="mt-5 text-xl font-semibold">Review before applying</h3><ul className="mt-5 space-y-4 text-sm leading-7 text-neutral-600"><li>Identify the field or view you need and the installed module that owns it.</li><li>Ask the Agent to validate and preview a supported extension.</li><li>Authorize the change, then read it back in the workspace.</li><li>Keep lifecycle status, approval and scheduling changes inside the existing business commands.</li></ul></div>
      </div>
    </section>
    <section id="evaluation-brief" className="scroll-mt-24 border-t border-black/10 bg-white">
      <div className={sectionClass}>
        <h2 className="font-serif text-4xl tracking-[-.035em]">Give your Agent a concrete brief.</h2>
        <p className="mt-5 max-w-3xl leading-8 text-neutral-600">Choose who schedules the visit. Each brief includes the same test job and approval steps. Check your release for a compatible stdio MCP server before you begin.{" "}
          <Link href={`/en${REPAIR_GUIDE_PATH}`} className="font-semibold text-orange-700 underline underline-offset-4">Follow the AI setup guide</Link>.
        </p>
        <div className="mt-8 grid gap-5 md:grid-cols-2">
          {REPAIR_VARIANTS.map(variant => <article key={variant.label} id={`${variant.label}-brief`} className="scroll-mt-24 flex flex-col items-start rounded-2xl border border-black/10 bg-[#fbf8f1] p-6 sm:p-8">
            <h3 className="text-xl font-semibold">{variant.title}</h3>
            <p className="mb-6 mt-3 grow leading-7 text-neutral-700">{variant.brief}</p>
            <CopyRepairBrief label={variant.label} brief={variant.brief + "\n\n" + REPAIR_EVALUATION_BRIEF} />
          </article>)}
        </div>
        <h3 className="mt-8 font-semibold">Shared instructions</h3>
        <p className="mt-3 max-w-4xl whitespace-pre-wrap text-sm leading-7 text-neutral-700">{REPAIR_EVALUATION_BRIEF}</p>
        <p className="mt-5 max-w-4xl text-sm leading-7 text-neutral-600">The source interface adds <code>starter.plan</code> in v0.9.0. Check the tools in your actual bundle. <a className="font-semibold text-orange-700 underline underline-offset-4" href={REPAIR_EVALUATION_LINKS.agentUsage + "#repair-assembly-examples"}>Review the steps and limits</a>.</p>
        <details className="mt-7 rounded-2xl border border-black/10 p-5"><summary className="cursor-pointer font-semibold">Inspect the maintained source assets</summary><dl className="mt-5 grid gap-5 text-sm sm:grid-cols-2"><div><dt className="font-semibold">Template</dt><dd className="mt-2 break-words leading-7"><a className="text-orange-700 underline underline-offset-4" href={REPAIR_EVALUATION_LINKS.template}>{REPAIR_STARTING_POINT.templateName}</a><br /><code>{REPAIR_STARTING_POINT.templateId}@{REPAIR_STARTING_POINT.templateVersion}</code></dd></div><div><dt className="font-semibold">Pack</dt><dd className="mt-2 break-words leading-7"><a className="text-orange-700 underline underline-offset-4" href={REPAIR_EVALUATION_LINKS.pack}>{REPAIR_STARTING_POINT.packName}</a><br /><code>{REPAIR_STARTING_POINT.packId}@{REPAIR_STARTING_POINT.packVersion}</code></dd></div></dl><p className="mt-4 text-sm leading-7 text-neutral-600">This page summarizes the source catalog. Check the exact versions bundled in the selected release before relying on a field or operation.</p></details>
      </div>
    </section>
  </RepairEvaluationLayout>;
}
