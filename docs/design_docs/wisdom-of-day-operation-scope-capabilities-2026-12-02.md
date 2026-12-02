# Wisdom of Day Operation and Scope Capabilities

Access Profile reference | 02 December 2026

Forked from [word-of-day-operation-scope-capabilities-2026-11-25.md](word-of-day-operation-scope-capabilities-2026-11-25.md) for **SCHOOL_WISDOM_OF_THE_DAY** (section id **445589**).

## Agent usage

Consult this document when:

- Implementing or changing `SCHOOL_WISDOM_OF_THE_DAY` access checks
- Wiring route gates, UI capability flags, or public/school dashboard Wisdom of Day integration
- Deciding which operation (READ, READ_ALL, CREATE, UPDATE, RESOLVE, DELETE, CONFIGURE) gates each action

**Critical rules:**

1. **APPROVE** maps to platform operation **RESOLVE** (same pattern as Word of Day).
2. Bypass admins follow the same Family A / Family B rules as Word of Day via `wisdomOfDayOperationPolicyService`.
3. All actions are within the **active organization** only.
4. Daily public/school display picks **`approved`** quotes only.

## Section surfaces

| Page | Route |
| --- | --- |
| List / form | `/school/wisdom-of-day` |
| Public page | `/wisdom-of-the-day` |
| School settings panel | **Wisdom of Day** (`/school/settings#wisdom-of-day`) |
| Upload template key | `school.wisdomOfDay` |

## Quote payload

Entries store `quoteText`, optional `attributionName`, `sourceTitle`, `sourceUrl`, `sourceCitation`, `contextNote`, plus media fields inherited from the Word of Day workflow.

## AI autofill

- Service key: `school.wisdom_of_day_autofill`
- Form consumer: `wisdom_of_day.form`
- Seed: `packages/school/scripts/maintenance/ai-service-definition-seeds/school.wisdom_of_day_autofill.json`
- Sync: `node packages/school/scripts/maintenance/sync-wisdom-of-day-ai-service-definition.js`
- Uses optional Gemini Google Search grounding; citations are stored on token usage `outputPayload.groundingCitations`.

## Seeding

```text
node packages/school/scripts/maintenance/seedSchoolWisdomOfDaySection.js
```

`HOME_URL` = `/school/wisdom-of-day`, `SECTION_ID` = `445589`.