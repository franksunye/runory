"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft, Building2, FileText } from "lucide-react";
import { useI18n } from "@/i18n/locale-provider";
import styles from "./mobile-field-record.module.css";

export function MobileFieldRecordFrame({ backHref, backLabel, children }: {
  backHref: string;
  backLabel?: string;
  children: ReactNode;
}) {
  const { locale } = useI18n();
  return (
    <div className={styles.page}>
      <header className={`sticky ${styles.header}`}>
        <Link href={backHref} className={styles.back}>
          <ArrowLeft size={18} aria-hidden />
          <span>{backLabel ?? (locale === "zh" ? "上门" : "Visit")}</span>
        </Link>
        <span className={styles.headerTitle}>{locale === "zh" ? "现场记录" : "Field record"}</span>
        <span className={styles.glyph}><FileText size={18} aria-hidden /></span>
      </header>
      {children}
    </div>
  );
}

export function FieldRecordContext({ formName, visitTitle, customerName, siteName, children }: {
  formName: string;
  visitTitle?: string;
  customerName?: string;
  siteName?: string;
  children?: ReactNode;
}) {
  return (
    <section className={styles.context} aria-label={formName}>
      <h1 className={styles.title}>{formName}</h1>
      {visitTitle && <p className={styles.visit}>{visitTitle}</p>}
      {(customerName || siteName) && (
        <div className={styles.customer}>
          <span className={styles.customerGlyph}><Building2 size={18} aria-hidden /></span>
          <div>
            <p className={styles.customerName}>{customerName || siteName}</p>
            {customerName && siteName && <p className={styles.siteName}>{siteName}</p>}
          </div>
        </div>
      )}
      {children}
    </section>
  );
}
