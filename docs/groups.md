# Reading groups

A reading group is a small company that reads one plan together, shares what
a verse meant to each one, and answers each other. Faith comes first; a
second aim, corrections to the texts suggested by readers, comes in a later
step.

| Part | Where |
|---|---|
| Tables | `assets/db/migrations/0007_groups.sql` |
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
- **Members**: read, mark the day read, share, reply, love, report, hide.

A group's existence is not given away: everything but joining answers
`not_found` to someone not in it.

## The plan

A rule, not a list (as a reader's own plan): one of the app's plans from a
start date, or the group's own: books in the order chosen, how much a reading
day (half a chapter to three), and rest days on which the plan waits. The app
works out the day; the site only checks the rule (`checkPlan`).

## Posts

A thought (on the day's passage, or on a verse shared from the verse's own
menu, with the words quoted and the translation named), and replies one level
deep. Love; Remove (its writer, the leader, a helper; replies go with it);
Report (to the leader and helpers, who keep or remove the post); Hide this
person (their posts are left out for the one who hid them, in every group).
A member writes at most 60 posts an hour.

## Steps

1. Private groups by invite link, leader and helpers, the plan, Today with
   who has read, sharing a verse, replies, report and hide. **Built.**
2. Prayer requests: I prayed, answered, for the leader and helpers only, and
   without a name where the group allows.
3. Open and ask-to-join groups, Find a group, the Workspace's review of
   groups and its reports.
4. Corrections to the texts, reviewed in the Workspace; never a change to the
   text in the app: an accepted one goes to the translation's source for its
   next published update.
5. Notifications; the group beside the reading on the desktop; plans
   suggested by the season and by what similar groups read.

The tables already carry what steps 2 and 3 need (visibility, listing,
prayer visibility, reports passed on), so those steps add screens.

## Before the public stores

Store review asks for a way to report and to block people where members see
each other's posts: Report and Hide are in step 1. Open groups wait for the
Workspace's reports (step 3).
