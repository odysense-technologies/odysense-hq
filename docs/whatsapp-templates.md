# WhatsApp templates for Meta approval

Submit through WASL / Meta with **Category: Utility**, **Language: English**. `{{n}}` are variables. Rules followed: no variable at
the start or end of the body, no two variables next to each other, and HQ never sends line breaks inside a variable value.
After approval, the names go into env vars `WASL_TEMPLATE_*`. HQ sends from the WASL default number (+974 7205 2383).

## The button variable

**The button's `{{1}}` is separate from the body's `{{1}}`.** In a WhatsApp template, each part (header, body, each button) numbers
its own variables from 1. So the body's `{{1}}` is the name, and the button's `{{1}}` is only the end of the link.

In Meta's template editor:
1. Buttons → **Add button** → **Visit website**.
2. Button text: as listed per template below.
3. URL type: **Dynamic**.
4. URL: `https://hq.odysense.com/go/{{1}}`
5. Sample: `https://hq.odysense.com/go/r-20261216` (Meta asks for a full example URL).

HQ fills the link with a short code such as `r-20261216` (a report), `a-K7Q2` (an approval) or `t-142` (a task). The `/go/` page
only opens after you log in, so the code reveals nothing on its own. When sending, HQ passes the button value to WASL as a separate
component, for example:

```json
{ "type": "button", "sub_type": "url", "index": "0", "parameters": [ { "type": "text", "text": "a-K7Q2" } ] }
```

(The WASL docs list a "Button (URL)" component; HQ will confirm its exact shape when Phase 2 is built.)

## hq_morning_brief (button: "Open report")

```
Good morning {{1}}, here is today's Odysense HQ brief.

Approvals waiting: {{2}}
Yesterday: {{3}}
Today's focus: {{4}}
Risks: {{5}}

Open HQ to read the full report.
```
Body samples: `Ahmed` · `3 items` · `2 new leads, 1 article published` · `Follow up with 2 restaurant leads` · `None`
Button sample: `https://hq.odysense.com/go/r-20261216`

## hq_approval_request (button: "Review")

```
Approval needed from the {{1}}: {{2}}

Risk level: {{3}}. Approval code: {{4}}

Reply APPROVE or REJECT followed by the code, or open HQ to see the details.
```
Body samples: `Website Manager agent` · `Publish new article on Shopify in Qatar` · `Low` · `K7Q2`
Button sample: `https://hq.odysense.com/go/a-K7Q2`

## hq_urgent_alert (button: "Open HQ")

```
Urgent alert from Odysense HQ: {{1}}

Impact: {{2}}
Suggested action: {{3}}

Reply STOP ALL to pause every agent, or open HQ for details.
```
Body samples: `Contact form is failing` · `New leads may be lost` · `Check the email settings in Vercel`
Button sample: `https://hq.odysense.com/go/x-31`

## hq_weekly_report (button: "Open report")

```
Your Odysense HQ weekly report for {{1}} is ready.

New leads: {{2}}
Pipeline: {{3}}
Website: {{4}}
AI spend: {{5}}

Open HQ for the full report.
```
Body samples: `14 to 20 December` · `9` · `QAR 48,000 across 5 deals` · `2 articles live, no errors` · `USD 4 of 20`
Button sample: `https://hq.odysense.com/go/w-2026-51`

## hq_update_waiting (no button)

```
Hi {{1}}, Odysense HQ has {{2}} waiting for you. Reply to this message to continue here.
```
Body samples: `Ahmed` · `2 updates`

Emails are never approved over WhatsApp: the approval request for an email links to HQ, where the owner presses Send.
