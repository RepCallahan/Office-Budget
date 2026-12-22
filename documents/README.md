# Office Hub — setup

A free, private Trello Power-Up. It adds an **Office Hub** button to the board header. It opens a full-screen window where staff find office announcements first, then documents and memos (kept on Google Drive). Click **Open** to read a Google Drive file inside the app (with a Back button, a small Open in new tab link, and the Sign button if a signature is needed). Links that are not Google Drive files still open in a new tab.

Version: `20261212b`

## New in v36: made up time must be in the same work week

In the **Made up time** window, the Date worked must be in the same work week, Monday to Friday, as the time off being made up. The window shows the allowed week, for example "Make-up dates allowed: Mon Dec 7 – Fri Dec 11 (Monday to Friday)." If a date outside that week (or a Saturday or Sunday) is picked, that line turns red. Pressing **Send for approval** with such a date is blocked with: "Made up time must be in the same work week as the time off: Mon Dec 7 – Fri Dec 11 (Monday to Friday)." If the time off runs over more than one week, any Monday to Friday from the first week through the last week is allowed.

Only new made up time entries are checked. Made up time already stored is not changed, and admins can still approve or reject it as before. Approval works exactly as now: made up time is sent for approval, edits follow the same rules, and cancels need no approval. Comp time earned and I'm back are not changed. The phone app (v22) and the Budget script (Phone Addon v22) use the same rule, so an older phone cannot send an outside-week date either.

## New in v35: weekend shading back on the Time Off calendar

Fix only. In v33 the new "No set schedule" setting made a person's weekend cells count as worked, so the calendar left them white. v35 shows the weekend shading the way it looked before v33. Nothing else changes: hours, balances, requests and data are unchanged.

## New in v34: monthly hours, I'm back, made up time, change an approved request

Works with the **Phone Addon v21** and **Email v17** (the Hub works on its own; the phone and emails need the new scripts).

- **Staff balances > Set hours:** choose "All on January 1" (the default, same as before) or "Added each month" and type the monthly hours (up to 3 decimals). Hours are added on the 1st of each month, counting from the as-of date; carryover applies at the year start. Shown as "+X hr/mo".
- **I'm back:** on an approved request happening today, staff pick the time they are back (defaults to now). An admin approves; the request then ends at that time and the unused hours return. The original times stay in the request history.
- **Made up time:** staff add hours, the date worked and a note to an approved request. After an admin approves, the hours go back to the same policy (never more than the request's hours). Comp time is unchanged.
- **Change an approved request:** staff can change dates or times of their own approved request. It is a waiting change that any admin approves. Until then the original approved times stay in effect and keep counting. If approved, the new times replace the old ones and the balance adjusts; if rejected, the original stays. Both versions are kept. Cancelling an approved request still needs no approval.
- Admins see all three under Approvals (Pending, and the "Back, Made Up & Changes" tab). Emails and phone notifications go to admins when sent and to the staff member when decided. Reasons and notes stay admin-only.

## New in v30: District Day planner days on the calendar

Works with the **Phone Addon v16** and the **District Day script v4**. Without them the calendar shows only the Hub's own District Days, exactly as in v29.

- A day created in the Trello District Day planner shows on the Time Off calendar right away (drafts and empty days too; Sample days are left out), with the same navy District Days bar. If the date changes or the day is deleted in the planner, the calendar follows within about 15 seconds.
- These days are read-only here. They are never saved with Time Off data and are not added to the editable District Days list in Time Off Settings. If a Hub District Day already covers the date, only the Hub one shows.

## New in v24: opens much faster

Works best with the **Phone Addon v9** in the Office Budget email script. Without it, Office Hub opens exactly as v23 did (just not faster).

- Office Hub used to ask the office script for things one after another (the Hub, staff emails, a cleanup, the Hub again, Time Off, announcement states) before it was ready. v24 asks once and gets all of it back together, while Trello is answering who you are and who is on the board at the same time. The loading screen is the same. You always see fresh data, never a saved copy.
- The "people who left" cleanup now runs only when it has something to remove, and after the screen is up.
- Housekeeping: the 15-second change check backs off after failures and slows down when nobody has touched the window for 5 minutes; the board button reuses its answer for 60 seconds instead of downloading the Hub data again on every Trello redraw.

## New in v23: short pairing codes for the phone app

Needs the **Phone Addon v8** in the Office Budget email script (without it the new card stays hidden and everything works as in v21).

- Settings > **Phone app: add a phone** (administrators): pick a staff member, click **Make a pairing code**, and send the steps with **Copy steps** or **Email steps**.
- The code looks like 482-913. It works once and expires after 24 hours. Making a new code for the same person replaces their unused one.
- Staff open the app link in Safari, add it to the Home Screen, open it from the Home Screen, and type only the code, then choose a PIN.
- Phones that are already set up keep working. The older 8-character codes and pairing links still work.

## New in v21: faster

Works with any office script. With the **Phone Addon v6** it is faster still.

- **Changes show right away.** Posting, editing, ending, deleting, acknowledging, signing and saving documents appear at once and save in the background. If a save fails, the change is kept and the banner says **Didn't save … Click here to try again** (it is also kept if Office Hub is closed and reopened). Time Off changes that fail to save are retried on their own and say so.
- **Phone notifications for new announcements are sent by the office script itself** (Phone Addon v6), so they arrive even if the Trello window is closed right after posting. Ticking **Phone** without **Email** no longer sends an email.
- **Quicker updates.** Every 15 seconds Office Hub asks the script whether anything changed and reloads only that part (was a full reload every 45 seconds).

## New in v20: announcement choices, read receipts, acknowledgments, pin, drawn signatures, District Days, quiet hours

Everything below needs the **Phone Addon v5** in the Office Budget email script. Without it, Office Hub v20 looks and works exactly like v19.

- **Email and Phone notification are separate boxes** when posting or editing an announcement (replaces "Notify office"). When editing, both start unticked so a fix does not re-send by accident. An email on edit is marked "Updated:".
- **Require acknowledgment.** Staff see an **I’ve read this** button (popup and card). Their name, time and the announcement version are saved. Changing the title or words asks everyone again. Daily 9 AM reminder (3 at most) to people who have not confirmed, plus a **Send reminder** button.
- **Read receipts.** Administrators see "Opened by X of Y · Confirmed X of Y" on each card, and **Details and report** shows every person with opened and confirmed times. **Download PDF** makes a report for HR.
- **Pin.** One announcement can be pinned to the top (Pin / Unpin). Pinning a new one unpins the old one.
- **Signature required documents** use a drawn signature pad (mouse or trackpad) with Clear and Submit. The signature is placed on the document's signature line (or at the end if there is none) and saved as a locked PDF in the Drive folder "Office Hub Signed Records (locked)" (when signing runs on Cloudflare, a signed record page with the signature picture, name, date and time is kept by the office instead; no PDF is made). Staff see **View my signed copy** (their own only). Administrators see **Signed records**. A person signs again only when the document changes.
- **District Days** (Time Off Settings > Time Off tab): add a District Day like a custom holiday (name, date or range, note). It shows as a navy row on the Time Off calendar for everyone, and on the phone app's Today and District Day tabs. It is not a day off.
- **Settings > Phone notifications for the office (administrators):** office quiet hours (default on, 9 PM to 7 AM: only Urgent comes through, the rest arrives in the morning), how many days staff phones stay unlocked (default 30), and a new **Reminders** alert (time off tomorrow, please-read reminders).

Install: upload this `documents` folder to the Office-Budget repository, then point the Power-Up connector to `.../documents/index.html?v=20261207e`, and open Office Hub once.

## New in v19: phone notification settings, auto refresh, profile pictures, people who left

- **Settings > Phone notifications.** Each person chooses what their phone alerts them about: new announcements (only ones posted with Notify office), time off requests waiting (administrators), time off approved or not approved, and time off an admin enters for you. Each alert can be Off, Regular (the phone's normal sound), Urgent (marked URGENT and stays on screen until tapped) or Silent (a banner with no sound). Optional quiet hours hold back everything except Urgent. The same choices show in the phone app's Settings.
- **Settings > Phone notification defaults (administrators).** Office-wide choice for each alert, plus a switch for whether people may change their own. These cards appear only when the phone add-on (v4) is in your Office Budget email script. Without it nothing changes.
- **iPhone limits, in plain words:** a web notification on iPhone cannot play a custom sound, cannot vibrate in a special pattern, and cannot get past Silent Mode or a Focus. Urgent is best effort (URGENT in the title, stays on screen). Android and computers honor more.
- **Auto refresh.** Every 45 seconds and whenever you come back to the window, Office Hub quietly checks for new announcements and time off changes. A new announcement shows the usual popup without reloading. It never refreshes while a form or window is open or while you are typing.
- **Profile pictures and current members (fix).** Simply opening Office Hub now saves everyone's profile picture and the list of current board members for the phone app. Previously this only happened after a holiday change.
- **People who left the board** no longer appear in lists (here or on the phones) and get no notifications. Their old names and requests are kept for history. Their paired phones are signed out the next time Office Hub is opened.

Install: upload this `documents` folder to the Office-Budget repository, then point the Power-Up connector to `.../documents/index.html?v=20261201f`, and open Office Hub once.

## New in v18

- Time Off now also saves the current board’s member IDs and profile-picture links when Office Hub is opened (used by the phone app to hide former staff and show avatars). Names and old requests are not deleted. There is no change to the Office Hub layout or wording. Open Office Hub on Trello once after this update so the list is written.

## New in v17

- Time Off Settings > Holidays (admins only): each holiday on the Wisconsin state list (Wis. Stat. 230.35(4), as in the LHRO memo) shows a “State holiday” tag, and federal-only holidays show “Federal”. Office breaks, PTOA days and custom closures have no tag. Information only: nothing is added, changed or closed automatically.

## New in v16

- Holidays roll forward: last year, this year and next year are kept. Next year’s federal holidays are added automatically (same Office closed / workday choice as the year before, never PTOA); office closures and PTOA days are added by you. Holidays older than last year are removed. Time off requests and history are never removed. The Holidays Year list shows those three years. No layout or wording changes.

## New in v15

- Holidays: each year keeps its own copy of a holiday (for example MLK Day 2026 and MLK Day 2027). Editing a holiday now offers “Use this type for … in every year”, the list opens on the upcoming year, and the saved message names the date.

## New in v14

- Calendar: the holiday calendar icon and the date dot now show on every weekday of a multi-day holiday, office closure, or PTOA break (not on weekends). Display only; no data changes.

## New in v13

- Time Off Settings › Notifications: the email preview always shows, using a made-up sample request (never saved) until real time off exists.

## New in v12: Overview, Time Off, and assigned to-dos

- **Overview** opens first: who is in or out today on the left, your to-do list on the right (documents to sign, announcements to acknowledge, and to-dos an admin assigned to you), announcements below. Done items leave your list.
- **Time Off** replaces the Time Off Manager Power-Up: My Time Off (balances, requests, new request), Calendar, Approvals with history (admins), and Time Off Settings (team and administrators, work schedules, policies and rules, holidays, email notifications and wording, admin override, history cleanup).
- Time Off data and assigned to-dos are office-wide and saved in Google storage with the rest of the Hub (same Apps Script, same board key, data app `timeoff`).
- Emails are sent by the Apps Script (needs **Office-Budget-Email-v10-TimeOff**): a new request goes to administrators/approvers; approved, rejected and admin-added time off goes to the requester only. Everything else is off unless an admin turns it on. Staff only get emails about their own requests, at the address saved in Settings.
- Settings shows an Outlook calendar link (approved time off and office holidays) for everyone.

## Google storage

Documents, signatures, and announcements now live in Google, inside the **Office Budget Email** Apps Script, instead of only on Trello.

This version needs a script update for staff announcement emails and for removing a departed member's personal data (no Signal):

1. Open the existing Office Budget Email project in [script.google.com](https://script.google.com).
2. Replace the code with `Office-Budget-Email-v9-StaffAnnounceList.txt` (or the `.gs` copy you were sent). Budget, Passwords, and Hub storage stay the same. Budget report emails still go only to the office recipients. Announcement emails also go to saved staff addresses.
3. Deploy it as a **new version of the same deployment** (Deploy → Manage deployments → the existing Web app → Edit → Version: New version → Deploy). Do not create a new deployment, or the link would change.
4. Optional but recommended: in the script editor, run **setupHubAnnouncementTrigger** once (click Run and authorize if asked). This starts the every-minute check that posts scheduled announcements at the chosen US Central time, even if no one has Trello open. The first time someone schedules an announcement, the trigger is also created automatically.
5. In Project settings, keep the time zone set to **America/Chicago**.
6. Open Office Budget once on this computer (so Office Hub can pick up the script link), then open Office Hub. If Settings still says data is on Trello, paste the same Apps Script link (the Webhook URL from Office Budget’s Settings) under **Google storage** and click **Save link**.

After the move, Settings shows “Documents, signatures, and announcements are stored in Google.” The Trello copy stays on the board as a hidden backup. Do not delete Document Storage cards yet. If the move fails, a red banner explains why and Office Hub keeps working on Trello.

With Google storage, announcement history is kept in full (up to about 300,000 characters). The old 12-item message shortening only applies while data is still on Trello.

## Setup (about 5 minutes)

1. **Upload to GitHub.** Unzip. You get one folder named `documents`. Open the **RepCallahan/Office-Budget** repository > **Add file > Upload files**, drag the whole `documents` folder in, and click **Commit changes**. (Your other apps are not touched.) Wait 1–2 minutes, then check that https://repcallahan.github.io/Office-Budget/documents/index.html?v=20261207e opens.
2. **Create the Power-Up.** Go to https://trello.com/power-ups/admin and click **New**. Name it **Office Hub**, pick your workspace, and for **Iframe connector URL** paste:
   `https://repcallahan.github.io/Office-Budget/documents/index.html?v=20261207e`
3. **Turn on the capability.** Open the **Capabilities** tab, turn on **board-buttons** only, and save.
4. **Add it to the board.** Open the office board > **Power-Ups > Custom** > **Add** Office Hub. Click **Office Hub** in the board header.
5. **Calvin opens it first.** Because his Trello name contains "Callahan", he is automatically set as the document admin on first open. (If it does not, go to Settings > **Make me the document admin**.)

## How to get a Google Drive link

1. Open the file in Google Drive. Click **Share**.
2. Under **General access**, choose **Anyone with the link can view** (or **Anyone in the organization**). For the file to appear inside Office Hub, it must be shared that way, or the person must be signed into a Google account that already has access. Otherwise the in-app viewer may be blank (use **Open in new tab**).
3. Click **Copy link**, then paste it into **Add document** in the app.

## Using it

- **Add / edit / delete:** anyone on the board can. Paste any https link. Deleting asks you to confirm.
- **Open:** Google Drive, Docs, Sheets, and Slides links open inside the app, and so do Dropbox links to a single PDF (shared as anyone with the link; `js/pdf-view.js`). Other links open in a new tab. The Sign button stays on the viewer so staff can sign after they read the file.
- **Staff must sign:** check this box and choose **Everyone on the board** (the default) or **Specific people**. Specific people shows a checkbox list of current Trello board members; you must pick at least one. Only the people who must sign see a **Sign** button or “Signature needed.” They read "I have received, read, and understand this document.", type their full name, and sign. Each person sees only their own status ("You signed on ..."). People not on the required list are not asked to sign and are not counted as missing.
- **How required signers are stored:** the document record is still `["d", id, title, url, description, date, sign(0|1), category, version, updated]`. When a document is limited to specific people, an 11th field is added: a comma-separated list of Trello member ids. If that field is missing or blank, everyone on the board must sign (including every existing v9 document with sign=1). Older Hub builds slice the record to 10 fields and ignore the 11th, so those documents still open as “Staff must sign” for everyone and do not break.
- **Announcement emails:** when **Notify office** is checked, the announcement email goes to the office recipients plus the staff addresses saved in Settings. Budget report emails are unchanged and do not use this list. Only the document admin can see or edit the list. Each person types only the part before `@legis.wisconsin.gov`. The first time a board member opens Office Hub without a saved email, they must enter it before they can continue; they cannot skip or close that prompt. If an admin already saved their email, they are not prompted. If an admin deletes their email, they will be asked again the next time they open the Hub. Staff emails are stored in the Office Budget Email script (Script Properties), not in the script source.
- **When someone leaves the Callahan Office workspace:** the next time an admin opens Office Hub, that person's personal data is removed: their announcement email, their signature records, their announcement acknowledgements, and their id on a specific-people signer list. If they were the last person on that list, the document stays “Staff must sign” and the list is kept as a specific-people document with no current signers (it is not turned off, and it does not become “everyone”). Documents and announcements they authored stay. Budget expenses they logged stay, including the existing **by** name. Password logins they added stay. If they were the stored document admin, they are removed only when a Callahan is still on the roster; Calvin, or the last admin when that would lock the office out, is never removed. The Hub prefers Trello workspace membership for this roster; if Trello will not give the Power-Up the workspace member list, it uses members of the Callahan Office board instead.
- **Signatures are locked.** Staff cannot undo or redo a signature. Only the admin can delete a document that has signatures. Staff who have already signed cannot turn “Staff must sign” off; only the document admin can.
- **Only the admin sees who signed** this version: a row of profile pictures with a checkmark, directly under the “Added …” line, for required people who have signed. Hover a picture to see that person’s name and the date and time they signed. People who have not signed are not listed. Staff still see only their own status ("You signed on …" or “Signature needed”).
- **Document updated (about once a year):** the admin edits the document and checks **Mark as updated: the people who must sign will be asked to sign again**. The version number goes up, and those required people are asked to sign again. Older signatures stay stored; they are no longer listed on the card.

## Alerts and bulletins

When someone opens the Trello board, an on-screen notice may appear (this is not a phone push or email):

- A new document that does not need a signature: **There's a new document** (a short Trello alert bar)
- A new document that needs a signature: **There's a new document that needs your review and signature** (a short Trello alert bar)
- Older documents still waiting for their signature: **You have N document(s) that need your review and signature** (a short Trello alert bar)
- An unacknowledged Office Announcement: a small popup with the Wisconsin seal, the words **Office Announcement**, the announcement title, the message, an optional **Click here** link, and **Acknowledge**

Document alerts show at most once per browser tab session, and not again after the person has signed. The bulletin popup comes back every time they open the board, until they click **Acknowledge**. Closing the popup with the X does not count as acknowledging it. If a bulletin and a document alert both apply, the bulletin takes priority. The board button still shows a count of everything that needs action, for example **Office Hub (2)**.

Trello always draws a thin header bar with an X on this kind of popup. The title in that bar is left blank so it does not say “Office Hub.”

### Announcements

The **Announcements** tab is the first page when you open Office Hub (unless you open it from a document alert, which takes you to All Documents). It is a running list of office announcements, newest first, with the date and who posted it. Announcements are listed only on this page — they are not shown on All Documents. The popup that appears when someone opens the board is unchanged. Everyone on the board can read live and ended announcements. Only the admin can post, edit, end, delete, or schedule one. Deleting an announcement (after a confirmation) removes it and its acknowledgements; if it was still live, it also stops popping up.

Posting an announcement is how a bulletin is made: each new one pops up for every board member (Wisconsin seal, the words **Office Announcement**, the title, the message, an optional **Click here** link, and **Acknowledge**) until they acknowledge it. Acknowledged and ended announcements stay in the list as history. The admin can see who has acknowledged each one (profile pictures with a checkmark). Staff do not see that list.

When you post, you can leave the date and time blank to post now, or set a future date and time in US Central. A scheduled announcement is visible only to the admin (with Edit, Post now, and Delete). Staff do not see it, it does not pop up, and no email is sent until that time. At the scheduled time, the Apps Script makes it live and, if **Notify office** was checked, sends the announcement email then. The admin can change the time, or post it immediately.

The **Notify office** box (checked by default) is what decides whether the office email notification is sent, now or at the scheduled time. Edits to a live announcement, and ending one, do not send. This version does not queue or send to Signal.

If the list grows long, the 12 most recent announcements (and any that are still active) keep their full message. Older ended announcements keep their title, author, date, id, and created time, but the message is shortened to about 80 characters so the board’s storage (about 3,900 characters per slot, then overflow onto Document Storage cards) does not fill up as quickly. A typical announcement plus acknowledgements from a small office is a few hundred characters; a long one with a link can approach 1,000.

## Storage

After the move to Google, titles, links, signatures, and announcements are stored in the Office Budget Email script (about 300,000 characters). Settings shows how much is used.

Until the move, they are stored in the board's Power-Up data, which holds roughly 4,000 characters. When that fills up (Settings shows a meter and a red warning at 80%), add a card named exactly:

**Document Storage 1 – Don't delete (document data)**

Then **Document Storage 2 – Don't delete (document data)**, and so on. Each one adds about 4,000 more characters.

**Important:** Power-Ups cannot see cards that are in an **archived** list. Keep the storage cards in a normal **open** list. You can collapse the list so it stays out of the way. Never archive the list or the cards, and never delete them. If the app says a storage card is missing, restore it from the board menu > **Archived items**.

## Privacy note

Staff do not see each other's signatures in the app. That is hidden from view, not encrypted: Trello Power-Up data can technically be read by anyone with board access using Trello's API.

## Updating later

Replace the changed files in the `documents/` folder of the repository, change the version tag (`20261207e`) in `index.html`, `documents.html`, `bulletin-popup.html`, `js/docs.js`, and in the Power-Up's Iframe connector URL, and commit. Paste Office-Budget-Email-v10-TimeOff.txt into the existing Apps Script project and deploy it as a new version of the same deployment. (v10 keeps everything in v9 and adds Time Off email and the Outlook feed.)


## v25 Calendar fix (Dec 7, 2026)

- Settings › calendar card: new **Add to my Calendar** button (opens Apple Calendar's Subscribe window), Apple and Outlook steps, and the calendar link now goes through the office Cloudflare Worker when the office script (Phone Addon v10) reports it. The old `?feed=timeoff.ics&token=` link keeps working.
- The calendar file now sends SEQUENCE and LAST-MODIFIED, removes cancelled time off, deleted time off and deleted holidays (sent as cancelled for 14 days), and folds lines by bytes. Same builder as Office Budget Email v11.
- Deleting a holiday or cleaning up history remembers the removed calendar events for 30 days (`settings.icsGone`, at most 150). Holiday edits save a change time (`at`). Nothing stored is reset, moved, or deleted.
- Version tag `20261207b`.


## v26 Coverage (Dec 7, 2026)

- Approvals (administrators): coverage warning on pending requests and in the Approve window when approving would leave fewer than the minimum staff in the office on a workday. Office closed days and PTOA are skipped; vacation, sick, comp time and work from home count as out; custom hours show as partial coverage. Informational only.
- Others who asked for the same days, oldest request first: name, leave type, dates, status, submitted time, days off approved that year, and last contested day.
- Time Off Settings › Approval flow: **Minimum staff in office** (default 1, `settings.minStaff`). Team › Edit schedule: optional **First day** (`schedules[id].start`, used only for coverage). The office owner does not count toward coverage.
- Same Coverage v1 logic as Phone Addon v11. Nothing stored is reset, moved, or deleted.
- Version tag `20261207b`.


## v29 Urgent checkbox on announcements (Dec 7, 2026)

- Post / Edit announcement: new **Urgent** checkbox under Options (same checkbox style). Off unless ticked.
- Only when it is ticked does the phone notification go out as Urgent. When it is not ticked, the notification is never Urgent (people who chose Silent still get Silent).
- Needs Phone Addon v15 (Office Budget Email project). Announcements saved before v15 keep their old behaviour. Nothing stored is changed or moved.
- Version tag `20261207e`.

## v27 Admin-only policies + Acknowledged column (Dec 7, 2026)

- Time Off Settings › Policies › Edit policy: new **Only for admins** switch (`policy.adminOnly`, missing = off). The policy list shows an "Admins only" badge.
- Admin-only policies are hidden from staff in the New request form and on Balances. A staff request on one is blocked here and rejected by Phone Addon v12.
- An admin's own request on an admin-only policy is approved right away. It shows on the office calendar (staff hover shows only the policy name, as for every policy) and in the subscribed calendar feed as "Name – Policy".
- Coverage: admin-only entries never count as out of the office. Same Coverage v1 logic as Phone Addon v12.
- Announcement "Who opened and confirmed" details: new **Acknowledged** column from the card's "Acknowledged by" data (Docs.acksOf), even when "Ask staff to confirm" is off. Admins are marked "Admin". People who acknowledged but aren't in the list (e.g. the admin who posted it) are added below it, marked "not in the count", so the opened and confirmed counts don't change.
- Version tag `20261207e`.
