"use client";

import { useParams } from "next/navigation";
import { ArrowUpRight, CalendarDays, FileText, Layers } from "lucide-react";
import { useI18n } from "@/i18n/locale-provider";
import { formatQuoteAmount, quoteCurrency } from "@/lib/money";
import { lifecycleStateLabel } from "@/lib/record-lifecycle";
import { Detail, Reference, styles } from "@/components/mobile/Reading";
import { label, workspaceApi } from "@/components/mobile/reading-data";

function validUntil(input: string, locale: string) {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(input);
  const date = new Date(day ? input + "T00:00:00" : input);
  if (!Number.isFinite(date.getTime())) return "—";
  return date.toLocaleDateString(locale,{year:"numeric",month:"short",day:"numeric"});
}

export default function Quote() {
  const {workspaceId:ws,quoteId:id} = useParams<{workspaceId:string;quoteId:string}>();
  const {t,locale} = useI18n();
  const zh = locale === "zh";
  return <Detail workspace={ws} object="quote" id={id} title={zh ? "报价单" : "Quote"} back="/quotes">
    {quote => {
      const code = quoteCurrency(quote.currency);
      const status = label(quote.status);
      const rev = label(quote.revision_number);
      const known = /^\d+$/.test(rev) && Number.isSafeInteger(Number(rev));
      return <>
        <section className={styles.card}>
          <div className={styles.top}><span>{label(quote.quote_number)}</span>
            {status && <span className={styles.badge} data-status={status}>{lifecycleStateLabel("quote",status,t)}</span>}
          </div>
          <h2>{label(quote.title,quote.name,zh ? "报价单" : "Quote")}</h2>
          <Reference workspace={ws} object="company" id={quote.company_id}>{company => <p>{label(company.name,"—")}</p>}</Reference>
          {!quote.company_id && <p>{label(quote.company_name,quote.customer_name)}</p>}
          <hr/>
          <p>{zh ? "报价合计" : "Total"} · {code ?? (zh ? "币种未知" : "Unknown currency")}</p>
          <strong className={styles.money}>{formatQuoteAmount(quote.grand_total,code,locale)}</strong>
        </section>
        <section className={styles.card}>
          <h2 className={styles.caption}>{zh ? "详情" : "Details"}</h2>
          <div className={styles.row}><Layers size={17}/><span>{zh ? "版本" : "Revision"} {known ? rev : "—"}</span></div>
          <div className={styles.row}><CalendarDays size={17}/><span>{zh ? "有效期至" : "Valid through"} {validUntil(label(quote.valid_until),locale)}</span></div>
        </section>
        {known && <a className={styles.action} href={workspaceApi(ws) + "/quotes/" + encodeURIComponent(id) + "/document?revision=" + rev}
          target="_blank" rel="noopener noreferrer">
          <FileText size={18}/>{zh ? "查看报价文档" : "View quote document"}<ArrowUpRight size={17}/>
        </a>}
      </>;
    }}
  </Detail>;
}
