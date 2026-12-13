"use client";

import { Suspense, useEffect, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import Link from "next/link";
import { ChevronRight, Search, X } from "lucide-react";
import { useI18n } from "@/i18n/locale-provider";
import { formatQuoteAmount, quoteCurrency } from "@/lib/money";
import { lifecycleStateLabel } from "@/lib/record-lifecycle";
import { Header, Notice, Paging, markPosition, styles, useRead, useRestorePosition } from "./Reading";
import { checkPage, label, mobilePath, pageQuery, pageSize, recordsUrl, type Row } from "./reading-data";

function setList(search: string, page: number) {
  const url = new URL(window.location.href);
  if (search) url.searchParams.set("q",search);
  else url.searchParams.delete("q");
  if (page > 1) url.searchParams.set("page",String(page));
  else url.searchParams.delete("page");
  window.history.replaceState(null,"",url);
  window.scrollTo(0,0);
}

function DirectoryContent({quote}: {quote:boolean}) {
  const {workspaceId:ws} = useParams<{workspaceId:string}>();
  const {t,locale} = useI18n();
  const zh = locale === "zh";
  const params = useSearchParams();
  const query = params.get("q") ?? "";
  const number = Number(params.get("page"));
  const page = Number.isInteger(number) && number >= 1 && number < 1_000_000 ? number : 1;
  const [term,setTerm] = useState(query);
  useEffect(() => { setTerm(query); },[query]);
  useEffect(() => {
    if (term === query) return;
    const timer = setTimeout(() => setList(term,1),300);
    return () => clearTimeout(timer);
  },[term,query]);

  const {value,retry} = useRead<Row[]>(recordsUrl(ws,quote ? "quote" : "company") + pageQuery(page,query), checkPage);
  useRestorePosition(value.type === "loaded");
  const title = quote ? (zh ? "报价" : "Quotes") : (zh ? "客户" : "Customers");
  const placeholder = zh ? "搜索" + title : "Search " + title.toLowerCase();
  return <div className={styles.page}>
    <Header title={title} refresh={retry} busy={value.type === "loading"}/>
    <div className={styles.search}>
      <Search size={18} aria-hidden/>
      <input type="search" value={term} onChange={event => setTerm(event.target.value)}
        placeholder={placeholder} aria-label={placeholder}/>
      {term && <button aria-label={zh ? "清空搜索" : "Clear search"} onClick={() => setTerm("")}><X size={18}/></button>}
    </div>
    {term !== query || value.type !== "loaded" ? <Notice status={term !== query ? "loading" : value.type} retry={retry}/> : <>
      {value.data.length === 0 && <Notice>{query ? (zh ? "没有匹配的记录" : "No matching records") : (zh ? "没有可见记录" : "No visible records")}</Notice>}
      {value.data.slice(0,pageSize).map(row => {
        const code = quoteCurrency(row.currency);
        const status = label(row.status);
        const subtitle = quote ? label(row.company_name,row.customer_name) : label(row.address,row.city,row.phone,row.email);
        return <Link key={row.id} className={styles.card} onClick={markPosition}
          href={mobilePath(ws) + (quote ? "/quotes/" : "/customers/") + encodeURIComponent(row.id)}>
          {quote && <div className={styles.top}>
            <span>{label(row.quote_number)}</span>
            {status && <span className={styles.badge} data-status={status}>{lifecycleStateLabel("quote",status,t)}</span>}
          </div>}
          <h2>{label(row.title,row.name,row.quote_number,"—")}</h2>
          {quote && subtitle && <p>{subtitle}</p>}
          <div className={styles.row}>
            <span>{quote ? <strong>{code} {formatQuoteAmount(row.grand_total,code,locale)}</strong> : subtitle}</span>
            <ChevronRight size={18} aria-hidden/>
          </div>
        </Link>;
      })}
      <Paging page={page} more={value.data.length>pageSize} change={n => setList(query,n)}/>
    </>}
  </div>;
}

export function Directory({quote = false}: {quote?: boolean}) {
  return <Suspense fallback={<Notice status="loading"/>}><DirectoryContent quote={quote}/></Suspense>;
}
