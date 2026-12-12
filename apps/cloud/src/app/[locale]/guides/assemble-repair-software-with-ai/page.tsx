import Link from "next/link";
import { ArrowRight, ClipboardCheck } from "lucide-react";
import { RepairEvaluationLayout } from "@/components/marketing/repair-evaluation-page";
import { createMarketingMetadata } from "@/lib/marketing-metadata";
import {
  REPAIR_EVALUATION_LINKS as links, REPAIR_GUIDE_PATH, REPAIR_SOLUTION_PATH,
  REPAIR_STARTING_POINT as starter, REPAIR_TEMPLATE_PATH, REPAIR_VARIANTS,
} from "@/lib/repair-workflow-content";

const guide = {
  title: "How to set up a repair workflow with your AI Agent",
  description: "Use Runory’s Field Service template to plan a repair, link an owner or field technician and verify one appointment. Includes a dispatcher handoff and MCP checks.",
  path: REPAIR_GUIDE_PATH,
};

export const generateMetadata = createMarketingMetadata({ ...guide, type: "article" });

const width = "mx-auto max-w-6xl px-5 py-12 sm:px-8 sm:py-16";
const heading = "font-serif text-3xl tracking-[-.035em] sm:text-4xl";
const link = "font-semibold text-orange-700 underline underline-offset-4";

export default function RepairAssemblyGuide() {
  return <RepairEvaluationLayout {...guide} section="AI setup guide">
    <article className="[overflow-wrap:anywhere] [&_code]:text-[.9em] [&_code]:text-neutral-950">
      <header className={`${width} grid items-center gap-10 lg:grid-cols-[1.4fr_1fr]`}>
        <div>
          <p className="text-sm font-semibold uppercase tracking-[.18em] text-orange-700">Field service · Setup guide</p>
          <h1 className="mt-5 font-serif text-5xl leading-[1.05] tracking-[-.045em] sm:text-6xl">{guide.title}</h1>
          <p className="mt-6 text-lg leading-8 text-neutral-700">
            Start with a kitchen sink leak. Ask your Agent to show you the proposed setup, decide who will take the job and check that the appointment actually holds a place on the calendar.
          </p>
          <Link href={`/en${REPAIR_TEMPLATE_PATH}#evaluation-brief`} className="mt-7 inline-flex min-h-12 items-center gap-2 rounded-full bg-neutral-950 px-6 py-3 font-semibold text-white">
            Choose an Agent brief <ArrowRight size={18} aria-hidden="true" />
          </Link>
        </div>
        <aside className="rounded-3xl border border-black/10 bg-white p-6 sm:p-8">
          <h2 className="flex items-center gap-3 font-semibold"><ClipboardCheck size={21} className="text-orange-700" aria-hidden="true" />Sample request · synthetic data</h2>
          <blockquote className="mt-5 font-serif text-2xl leading-8">“There’s a leak under the kitchen sink at 2 Test Street. Can someone come between 10 and 11? Use the side entrance.”</blockquote>
          <p className="mt-5 border-t border-black/10 pt-4 text-sm leading-6 text-neutral-600">
            Ask Pat to confirm the date and time zone. In this example the team agrees on March 19, 2030, from 10:00 to 11:00 UTC.
          </p>
        </aside>
      </header>

      <section className="border-y border-black/10 bg-white">
        <div className={`${width} grid gap-7 lg:grid-cols-[1fr_2fr]`}>
          <h2 className={heading}>1. Review the plan with the owner</h2>
          <div className="space-y-5 leading-7 text-neutral-700">
            <p>
              Use a private test workspace and a client that can run the Runory MCP server over stdio. This walkthrough follows the <strong>v0.9.0 source interface</strong>.
              Check the <a href={links.releases} className={link}>selected release</a>, workspace ID and actual tool schemas against the <a href={links.agentUsage + "#repair-assembly-examples"} className={link}>MCP examples</a>. Stop if a tool or permission is missing.
            </p>
            <p>
              With workspace admin access and a scoped key, start with <code>workspace:read</code>. Ask for <code>starter.plan</code> and <code>starter.readiness</code>.
              A new workspace may have an empty <code>pack.list</code>. Check the starter plan for versions, permissions, the completion form and technician links before approving any change. Keep credentials out of the brief.
            </p>
            <div className="rounded-2xl border border-black/10 bg-[#fbf8f1] p-5">
              <h3 className="font-semibold text-neutral-950">What a clean workspace should show</h3>
              <ul className="mt-3 space-y-2 text-sm">
                <li>Template · <a className={link} href={links.template}>{starter.templateId}@{starter.templateVersion}</a></li>
                <li>Pack · <a className={link} href={links.pack}>{starter.packId}@{starter.packVersion}</a></li>
                <li>11 modules in dependency order. The Service Visit depends on the Work Order and Technician. Check each row for installation or reuse.</li>
              </ul>
            </div>
            <p>
              Resolve any blockers and preview again. Once the owner approves, <code>starter.apply</code> takes the reviewed template ID and version.
              It also requires <code>extensions:manage</code>. It adds no demo jobs or members. Check the installed actions with <code>workspace.capabilities</code>.
            </p>
          </div>
        </div>
      </section>

      <section className={width}>
        <h2 className={heading}>2. Choose who takes the job</h2>
        <p className="mt-5 max-w-3xl leading-7 text-neutral-700">
          Reuse the correct technician link. To link an existing profile, use <code>technician.configure_dispatch</code> with its ID and current version.
          Only use <code>technician.create_dispatchable</code> if the profile is missing. Both require owner approval, <code>records:write</code> and the corresponding business permission.
        </p>
        <div className="mt-7 grid gap-5 md:grid-cols-2">
          {REPAIR_VARIANTS.map(variant => <div key={variant.label} className="flex flex-col items-start rounded-2xl border border-black/10 bg-white p-6 sm:p-8">
            <h3 className="text-xl font-semibold">{variant.title}</h3>
            <div className="mt-4 grow space-y-4 leading-7 text-neutral-700">
              {variant.label === "owner" ? <>
                <p>Use the owner’s authorized key. Omit <code>userId</code> to link the key owner. Check that the technician and active scheduling resource both belong to that person.</p>
                <p>The owner can handle the visit without inviting a colleague. Keep the agreed time and job details with the same work order.</p>
              </> : <>
                <p>Have the owner verify the existing Dispatcher and Field Technician groups and members. Link the field member’s explicit <code>userId</code>. The dispatcher schedules in their own session.</p>
                <p>For this visit, put “Use side entrance” in a job-specific Access notes field. Keep permanent site instructions on the service site. Never include access codes.</p>
              </>}
            </div>
            <Link href={`/en${REPAIR_TEMPLATE_PATH}#${variant.label}-brief`} className="mt-5 inline-flex min-h-11 items-center gap-2 font-semibold text-orange-700">
              Get the {variant.label} brief <ArrowRight size={16} aria-hidden="true" />
            </Link>
          </div>)}
        </div>
        <details className="mt-5 rounded-2xl border border-black/10 bg-white px-6 py-5">
          <summary className="cursor-pointer font-semibold">Optional dispatcher setup · Add Access notes to the work order</summary>
          <div className="mt-4 max-w-3xl space-y-4 leading-7 text-neutral-700">
            <p>
              Inspect <code>work_order</code> for an existing <code>access_notes</code> field. If missing, propose a text field as a Workspace Extension
              on <code>runory.work-order</code> at <code>work_order.form.basic_fields.after</code>. Keep reserved fields such as <code>status</code> unchanged.
            </p>
            <p>
              Validate the <a className={link} href={links.agentUsage + "#dispatcher-schedules-a-field-technician"}>example field plan</a> with <code>extension.plan</code>.
              Confirm that <code>extension.preview</code> includes <code>work_order_form</code> and show the owner the changes. After approval, send that same plan to <code>extension.apply</code> and check the field with <code>object.inspect</code>.
            </p>
          </div>
        </details>
      </section>

      <section className="border-y border-black/10 bg-white">
        <div className={`${width} grid gap-7 lg:grid-cols-[1fr_2fr]`}>
          <h2 className={heading}>3. Book one visit and check the reservation</h2>
          <div className="space-y-5 leading-7 text-neutral-700">
            <p>
              Check <code>starter.readiness</code> again. With authorized record access, find or create the sample customer, Pat’s contact and the service site.
              Set <code>company_id</code>, <code>contact_id</code> and <code>service_site_id</code> on one work order titled “Kitchen sink leak”. Check the permitted actions with <code>record.commands</code>.
            </p>
            <p>
              The owner’s authorized Agent or the dispatcher takes the next two actions. Use <code>work_order.triage</code> with the current work order version from <code>record.get</code>.
              For <code>work_order.create_visit</code>, use the new version, the technician record ID and the agreed start and end with time zone.
            </p>
            <p>
              Check the work order, linked visit and reservation IDs. A <code>scheduled</code> visit can still have a <code>tentative</code> reservation.
              Only report a booking when the correct technician has one <code>confirmed</code> reservation for that time with no conflict. Ask a person to resolve uncertainty.
            </p>
            <p>
              For a team handoff, compare the dispatcher’s desktop view with the assigned technician’s mobile view. Both people should see the same visit and the job-specific notes if configured.
            </p>
            <p>
              If a response is lost, retry the same command with identical inputs and the same idempotency key. If the action succeeded but verification failed, inspect the existing job and calendar.
              For a version conflict, read the latest state before deciding again.
            </p>
          </div>
        </div>
      </section>

      <section className={width}>
        <h2 className={heading}>What the two workspace tests showed</h2>
        <div className="mt-5 max-w-3xl space-y-4 leading-7 text-neutral-700">
          <p>
            In local SQLite tests, the owner path reached a confirmed reservation through stdio MCP and HTTP. In a separate workspace, the dispatcher booked the visit.
            The field technician could read the assigned work and notes after dispatch and could not dispatch another visit.
          </p>
          <p>
            These automated checks used synthetic data. Independent Agent clients, hosted activation and real-device behavior still need separate verification.
            People remain responsible for field work, evidence and review.
          </p>
          <div className="flex flex-wrap gap-x-6 gap-y-3">
            <a className={link} href={links.assemblyEvidence}>Inspect the tests at c8cbd6c</a>
            <Link className={link} href={`/en${REPAIR_SOLUTION_PATH}`}>See the repair workflow</Link>
          </div>
        </div>
      </section>
    </article>
  </RepairEvaluationLayout>;
}
