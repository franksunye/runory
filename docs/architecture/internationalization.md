# Internationalization Architecture

| Metadata | Value |
| --- | --- |
| Status | `active` |
| Topic | `architecture` |
| Applies to | Cloud v0.1+ and current public URL routes |
| Owner | Engineering |
| Last reviewed | 2026-12-12 |
| Supersedes | The v0.1 unprefixed public canonical URL decision |
| Superseded by | — |

## Decision

Runory is internationalized from the first Cloud release.

- Default locale: English (`en`).
- First additional locale: Simplified Chinese (`zh`).
- Locale preference is stored in the `runory_locale` cookie and shared across public and authenticated surfaces.
- Unknown, missing, or unsupported locale values always fall back to English.
- The URL selects the marketing content locale during static rendering. The current root HTML shell begins with `lang="en"`; LocaleProvider updates it to `en` or `zh-CN` on the client. Full server-rendered root-language alignment remains an explicit follow-up. Switching language updates the cookie, document language, and current route.

Public marketing pages use `/en` and `/zh` URL prefixes. Unprefixed marketing URLs redirect according to the locale cookie or Accept-Language header, with English as the default. Each translated public page has its own locale-prefixed canonical and reciprocal `en` / `zh-CN` language alternates; `x-default` points to the English page. The sitemap includes the supported translations. English-only page variants canonicalize to English and do not advertise an untranslated /zh variant; the current exception is `/solutions/waterproofing-repair`. The shared public-origin configuration is defined in the [Website GTM Strategy](../marketing/website-gtm-strategy.md). Locale selection must not be encoded in API paths.

## Code Ownership

Internationalization infrastructure lives in `apps/cloud/src/i18n`:

```text
config.ts           locale types, default, validation, cookie name
messages.ts         typed English source messages and Chinese translations
locale-provider.tsx client context, translator, preference switch
```

English is the source locale and defines the complete `MessageKey` type. Every additional locale must satisfy the same key contract at compile time. Components consume `useI18n()` and must not branch directly on browser language or maintain their own language state.

## Product Rules

1. New user-facing UI must not hard-code prose in components.
2. Stable identifiers, API error codes, role codes, object keys, status values, and database enums remain locale-neutral English codes.
3. APIs return structured codes and interpolation data. Clients translate the presentation; servers do not infer language from email or tenant data.
4. User-authored content is never machine-translated implicitly.
5. Dates, numbers, currency, plural forms, and relative time must use locale-aware `Intl` APIs.
6. Layout must tolerate at least 30% text expansion and both desktop and mobile breakpoints.
7. English and Chinese acceptance tests cover missing keys, locale persistence, `<html lang>`, navigation, forms, and critical errors.

## Module, Pack, And Template Contracts

Catalog artifacts must separate stable keys from localized presentation:

```json
{
  "id": "runory.customer",
  "name": {
    "en": "Customers",
    "zh": "Customers"
  },
  "description": {
    "en": "Manage customer organizations and relationships.",
    "zh": "Manage customer organizations and relationships."
  }
}
```

English is required for every published artifact. Chinese is required for Runory-official artifacts in v0.1. The runtime falls back field-by-field to English. Database table names, object keys, field keys, permission names, and migration SQL are never localized.

Templates may localize navigation labels, dashboard titles, terminology, empty states, and onboarding copy. They may not change the underlying capability identity.

## Delivery Sequence

### Implemented foundation

- Typed `en` and `zh` locale resources.
- English default and persisted language switch.
- URL-selected marketing locale and client-side document-language synchronization; see the remaining root HTML language limit above.
- Full public website translation for Home, Pricing, Open Source, Header, and Footer.

### v0.1 completion

- Migrate Login, Dashboard, Workspace shell, CRM Lite, Admin, Agent operations, and shared form/table components.
- Add localized API error-code mapping; retain raw request IDs for support.
- Extend Module/Pack/Template schemas with localized name and description contracts.
- Add locale tests and a missing-key CI check.

### Later

- User profile locale synchronized across devices, with Cookie as anonymous fallback.
- Locale-aware email templates and notification delivery.
- Complete translation ownership and server-rendered root HTML language alignment. Public URL prefixes, language alternates, and localized sitemap are already part of the current route contract.
- Additional locales only after translation ownership and release QA are defined.

### v0.4 public launch

Runory `v0.4` uses English-first launch readiness as a release gate. English must be complete across public website, onboarding, workspace, pack install, workbench, Agent operations, errors, and documentation. Chinese remains supported, but public launch readiness is judged primarily against English self-service usage.

See [../product/v0.4-public-free-launch-plan.md](../product/v0.4-public-free-launch-plan.md).

## Acceptance Gate

Cloud v0.1 is not internationalization-complete until a new user can switch between English and Chinese and complete sign-in, workspace entry, CRM Lite navigation, core CRUD, Module installation, and audit inspection without mixed-language blocking UI. English must remain fully usable when Chinese translations are incomplete.
