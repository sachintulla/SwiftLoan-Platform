# WhatsApp Campaigns (Admin → WhatsApp Campaigns)

Send one approved WhatsApp template to a list you upload, at a speed you choose, now or at a set time.
Built 4 Dec 2026 because Vox's own campaign upload was failing (`WA_CAMPAIGN_UPLOAD_FAILED`).

## How to run one

1. **New campaign** → name it.
2. **Template**: pick it from the list, or "My template is not in this list" and type the name exactly as in Vox
   (for example `explore_lenders_steps_hi`, language `hi`). Paste the template text to get a real preview.
3. **People**: upload Excel or CSV, one row per person. Choose the mobile-number column, then say where each
   `{{1}}`, `{{2}}`… comes from: a column, or the same typed text for everyone (a link).
4. **Speed**: "Send N at a time, every S seconds". Default 1 every 10 seconds. → **Save and review** (a draft; nothing is sent).
5. On the campaign page: check the rows that were left out, **Send test** to your own number, then **Start now** or pick a
   date and time and **Schedule**. While it runs you can **Pause**, **Resume**, **Change speed** or **Cancel**.

## Rules worth knowing

- The gap between two batches is never shorter than the seconds you set.
- A person is messaged at most once per campaign. A number that asked not to be contacted is left out.
- Rows with a missing, wrong or repeated number, or an empty value the message needs, are left out and listed.
- Five failures in a row pause the campaign and show the reason (wrong template, billing, Vox down).
- "Sent" = WhatsApp accepted it. "Delivered / Read" come from WhatsApp's reports, which only reach the production server.
- A scheduled or running campaign is driven by the **server**, so the server must stay running. Closing the browser is fine.
- Every message is also in Admin → Alerts as "Campaign message".

## Running it from a local computer (real Vox)

1. Start the server with `server-campaigns` from `.claude/launch.json` (it sets `NUDGES_DISABLED=true`, so none of the
   automatic reminders run locally; campaigns still do) and the admin with `admin-dashboard`.
2. Local admin → Configs → WhatsApp (Vox) → Connection: enter the same project ID, sender number and project token as
   production, switch it on, save. The campaigns page stops showing "not set up".
3. Make the campaign and start it. Delivery reports go to production, so locally rows stay at "Sent";
   check delivery in the Vox portal (Logs → WhatsApp).

## Deploy

Migration `20261204140000_wa_campaigns` (additive, safe to repeat): `prisma migrate deploy` with the code.
Check: `cd server && bash scripts/journey/run-wa-campaign.sh` (throwaway database, fake sender).
