"use client";

import { useParams } from "next/navigation";
import { MapPin } from "lucide-react";
import { useI18n } from "@/i18n/locale-provider";
import { Associated, ContactLinks, Detail, styles } from "@/components/mobile/Reading";
import { label } from "@/components/mobile/reading-data";

export default function Customer() {
  const {workspaceId:ws,companyId:id} = useParams<{workspaceId:string;companyId:string}>();
  const zh = useI18n().locale === "zh";
  return <Detail workspace={ws} object="company" id={id} title={zh ? "客户" : "Customer"} back="/customers">
    {company => <>
      <section className={styles.card}>
        <h2>{label(company.name,"—")}</h2>
        {label(company.address,company.city) && <p>{label(company.address,company.city)}</p>}
        <ContactLinks record={company}/>
      </section>
      <Associated workspace={ws} object="contact" title={zh ? "联系人" : "Contacts"} relation={["primary_company_id",id]} empty={zh ? "暂无可见联系人" : "No visible contacts"}>
        {contact => <><h3>{label(contact.name,contact.full_name,"—")}</h3>
          {label(contact.title) && <p>{label(contact.title)}</p>}
          <ContactLinks record={contact}/></>}
      </Associated>
      <Associated workspace={ws} object="service_site" title={zh ? "服务地点" : "Service sites"} relation={["company_id",id]} empty={zh ? "暂无可见服务地点" : "No visible sites"}>
        {site => <><h3>{label(site.name,"—")}</h3>
          <div className={styles.row}><MapPin size={17}/><span>{label(site.address,site.street_address,site.city,"—")}</span></div>
        </>}
      </Associated>
    </>}
  </Detail>;
}
