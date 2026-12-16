# Reading groups

A reading group is a small company that reads one plan together, shares what
a verse meant to each one, and answers each other. Faith comes first; a
second aim, corrections to the texts suggested by readers, comes in a later
step.

| Part | Where |
|---|---|
| Tables | `assets/db/migrations/0007_groups.sql`, `0008_group_chat.sql` (what each member has seen), `0009_group_pin.sql` (what is held at the top), `0010_group_review.sql` (when the site looked at a group), `0014_group_invites.sql` (people invited in) |
| Routes | `worker/routes/groups.js` (`/api/groups…`, `/api/hidden…`) |
| The plan as a rule | `app/core/groupplan.js` |
| The page | `app/features/groups` (doc `groups`; on the website `/?g={code}` for an invite) |
| Tests | `test/groups.test.js`, `test/e2e/groups.test.mjs` |

## Who takes part

The site setting `groups.enabled` (Workspace › Settings):

- **off**: no groups; the page is not there.
- **chosen**: owners and admins start groups; anyone they bring in with an
  invite link takes part. Nobody else sees groups.
- **everyone**: any signed-in member starts and joins.

## Inside a group

- **Leader** (one): everything, including handing the group to someone and
  closing it. A leader leaves only after handing it on, or as the last one.
- **Helpers**, chosen by the leader: change the name and plan, make invite
  links, remove members (not the leader or another helper), settle reports.
- **Members**: read, mark the day read, write, reply, react, report, hide.

A group's existence is not given away: everything but joining answers
`not_found` to someone not in it.

## The page

A conversation, as people know it from their phones:

- **The list** of the member's groups, the latest conversation first, each
  with its last message, how many are unread, and today's reading (ticked
  once read).
- **Today**, where no group is open (a wide screen): a card for each group
  with its reading, read or not, what is held at its top, and what is
  unread; a ring counts the day's readings done.
- **The conversation**: at its top what the leader holds there, then today's
  reading (who has read it, Read, and the week: each day's reading read,
  missed, today, to come, or a day of rest; a past day opens its reading to
  catch up); then the messages, then the box to write in. Up in older
  messages the top folds to a line each; a phone starts folded, and a press
  opens it. Messages are added at the foot
  as they come (the page asks for those after the last one every 8 seconds
  while the group is open and the window in front); older ones are fetched
  above on request. Nothing else is drawn again.
- **Beside it**: the reading (the passage in the translation being read, faces
  by verses someone wrote about, I have read it, Open in reading), or the
  group's info (what we read, the invite link, the people, name, close, leave).
  On a narrow screen one of the three shows at a time.

**Inviting.** An invite carries a code of eight capitals and digits, shown
as `KX7M-4QPA` (no 0, O, 1 or I), and the link `/?g=KX7M4QPA`. From the
group's info the leader or a helper:

- **Share**: the device's share sheet (Messenger, Viber, WhatsApp), with a
  line that names the group and the code; where there is no share sheet (a
  desktop browser, the desktop app) the same words and the link are copied.
- **QR code**: drawn large to scan from the screen (`core/qr.js`, no
  dependencies), and saved as an image with the group's name and the code, to
  print or send.
- **Copy** the link.

Anyone with a code types it in Find a group (**Have a code from a group?**),
in any case, with or without the dash; it opens the invite. **New code**
beside it makes another (the code and link shared before stop). A link made
before codes were short shows **Get a code** instead.

**Invite people** (`worker/routes/groupinvites.js`, table `group_invites`,
migration `0014_group_invites.sql`) asks people in by name, never by showing
anyone's email address:

- **People you know**: those the leader or helper already shares another
  group with, searched by name, each with the groups in common ("In Youth ·
  Choir"), which tells two people of one name apart. Nobody else on the site
  is listed or can be picked.
- **By email**: an address typed whole. The answer is the same whether it
  belongs to a member or not ("sent to l•••@gmail.com"). The email's link,
  `/?gi=<token>`, is the invite: whoever signs in with it (any provider, and
  even with sign-ups closed) is the one asked. A member with that address
  also finds it in Groups. Without email on the site, the invite is kept and
  reaches only an account with that address; the leader is told so.
- Nobody joins without saying yes: the invite waits above their groups (and
  as a notification, kind `invited`) with **Join the group** and **No
  thanks**, for 14 days. The leader sees each invite as waiting, joined, no
  thanks or ran out, names for people picked and hidden addresses for email,
  and takes a waiting one back.
- At most 40 invites a day from one person, 15 of them by email. Someone who
  hid the inviter does not see their invites.

In `chosen` mode, someone with an invite waiting may open Groups to answer it.

Each part has a slim bar across its top, the studio's band. The list and
what is beside the chat are widened or narrowed by their edges, and keep the
width they were left at (settings `groupsListWidth`, `groupsSideWidth`).
With both open and too little room left for the chat, the list makes way.

A group's mark is a picture drawn from its name (`features/groups/art.js`):
two colours and one of five motifs, the first letter on top. The same name
always draws the same picture, and nothing is stored.

**Held at the top** (pinned) by the leader or a helper: one message of the
group (from its menu), or a verse with its words (pressed in the reading
beside the chat), or nothing. A pinned message removed, or written by
someone the member hid, is not shown.

**Once read**, the reading beside the chat asks what stood out, the box asks
it too, and a verse pressed there is quoted in the box.

A message may answer another (it quotes it) and may carry a passage (the
words quoted, the translation named): from the box's +, or from a verse's own
menu in the reading (Share with a group). Two reactions: love and prayed.
Remove (its writer, the leader, a helper; answers to it stay, quoting
nothing); Report (to the leader and helpers, who keep or remove it); Hide this
person (their messages are left out for the one who hid them, in every group).
A member writes at most 60 messages an hour. Unread is counted from the last
message each member has seen.

## Prayer requests

A prayer request is a message of its own kind (from the box's +, or Ask for
prayer in the group's info), drawn as a warm card: I'll pray / I prayed (the
`prayed` reaction) with how many pray, and Answered, marked by the one who
asked or the leader or a helper (`answered_at`), after which the card turns
green. Where the group allows (its leader's or helpers' choice in the info's
Prayer card):

- **For the leaders only** (`seen_by = 'leaders'`; allowed by default): the
  leader and helpers see it, and its writer; an answer to it stays with them.
  It is never pinned.
- **Without a name** (`nameless`; off by default): the others see "Someone in
  the group", in the card and in any reply quoting it; the leader and helpers
  see who.

The info's Prayer card lists the requests still open and, folded, those
answered (`GET /posts?kind=prayer`).

The ribbon's Groups button carries a dot while messages wait in any group
(`/api/me` → `groups.unread`), and the phone's More counts them.

## Opening a group

The leader chooses who may join, in the group's info: **Private** (an invite
link), **Asks to join** (the leader or a helper lets each one in), or
**Anyone can join**. An open or asking group works at once for the people in
it, and shows in **Find a group** only once an owner or admin has looked at
it: Workspace › Groups lists it as *To look at*, with List in Find a group,
or Looked at: leave unlisted. Made private again, it leaves Find a group,
and waits again if opened later.

Find a group (the search button over the list) shows the listed groups, the
most people first, searched by name and description: Join, or Ask to join
(then Asked, which takes the asking back). Someone asking shows in the group's
info for the leader and helpers (Let in, Not now) and as "N asking to join"
in the list. In the site setting *chosen*, Find a group is for those already
in a group; with *everyone*, for any member.

**The site's part** (Workspace › Groups, owners and admins; worker/routes/
groupsreview.js): every group but the closed ones, those to look at first;
list or unlist; pause with a reason the group's people read (nothing can be
posted or changed meanwhile), or let it go on; and **reports passed on**:
those a leader or helper passes on (Pass on, beside Keep it and Remove), and
every report about a leader's own message, which skips the group. Keep it, or
Remove the post. The Workspace's menu counts what waits (`/api/me` →
`groups.review`).

## What a group reads

A list of readings: each a chapter, chapters, or some verses of one chapter,
one a day from the start (today unless changed under More options), every
N days, with rest days the list waits on. Quick ways to fill it: add a
reading (typed, like "John 3:1-21", or chosen), a book a chapter a day, a
ready plan of the app's, read this now. The app works out the day; the site
only checks the list (`checkPlan`). Plans made before lists (a ready plan, or
books with how much a day) still read as they did.

## Steps

1. Private groups by invite link, leader and helpers, what the group reads,
   the conversation with the reading beside it, reactions, answers, report
   and hide. **Built.**
2. Prayer requests: I prayed, answered, for the leader and helpers only, and
   without a name where the group allows. **Built.**
3. Open and ask-to-join groups, Find a group, the Workspace's review of
   groups and its reports. **Built.**
4. Corrections to the texts, reviewed in the Workspace; never a change to the
   text in the app: an accepted one goes to the translation's source for its
   next published update. **Built** (docs/corrections.md).
5. Notifications: the list in the app, Web Push to browsers, the reading
   reminder. **Built** (docs/notifications.md); pushes to the store apps wait
   for Firebase and Apple's push service. Still to come: plans suggested by
   the season and by what similar groups read.

The tables already carry what steps 2 and 3 need (visibility, listing,
prayer visibility, reports passed on), so those steps add screens.

## Before the public stores

Store review asks for a way to report and to block people where members see
each other's posts: Report and Hide are in step 1. Open groups have the
Workspace's reports (step 3).
