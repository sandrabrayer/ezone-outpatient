# One client ID for the Dashboard and Outpatient (2026-12-26)

**Why.** A person who moved from hospitalization to Outpatient was one person in the Dashboard and another here. The two
apps matched them by phone, which fails when a number changes or a family shares one.

**What.** Three columns, appended last to `Leads`, `Clients` and `Clients-removed` (`DASHBOARD_ID_COLUMNS`):
| Column | Meaning |
|---|---|
| `dashboardPatientId` | the Dashboard stay the referral came from |
| `dashboardPersonId` | the person: the same on every stay and on every Outpatient record |
| `dashboardLeadId` | the Dashboard lead, for a referral of someone never hospitalized |

- `createLead` accepts them (optional). A repeat of the same referral returns the lead it already made
  (`already: true`); a later stay, or a referral after «לא רלוונטי», is a new one. A malformed id is stored blank.
- `saveAll`: the server owns them. A browser can neither change nor blank them; a new client takes its lead's; a removed
  and restored client keeps them.
- `receiveHospitalizationCredit` accepts `dashboardPatientId`, `dashboardPersonId` and `outpatientIds`, and matches by
  those first. The phone is used only when they name nobody, and never for a client known to be somebody else.
- «מסלול המשך» links a patient by the id, then by phone. Milestone task keys do not change.

**Compatibility.** A caller that sends no ids gets the old behaviour, so this ships before the Dashboard side. Existing
rows are not touched; their ids stay blank. `לידים שהוסרו` is unchanged. No new secret or variable.

**Release.** Node (SW v65), then the Apps Script deploy. **Rollback.** Revert the PR; the columns may stay, nothing else reads them.

**Tests.** `test/one-client-id.test.js` (9).
