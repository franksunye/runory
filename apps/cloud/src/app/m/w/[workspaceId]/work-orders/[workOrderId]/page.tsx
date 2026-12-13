"use client";

import { useParams } from "next/navigation";
import Link from "next/link";
import { CalendarDays, ChevronRight, MapPin, Wrench, User } from "lucide-react";
import { useI18n } from "@/i18n/locale-provider";
import { configuredExtensionFields } from "@/lib/configured-extension-fields";
import { FieldDisplay } from "@/components/fields";
import { useFields, useViews } from "@/lib/api-hooks";
import { recordStatusPresentation } from "@/lib/record-lifecycle";
import { formatOperationalDate } from "@/lib/operational-display";
import { Associated, ContactLinks, Detail, Reference, styles } from "@/components/mobile/Reading";
import { label, mobilePath } from "@/components/mobile/reading-data";

export default function WorkOrder() {
  const {workspaceId: ws,workOrderId:id} = useParams<{workspaceId:string;workOrderId:string}>();
  const {locale,t} = useI18n();
  const zh = locale === "zh";
  const {data} = useFields(ws,"work_order");
  const {data:views} = useViews(ws,"work_order");
  const extensions = configuredExtensionFields(data?.fields,views?.find(view => view.viewKey === "work_order_form"));
  return <Detail workspace={ws} object="work_order" id={id} title={zh ? "工单" : "Work order"} back="/schedule">
    {work => {
      const status = label(work.status);
      const priority = label(work.priority);
      const priorities: Record<string,string> = {low:"低",normal:"普通",medium:"中",high:"高",urgent:"紧急"};
      const contact = label(work.company_id,work.contact_id,work.service_site_id,work.company_name,work.customer_name,work.contact_name,work.address,work.site_name,work.service_site_name);
      const date = label(work.scheduled_start,work.requested_at,work.sla_due_at);
      return <>
        <section className={styles.card}>
          <div className={styles.top}>{label(work.work_order_number)}
            <span className={styles.badge} data-status={status}>{status ? recordStatusPresentation("work_order",data?.lifecycle,status,t).label : "—"}</span>
          </div>
          <h2>{label(work.title,work.name,work.work_order_number,"—")}</h2>
          {label(work.description) && <p>{label(work.description)}</p>}
          {label(work.priority) && <p>{zh ? "优先级" : "Priority"} · {zh ? priorities[priority] ?? priority : priority.charAt(0).toUpperCase() + priority.slice(1)}</p>}
          {date && <div className={styles.row}><CalendarDays size={17}/><span>
            {work.scheduled_start ? (zh ? "排期" : "Scheduled") : work.requested_at ? (zh ? "申请时间" : "Requested") : (zh ? "截止时间" : "Due")} · {formatOperationalDate(date,locale)}
          </span></div>}
          <Reference workspace={ws} object="technician" id={work.assigned_to || work.technician_id}>{tech =>
            <div className={styles.row}><User size={17}/><span>{label(tech.name,tech.full_name,"—")}</span></div>}
          </Reference>
          {!work.assigned_to && !work.technician_id && label(work.technician_name) && <p>{label(work.technician_name)}</p>}
          {!!extensions.length && <dl>{extensions.map(field => {
            const display = work[field.fieldKey + "_display"];
            return <div key={field.fieldKey} className="mt-3 border-t border-slate-100 pt-3">
              <dt className="mb-1 text-xs font-medium text-slate-500">{field.label}</dt>
              <dd className="whitespace-pre-wrap"><FieldDisplay field={field} value={work[field.fieldKey]}
                displayValue={typeof display === "string" ? display : undefined} locale={locale}/></dd>
            </div>;
          })}</dl>}
        </section>
        <section className={styles.card}>
          <h2 className={styles.caption}>{zh ? "客户与服务地点" : "Customer & site"}</h2>
          {!contact && <p>{zh ? "未关联客户或地点" : "No customer or site linked"}</p>}
          <Reference workspace={ws} object="company" id={work.company_id}>{company => <h3>{label(company.name,"—")}</h3>}</Reference>
          {!work.company_id && <h3>{label(work.company_name,work.customer_name)}</h3>}
          <Reference workspace={ws} object="service_site" id={work.service_site_id}>{site =>
            <div className={styles.row}><MapPin size={17}/><span>{[label(site.name),label(site.address,site.street_address),label(site.city)].filter(Boolean).join(" · ") || "—"}</span></div>}
          </Reference>
          {!work.service_site_id && <p>{[label(work.site_name,work.service_site_name),label(work.address)].filter(Boolean).join(" · ")}</p>}
          <Reference workspace={ws} object="contact" id={work.contact_id}>{person => <>
            <div className={styles.row}><User size={17}/><span>{label(person.name,person.full_name,"—")}</span></div>
            <ContactLinks record={person}/>
          </>}</Reference>
          {!work.contact_id && <p>{label(work.contact_name)}</p>}
        </section>
        {(work.asset_id || work.asset_name) ? <section className={styles.card}>
          <h2 className={styles.caption}>{zh ? "设备" : "Asset"}</h2>
          <Reference workspace={ws} object="asset" id={work.asset_id}>{asset =>
            <div className={styles.row}><Wrench size={17}/><span>{label(asset.name,asset.asset_number,"—")}</span></div>}
          </Reference>
          {!work.asset_id && label(work.asset_name)}
        </section> : null}
        <Associated workspace={ws} object="service_visit" title={zh ? "上门服务" : "Visits"} relation={["work_order_id",id]} empty={zh ? "暂无可见上门记录" : "No visible visits"}>
          {visit => <Link className={styles.row} href={mobilePath(ws) + "/visits/" + encodeURIComponent(visit.id)}>
            <CalendarDays size={17}/><span>{label(visit.title,visit.name,zh ? "上门服务" : "Visit")}<br/>{formatOperationalDate(label(visit.scheduled_start),locale)}</span><ChevronRight size={18}/>
          </Link>}
        </Associated>
        <Associated workspace={ws} object="service_report" title={zh ? "服务报告" : "Service reports"} relation={["work_order_id",id]} empty={zh ? "暂无可见服务报告" : "No visible reports"}>
          {report => <><h3>{label(report.summary,report.resolution,report.title,"—")}</h3><p>{formatOperationalDate(label(report.completed_at),locale)}</p></>}
        </Associated>
      </>;
    }}
  </Detail>;
}
