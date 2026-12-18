# Corrections to the texts

Readers who know a translation well help to make its text right, without
the app ever changing a text on its own.

| Part | Where |
|---|---|
| The site | `worker/routes/corrections.js` |
| Table | `assets/db/migrations/0011_corrections.sql` |
| In the reading | `app/features/corrections/index.js` (a verse's menu) |
| Looked at | Workspace › Corrections (`app/features/workspace/index.js`) |
| The member's own | Account › Your corrections |
| Marked changes | `app/core/worddiff.js` |

## The rule

A correction **never changes the text in the app**. One accepted is kept for
the translation's source, taken out with *Export accepted* (a JSON file of
the verse as it read, as it should read, the kind, the member's note and the
answer), and reaches readers only through the next published update of the
translation's file in the catalog. The dialog says so before anything is
sent.

## Suggesting

Site setting `corrections.open` (off by default; Workspace › Settings).
While on, a signed-in member has *Suggest a correction* in every verse's
menu. It is for the translation being read (the first pane's):

- **What is wrong**: spelling, a wrong word, something left out, something
  extra, punctuation, verse numbering, something else.
- **The verse as it should read**: the verse's words now, to change only
  what is wrong, in the translation's own language and direction.
- **Where it is right** (optional): a printed edition and its page.

At most 40 a day a member. A suggestion still waiting can be taken back
from Account.

## Looking at them

Workspace › Corrections, owners and admins: waiting, accepted, not taken;
by translation. Each shows the verse with the change marked (what is taken
out struck through, what is put in underlined), the kind, who and when, and
their note. *Accept* or *Not take it*, each with a note the member reads in
Account; *Look again* puts one back to waiting. *Export accepted* (a
translation chosen) downloads those accepted and marks them exported; a
later export says which went out before. The Workspace's menu counts the
corrections waiting (`/api/me` → `corrections`).

A deleted account's suggestions stay, without a name.

## Later

An Editor role, for people who look at corrections for one translation
only; a reader told when a correction of theirs reaches the text.
