import { SUPPORTED_LOCALES, type Locale } from "@/i18n/config";

// Existing, publicly readable pages only. Login, customer access, workspaces,
// mobile tasks and the protected Demo are deliberately absent.
export const PUBLIC_MARKETING_PATHS = [
  "", "/product", "/solutions", "/solutions/home-services", "/solutions/hvac",
  "/solutions/waterproofing", "/solutions/waterproofing-repair", "/voice", "/agent",
  "/platform", "/pricing", "/pilot", "/resources",
  "/resources/vibe-coding-to-governed-business-systems", "/resources/agent-token-efficiency",
  "/resources/governed-agent-runtime", "/resources/runory-agent-architecture",
  "/resources/claude-code-vs-runory", "/resources/enterprise-ai-system-of-record",
  "/resources/configuration-before-code", "/resources/ai-software-productionization-gap",
  "/resources/agent-native-field-service", "/resources/voice-intake-to-work-order",
  "/resources/focused-fsm-pilot", "/resources/external-agents-for-sme-software",
  "/resources/crm-sales-fsm-operating-loop", "/resources/fsm-pilot-in-1-2-weeks",
  "/docs", "/packs", "/open-source", "/security",
] as const;

export function publicPageLocales(path: string): readonly Locale[] {
  // This existing page has English body copy in both URL variants. Do not
  // advertise the duplicate /zh route as a Chinese translation.
  return path === "/solutions/waterproofing-repair" ? ["en"] : SUPPORTED_LOCALES;
}
