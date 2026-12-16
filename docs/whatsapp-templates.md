# WhatsApp templates for Meta approval

Submit through WASL / Meta with **Category: Utility**, **Language: English**. `{{n}}` are variables. Rules followed: no variable at
the start or end of the body, no two variables next to each other, and HQ never sends line breaks inside a variable value.
Buttons are **URL buttons** with a dynamic suffix: `https://hq.odysense.com/go/{{1}}` (example value `abc123`).
After approval, the names go into env vars `WASL_TEMPLATE_*`.

## hq_morning_brief (button: "Open report")

```
Good morning {{1}}, here is today's Odysense HQ brief.

Approvals waiting: {{2}}
Yesterday: {{3}}
Today's focus: {{4}}
Risks: {{5}}

Open HQ to read the full report.
```
Examples: `Faraz` · `3 items` · `2 new leads, 1 article published` · `Follow up with 2 restaurant leads` · `None`

## hq_approval_request (button: "Review")

```
Approval needed from the {{1}}: {{2}}

Risk level: {{3}}. Approval code: {{4}}

Reply APPROVE or REJECT followed by the code, or open HQ to see the details.
```
Examples: `Website Manager agent` · `Publish new article on Shopify in Qatar` · `Low` · `K7Q2`

## hq_urgent_alert (button: "Open HQ")

```
Urgent alert from Odysense HQ: {{1}}

Impact: {{2}}
Suggested action: {{3}}

Reply STOP ALL to pause every agent, or open HQ for details.
```
Examples: `Contact form is failing` · `New leads may be lost` · `Check the email settings in Vercel`

## hq_weekly_report (button: "Open report")

```
Your Odysense HQ weekly report for {{1}} is ready.

New leads: {{2}}
Pipeline: {{3}}
Website: {{4}}
AI spend: {{5}}

Open HQ for the full report.
```
Examples: `14 to 20 December` · `9` · `QAR 48,000 across 5 deals` · `2 articles live, no errors` · `USD 31 of 150`

## hq_update_waiting (no button)

```
Hi {{1}}, Odysense HQ has {{2}} waiting for you. Reply to this message to continue here.
```
Examples: `Faraz` · `2 updates`

Emails are never approved over WhatsApp: the approval request for an email links to HQ, where the owner presses Send.
