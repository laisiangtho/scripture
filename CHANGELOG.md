# Changelog

Lai Siangtho is a Bible reader and study workspace for the web (an installable
PWA at laisiangtho.github.io), the desktop (Windows, macOS, Linux) and phones
(Android, iOS), and a website at laisiangtho.com, built from one codebase.
Versions are a date and a build number: `26.12.17.231` is build 231, made on
17 December 2026 (`package.json` keeps it as `26.12.17+231`). The build number
is one counter for every platform and only goes up; the stores read it as the
build. Every release on GitHub is tagged `v` plus that version; a release to
the stores alone has no tag.

The first part lists what the application does. The second lists each release,
newest first.

---

## Features

### Reading

- Translations from the Lai Siangtho catalog (64 at present), downloaded once
  and read offline from then on; the catalog itself is checked for changes and
  a newer translation file is offered as an update.
- More translations from getBible and eBible.org, or from any web address or
  file, listed side by side in the Library; whatever is already on the device
  — under any source's name — is marked, so nothing is downloaded twice.
- Parallel reading: any number of translations side by side, levelled verse by
  verse — a translation that merges verses 17–18 stays level with one that
  does not — with synchronised scrolling that follows the verse.
- Books pane: testaments, books and a grid of chapters. It can follow the
  reading or be left entirely to the reader; a branch shut by hand stays shut.
- Every name in the translation's own language and script where it has one —
  books, testaments, chapter numbers in its own digits — with the English name
  on every control for anyone who cannot read the script.
- Scripts set properly: Burmese and Arabic get the line height and size they
  need, the reading surface carries the translation's `lang` and `dir`, and
  line breaking is left to the engine for scripts without spaces.
- Verse layouts (paragraph, list, continuous), text size, line height, line
  length and the interface's own size, all from the status bar.
- Section headings, verse titles and cross references; a reference opens where
  the reader is, previews on hover, or opens in a tab of its own.
- Strong's numbers from tagged editions, with a lexicon fetched on first use
  and kept for reading offline.
- Word study from a pressed word: the Hebrew or Greek word and its grammar
  (from an original the reader imported), the lexicon entry, and every word
  the translation uses for the number, with its verses.
- An interlinear line: the imported Hebrew or Greek under each verse, a word
  at a time with its gloss.
- Read aloud with the device's voices, including a voice in another language
  where the translation's language has none; the ribbon shows progress; in
  the system's media controls, with next and previous a chapter at a time.
- Source view: any chapter as Markdown, this app's JSON, USFM, USX, OSIS,
  Zefania or a spreadsheet, beside the reading.

### Finding

- Command palette (Ctrl/⌘ P) and quick switcher (Ctrl/⌘ O) that read a
  reference as a reader would write it — `ps 23`, `1 jn 2:1-4`, or the same in
  the translation's own names and numerals.
- Palette verbs: `note`, `mark`, `find`, `parallel`, `export`, `card`,
  `project`, `go`, `copy`, each followed by a passage.
- Search in a worker across any set of translations and any part of the
  canon: plain words, whole words, or a regular expression, with or without
  case. Case and Latin accents fold (`etait` finds `était`) while Myanmar,
  Arabic and Hebrew marks are kept. Results stream in and report their shape —
  how many verses, chapters and books — before the list.

### Study

- Notes and bookmarks on a chapter, a verse or a run of verses, keyed on the
  passage so they follow the reader into every translation.
- Composer (Ctrl/⌘ J), a floating editor for notes in a small Markdown with
  `[[Genesis 1]]` wikilinks and `#tags`; all notes in one sortable table.
- Tags, backlinks, an outline of the chapter, and a link graph of the chapters
  the reader has touched.
- Reading plans (the whole Bible in a year, the New Testament in 90 days, the
  Gospels in 40, Psalms in 30), a verse of the day and a way back to where
  reading stopped.
- A reading streak, chapters this week, and how much of the Bible has been
  read.
- Memory verses with spaced practice and words hidden as a verse sticks.
- Any verse compared across every translation on the device, and a link that
  opens on a verse.
- Study board: verses and thoughts as cards on a canvas.
- Ink: freehand marking over the text, kept per chapter.
- Projects, as a studio: a sermon, a lesson or a series as an ordered list of
  passages, notes and tasks, quoted from whichever translation is open. One
  band to switch, rename and add; a stage that uses the width; exported as its
  own file or as Markdown.
- Cards: any passage drawn as an image in the script's own fonts, in a studio
  with direct manipulation, guides, undo, templates of the reader's own, and a
  warning when text and background are too close to read.
- Export a passage as Markdown, a citation, plain text, a file or a printed
  sheet; export and convert a whole translation, a testament or chosen books,
  as one file, gzipped, or a compressed zip — with or without Strong's
  numbers, headings and cross-references, with the reader's notes, compact or
  readable — always carrying the copyright.
- Help and a guide that answer questions about the app in the reader's own
  words, in English, Norwegian or Burmese, with the button that does what was
  asked — one knowledge, asked from the Help page, the Guide pane or `?` in
  the palette; it adapts to the answers a reader uses, on the device only.
- Import the reader's own translations — this app's JSON, USFM, USX, Zefania,
  OSIS, USFX, browserBible, a spreadsheet, or a whole eBible.org archive, with
  Strong's numbers and morphology kept — checked against the canon
  exactly as a published one is. Nothing is uploaded anywhere.
- A report on how each translation differs from the canon, and a way to look a
  translation over for faults.

### Workspace

- Tabs that reorder, detach into floating windows and dock back; parallel panes
  that swap; sidebars whose panes move between sides and rows, or into a
  workspace tab; a ribbon the reader arranges. Everything reopens as it was left.
- Tabs and panes that do not fit go behind a `⋯` button that counts them.
- Dark and light themes, following the system or chosen, with an accent colour
  of the reader's own; text on the accent keeps its contrast in both themes.
- Interface in English, Norsk bokmål and Burmese, following the device or
  chosen in Settings.
- Phones and narrow windows: sidebars become drawers, the status bar becomes a
  floating navigation pill, and controls get room for a finger. Pages lay
  themselves out by the width of their pane, so a wide window with both
  sidebars open is handled like a narrow one.
- Settings, every one with a sentence saying what it does, exported and
  imported with the reader's notes, bookmarks and projects.
- Help (opening on a question), Shortcuts (generated from the commands),
  About, Data and formats, and a Welcome shown on the very first run.
- Nothing fails silently: a feature that cannot start is named, a full quota
  says what to do, an incomplete download offers Download again, and an app
  that cannot start offers Try again and Erase stored data.

### Desktop

- No title bar of its own: the tab band is the top of the window. On Windows
  and Linux the window buttons are drawn in the band's colours; on macOS the
  traffic lights sit inset in it. The empty end of the tab strip is the handle
  to move the window.
- Built with Tauri: the system's own webview, so the installers are a few
  megabytes. Windows installer; macOS disk image for Apple silicon and Intel;
  Linux AppImage, `.deb` and `.rpm`. Software centres list the app, so it
  uninstalls like any other.
- Updates itself: a signed update is checked, installed and the app started
  again (Windows, macOS, AppImage); a `.deb` or `.rpm` is left to the system's
  package manager.

### Phones

- Android and iOS apps from the same build, for Google Play and the App Store.
- A phone's own layout: a tab bar, large titles, sheets that follow the
  finger, pages turned and taken back by a swipe, Search and the Library as
  whole pages, two translations side by side when the phone is on its side,
  text size by pinching.
- Coming from the earlier Lai Siangtho, the translations already downloaded
  and the highlights, notes and bookmarks made in it are brought over on the
  first start (`docs/bring-over.md`).
- A folding phone: the place kept as it opens and closes, two readings
  meeting at the fold or the sidebar and the reading either side of it, a
  desk on the lower half when it stands half open, and the layout kept
  clear of what the system keeps of the screen (`docs/fold.md`).

### Accounts and the website

- laisiangtho.com, served by a Cloudflare Worker (beta.laisiangtho.com from
  the `dev` branch), with privacy and contact pages.
- Sign in with Google, GitHub or Apple; the apps sign in by a code approved on
  the website. An account can be deleted, in the app or on the site.
- Signed in, everything a reader makes (notes, bookmarks, highlights, plans,
  projects and the rest) is the same on every device (`docs/sync.md`).
- Workspace for owners and admins: Members, Inbox, Overview of the app's use
  (counted in Cloudflare Analytics Engine, no Google Analytics), Groups,
  Corrections and site settings.
- Test accounts for trying the site at every level, and invites by email or
  link.

### Reading together

- Reading groups: a conversation around a reading plan, with today's reading
  at its top and the text beside the chat; prayer requests; open groups that
  can be found, private ones by invite; Report and Hide.
- Inviting: a join code to read out (`KX7M-4QPA`), the share sheet, a QR code,
  people already known from other groups, or an email address; nobody joins
  without saying yes.
- Corrections to a translation suggested from a verse and answered by the
  site; accepted ones go to the translation's source.
- Notifications with a bell, Web Push to browsers, and a daily reading
  reminder.

### Web

- Installable, works offline, and waits for the reader to choose Reload before
  a new version takes over, so assets from two builds never mix.

### Releasing

- A commit whose message starts `release:web`, `release:desktop` or
  `release:all` builds, tests and publishes: the web build to
  laisiangtho.github.io, the installers to a GitHub release titled with the tag
  and described by the commits since the previous one.
- Release files are named `LaiSiangtho.<os>.<arch>.<ext>`, so each has a
  permanent link to the newest release, for example
  `https://github.com/laisiangtho/scripture/releases/latest/download/LaiSiangtho.win.x64.exe`.

- The phones' builds go to Google Play and the App Store from the `App`
  workflow, and are moved between tracks, sent for review and released by
  one command line in the `Run` workflow (`docs/releasing.md`, "The store
  builds"); the listings and their pictures are kept in `store/`.

---

## Releases

### Unreleased

#### The stores

- **Norwegian on the App Store.** The iOS and the macOS listings in
  Norwegian (`store/app-store/no/`), and `apple listing` sends every
  language's folder, where it knew only English.

#### Desktop

- **The Mac App Store's listing.** Its own description, keywords,
  promotional text and notes for review (`store/app-store/en-US/mac/`),
  seven pictures of the desktop's layout in a Mac's window
  (`store-shots.mjs --only mac`), and `--platform mac` on the App Store
  commands, which before knew only the iOS app (`docs/releasing.md`, "The
  Mac App Store's listing"). Builds are now read per platform: the two
  apps may share a build number.
- The desktop apps carry the Bible-cover icon: the icons kept in the
  repository for them were still the candle's, which the phones' builds
  replaced on the way and the desktop's did not.
- **A build for the Mac App Store.** The desktop app can be built sandboxed
  and without its own updater, under the iOS app's identifier, and sent to
  App Store Connect for TestFlight on a Mac (`docs/releasing.md`, "The Mac
  App Store build"). First sent on 22 December 2026 (build 277).
- A macOS build to try without a release (`test-mac` in the App workflow).
- **A Mac's window without a strip of its own.** The 28-point strip that
  stood above the band for the window's three buttons is gone: the buttons
  stand over the band's first corner, level with the tabs, and the band
  starts after them with the app's menu, then the sidebar's tabs or the
  readings'. The corner under them still moves the window. Not yet seen on
  a Mac: the places are measured in a browser told it is one
  (`test/e2e/mac.test.mjs`).

### 26.12.21.275 — 21 December 2026

The first release of this application to phones: in production on Google
Play and ready for distribution on the App Store on 22 December 2026, in
place of the earlier Lai Siangtho (1.2.7), whose translations, highlights,
notes and bookmarks it brings over. Builds on the way to it reached the
stores from 26.12.10.227 (11 December). laisiangtho.com serves the same
version from `master`. The desktop installers are not part of this release:
the newest of those is 26.10.18.1.

Everything since 26.10.18.1, newest first.

#### Reading groups (behind the site switch `groups.enabled`)

- **Inviting people:** from a group's info, *Invite people* asks people the
  leader already shares another group with, by name and the groups in common,
  or an email address typed whole. Nobody's address is shown to a leader, and
  the answer is the same whether an address belongs to a member or not. The
  one asked sees the invite above their groups and in notifications, with
  *Join the group* and *No thanks*; an emailed link lets someone new sign up
  even with sign-ups closed. At most 40 invites a day, 15 by email.
- **Join codes:** eight capitals and digits, shown as `KX7M-4QPA`, typed in
  *Find a group* in any case; *New code* makes another. *Share* through the
  phone's share sheet, a *QR code* to scan from the screen or save as an image
  to print, and *Copy*.
- **Notifications:** a list with a bell (answers, prayers, asking to join, let
  in, invited, corrections answered, a group listed or paused), Web Push to
  browsers, and a daily reading reminder at the reader's hour.
- **Corrections to the texts:** suggested from a verse's menu, answered in the
  Workspace with a note the reader sees in Account, and exported for the
  translation's source. A correction never changes the text in the app.
- **Open groups:** *Private*, *Asks to join* or *Anyone can join*; open ones
  appear in *Find a group* once the site has looked at them (Workspace ›
  Groups), with reports passed on there.
- **Prayer requests:** *I'll pray* and *I prayed* with a count, answered by the
  one who asked; for the leaders only, or without a name, as the group allows.
- **The group as a conversation:** today's reading at the top with the week
  around it, the text beside the chat, a pinned verse or message, *What stood
  out* from a verse, reactions and answers, and *Today* across every group.
  Marks drawn from each group's name; the columns resize by dragging.

#### Accounts, the website and the Workspace

- **Members sort by any column**: name, level, sign-in, apps, joined, last
  seen; pressed again, the other way.
- **Test accounts:** owners and admins mark an account as a test one, and on
  beta add test people and sign in as them, with the way back on the account
  button (in the apps too). Test accounts are left out of counts and *Find a
  group*, and removed together.
- **Invites to the site** by email (Cloudflare Email Service) or a link, at a
  member's or an admin's level.
- **Overview of the app's use** counted by the app itself in Cloudflare
  Analytics Engine: readers, reading time, devices, cities, a live view; owners
  choose what is counted, each admin arranges the Overview. Google Analytics is
  gone.
- **Members** in one line each, last seen by use, apps by kind, actions in a
  menu; the **Inbox** of messages from the contact page.
- **Sign in** with Google, GitHub or Apple on laisiangtho.com; the apps sign in
  by a code approved on the website. Delete the account in the app or on the
  site. Privacy and contact pages.
- **The website** is a Cloudflare Worker: beta.laisiangtho.com follows `dev`,
  laisiangtho.com stays on the old site until it is ready.

#### Reading

- **What you make, on every device.** Signed in, your notes, bookmarks and
  highlights, your reading plan and memory verses, projects, the study
  board, card templates, ink, and how you like the text set (theme, font,
  highlight names and the rest) are kept with your account and are the same
  on every device you sign in on: sent a few seconds after a change, fetched
  when the app opens or comes back to the front, and waiting when there is
  no network. A deletion on one device removes it from the others. Of two
  edits to one note the later is kept; a plan, a board or a chapter's ink is
  kept whole, the later one. Sizes, the place you are reading and the
  arrangement of panes stay with each device. The Account page says when it
  last synced and has *Sync now*. Only you can read what is kept; it goes
  with the account when it is deleted.
- **Files fetched through the site arrive whole.** A file its source sent
  compressed was passed on with the compressed size as its length, which
  could cut it short; the length is now passed on only for a file sent as
  it came.
- **One menu from the menu key in every browser.** Firefox sends its menu
  event at the key's release, so the app's own stand-in for Safari could
  open a second; it now waits for the release and sends one only if the
  browser sent none.
- **iPhones: Back in its place, a verse keeps its tint.** On a page opened
  from a list, the bar's Back and title no longer stay 28px to the side
  after sliding in; a verse pressed stays tinted while its sheet is up, and
  the verse tip keeps pointing at its number.
- **Menus from the keyboard in Safari.** The menu key and Shift+F10 open a
  passage's, a row's or a tab's menu under the focused element in Safari too,
  which sends no menu event for them; the source view fills its pane there,
  and the phone's Books list starts below its controls.
- **Links into the app (docs/deep-links.md).** A passage has a readable
  address: `/john/3/16`, `/john/3/16-18`, `/1-samuel/17`, read back from any
  of the canon's abbreviations, the book's number or `3:16` too
  (shared/passagepath.js). The website answers it with the app's page opened
  on the passage, titled and previewed as the passage ("John 3:16 · Lai
  Siangtho") in a message or a post. *Copy link* gives that address. Group
  invites are `/g/{code}` and emailed ones `/gi/{token}`. The apps open
  these links themselves (tauri-plugin-deep-link): Android App Links and iOS
  Universal Links for laisiangtho.com and beta, the site publishing what each
  system asks for, and `laisiangtho://john/3/16` everywhere, a link that
  starts a second copy on the desktop going to the window already open. One
  router (shell.openLink) takes every kind of link wherever it comes from.
  Android's association names Play's app signing certificate
  (`ANDROID_CERT_SHA256`, beta and live); iOS needs the Associated Domains
  capability on the App ID before phones trust its association; until then
  the links open the website.
- **A right-click menu wherever a passage is named.** A cross-reference, a
  link in a note or the Reference pane, a bookmark, a search result and a
  chapter in the Books pane all open one menu: *Open*, *Open in a new tab*,
  *Read it here*, *Copy reference*, *Copy link* (shell/passagemenu.js; an
  element names its passage with `data-passage`). A Library row offers what
  its buttons and its ⋯ menu do (*Read* first, *Remove* last; *Make available
  offline* or *Get* for one not here; a study set's *Get again*, *Source
  page* and *Remove*). The keyboard's menu key and Shift+F10 open the same
  menus under the focused element, with the focus in them; Shift with a
  press, or a press in a selection, keeps the browser's own menu.
- **Every command its own icon and a name that says what it does.** Icons
  shared by unrelated commands are now each their own: checking translations
  for updates (refresh), checking for a new version (up), exports (share),
  source mode (code), Strong's numbers, the interlinear line (lines),
  shortcuts (key), theme (moon), projects (briefcase), a pane as a tab, the
  card studio (frame), adding a passage to a project (marker), the tour
  (play), welcome (sun), the quick switcher (target), the Links pane
  (anchor), synchronised scrolling, version and build (clock), Study data
  (folder). Only commands that mean one thing still share one: the three
  imports, the two exports, and a feature with its own pane. Names read out
  of context now say what they act on: *Close tab*, *Detach tab*, *Text and
  layout*, *Mark this chapter read*, *Add from a file*, *Version and build*.
  A browser test keeps both true.
- **Library rows: each translation as a small book.** The filled square
  with a short name read as a button. It is now a book: the short name on a
  cover in the translation's own colour (one of eight muted ones, the same
  wherever it is listed), a spine down the left and the page edges on the
  right once it is on this device, an outline until then, and the red ribbon
  of the app's mark on the one being read. It takes no hover and no pointer.
- **Study data: one row for each set, and Nave's at last.** The Study page
  listed a set twice once it was here (what it holds, then the publisher's
  edition again with *Get again*), each offer behind a download mark that did
  nothing. Now each is one row: *Get* until it is here, then what it holds
  and a menu with *Get again*, *Source page* and *Remove*; a set from a file
  of one's own is a row of its own. Nave's Topical Bible could never be got:
  ccel.org sits behind a browser check (bunny.net) no app can pass. The
  catalog repository now holds it as `study/nave.json`, where *Get* finds
  it. A topic in parts keeps them: each of Nave's headings with its own
  verses ("Lineage of", "Marriage of", a heading under a heading indented),
  where they used to run together with the words between them cut out; the
  Reference pane shows them in order, and "See ARBITRATION" opens that
  topic. A topic's verses as a whole still file it by verse. CCEL's titles
  lose their closing full stop.
- **Library's language list, finished.** A press anywhere in the list keeps
  it open (it used to take the field's focus and close it); only its rows and
  switches act. A language is found by every name it has: the source's, its
  English name, its name in the app's language and its own (from the
  browser's language data), so "burmese", "myanmar", "my" and "မြန်မာ" all
  find one language, shown with its own name beside the source's where the
  browser has it. The order is two quiet words, *A–Z · Most*, the one in use
  underlined. The field and its list share their corners and left edge. On a
  phone, the pages' segmented control fits its track again (a desktop height
  had reached it), and a row's source keeps its own colour.
- **Library: one bar, short names, a proper language list.** The band is one
  row again, every part one height (32 px), the filter no wider than it needs
  (at most 340 px). Pages and sources are single words: *Installed*,
  *Translations*, *Study*; *Link* and *File* (their full sense stays in the
  tooltip). The languages open as a narrow list under the field, not a wide
  grid: the reader's own as chips at the top, the rest one to a row with the
  letters held in view as it scrolls, and *Show n translations* once
  something is typed. On a phone they are a sheet of their own that rises
  over the dimmed page, with its own field holding the keyboard, *Done*, and
  an A–Z index down its edge. Typing matches names and languages only, so a
  publisher's name ("Bible Society of Myanmar") no longer pulls in other
  languages.
- **Library › Translations: every source in one list, and languages from
  the field.** *All* (now the first source, and where the page opens) lists
  the Lai Siangtho catalog, getBible and eBible.org together by language,
  the reader's own first; a translation more than one has is listed once,
  from the catalog before getBible before eBible.org, tagged with its source
  and naming the others. Pressing the filter opens the languages under it
  (over the keyboard on a phone), each with how many translations it has,
  in either order: the reader's own then A–Z, or most translations first, a
  switch at its foot that is remembered. Typing narrows languages and
  translations together; Enter or a press picks a language, which stays in
  the field as a chip (× or Backspace clears it) and across a change of
  source. Arrow keys move through the list; Esc or a press elsewhere closes
  it. eBible.org's list now keeps each language's own name (עברית beside
  Hebrew) for the next time it is read.
- **Library: *Get more* is now *Translations*** (Oversettelser, Teikhiatna
  te, ဘာသာပြန်များ).
- **Imported cross-references in the translation's own numerals**: under a
  verse, an OpenBible.info link reads ကမ္ဘာ ၂:၄ in a Burmese translation, not
  ကမ္ဘာ 2:4. The numerals are the translation's own table, or its
  language's where the file carries none, as the breadcrumb already was.
- **Long source lists show everything**: eBible.org's 1,300 translations
  were cut at the first 150 rows, which left most languages out and could
  stop part-way through one. The list is now grouped first, the reader's own
  languages on top, and drawn a batch of whole languages at a time, the next
  as the reader scrolls near the end (or presses *Show more languages*).
  Every language is reachable, and each heading counts all of its own. The
  warning that eBible.org may refuse a web page is gone with the refusal.
- **eBible.org on the web and the installed web app**: its translations now
  download in a browser too. eBible.org does not let a web page read its
  files, so the website fetches them on the page's behalf
  (`GET /api/fetch`); nothing is stored by the site, and Cloudflare's own
  cache keeps a file for up to a day, so eBible.org is asked about once a day
  per region rather than once per reader. Any other address that refuses a
  web page goes the same way for a signed-in member. Only files a
  translation comes as, up to 64 MB, from the site's own pages, 30 a minute
  per address. The apps still download directly.
- **Read aloud in the system's media controls**: the lock screen's player,
  a keyboard's media keys, and the buttons of headphones, a car or a watch.
  It shows the verse, the translation and the chapter's own art; next and
  previous go a chapter at a time (previous goes back to the chapter's start
  once a couple of verses are read); the bar is the whole chapter, worked out
  from how fast the voice reads, and dragging it goes to a verse. With
  Chrome's online voices on a desktop, the controls stay with the reading
  rather than going to Chrome's speech extension at every verse.
- **Read aloud on Android and iOS goes on with the screen off**: the phone's
  own player reads whole chapters, on the lock screen, in the notification
  shade or Control Centre, from headphones and a car; it pauses for a call
  and when headphones are pulled out. Built only on what each system has.
- **The art of what is read** is drawn from the app's mark and the chapter:
  the silver cover and red ribbon, a ring with a stroke for each of the
  book's chapters and this one in red, the chapter's number and the book.
- **The chapters go round**: before Genesis 1 comes Revelation 22, and after
  it Genesis 1 again, by the keys, the buttons and the finger.
- A slimmer Library icon: books as upright strokes.
- **Highlight colours with names**, the same on every device; ink stays on its
  verse.
- **Read aloud** lights the verse being read, shows a player, and goes on into
  the next chapter; says when it cannot read the text on screen; voices
  filtered by language.
- The verse menu on the right mouse button; tabs keep their own chapters.
- Reading text from 10 to 96 px.
- The window's bar takes the frame's colour, following the theme.

#### Phones

- **An iPhone Duo, as its simulator shows it.** Closed, the system keeps a
  column down the right of the screen for the camera, clock and battery: the
  whole layout now stands beside it instead of running under it. Open, the
  row of tabs ends before the clock's corner, and half open with the sidebar
  showing, the sidebar is the first page and the reading the second, with
  nothing across the fold. iOS tells the page what the system keeps and
  where the screen divides; a Simulator workflow pictures the app on an
  iPhone, an iPad and a Duo closed, flat and half open (`docs/fold.md`).

- **From the earlier version, the reader's place too.** The first run after
  an update from the earlier Lai Siangtho already brought its translations,
  highlights, notes and bookmarks; it now also opens at the chapter that
  reader was at, in the translation they were reading and the one beside it.
  *Settings › Storage › From the earlier version* brings over again by hand,
  for a translation that failed the first time (`docs/bring-over.md`).
- **The first tab joins the page on a narrow screen.** With the buttons
  before the tabs gone, the first tab stood over the page's rounded corner
  and the curve at its foot met nothing; it now clears the corner as the last
  tab does. In the store pictures the clock and the battery are level with
  the island (and an Android phone's camera).
- **A phone that folds.** Opened or closed mid-chapter, the reading stays
  at the verse it was at (it was several verses on: the same holds for a
  device turned on its side or a window resized). Where the fold is known,
  two translations side by side meet at it with nothing under the crease,
  and a device standing half open has the reading above and a desk below:
  the chapter before and after, read aloud, the text smaller or larger
  (`docs/fold.md`). The iPhone Duo has pictures for both its screens; its
  own app does not yet know where its fold is.
- **The phone's layout on a wider touch screen.** An open folding phone or a
  small tablet takes the tablet's layout by its width; *Phone layout on this
  screen*, in Settings on such a screen, keeps the phone's.
- **A tablet keeps clear of the system's bars.** On an iPad or an Android
  tablet the tab strip started under the clock and the battery, and the bar
  at the foot ran under the home indicator; the layout now starts below one
  and ends above the other, and so do the side drawers. On a Mac the empty
  band between the title strip and the tabs is gone.
- **Store pictures show the app edge to edge:** the screen is drawn under the
  clock as on the device, not below a band of another colour.
- **The verse tip stays with the reading.** Pressing a tab before *Got it*
  left the tip over Settings, Search and every other page; it now goes with
  the reading and comes back with it.
- **The Library's Get and Update buttons have names** for a screen reader,
  each saying what it gets; on a phone they were a word drawn by the
  stylesheet, which names nothing.
- **The bar of books, finished.** In a right-to-left page the part under the
  finger is the one gone to, and the arrow keys follow the page's direction;
  the keys step from the book last gone to; a bubble is never left behind
  when the results are drawn again under a finger.
- **The ink's tools are not laid over the side-by-side strip**, which gives
  way while they are up.
- **The reading strip says "Side by side"** while no second translation is
  open, short enough to be read whole on a phone; the sheet keeps "Read
  another alongside".
- **The bar of books in Search is a way through them.** Pressed and moved
  along, as the letters down the side of a phone's contacts are, it takes the
  list to the book under the finger, with the book's name and verses in a
  bubble over it; it stays in sight under the field as the list scrolls, and
  the arrow keys go book by book.
- **Search scrolls with the keyboard up.** While the field had the
  keyboard, every scroll of the list under it set the field's caret again
  (the fix for iOS drawing it below a held field), and a focused field's
  caret set during a scroll makes iOS, and Android, bring it back into view:
  the list would not move under the finger. The caret is now placed again
  only once the list is at rest, and the list has room for its end above
  the keyboard.

- **The head's buttons are plain at rest.** Away from the reading, Back and
  a page's own buttons (Library's + and refresh, More's Settings, a group's
  search) are just their icons while the page is at its top; the round
  backing fades in (0.2 s) once the page runs under them, and goes again at
  the top. The reading, a canvas and a group's conversation always have
  something under their head, so theirs keep it.

- **Swiping back in Groups shows where it goes**: the conversation under its
  info or reading, the list under a conversation or Find, drawn as the
  finger takes the page, as a list is under a page from More; a page's large
  title now goes with it.
- **Search, Library and More have buttons in their bar** like every page:
  Search opens the Books, Library adds a file and checks for updates, More
  opens Settings; their titles stand under the bar's row, at the same
  height as every page's.
- **Writing in a group**, as a messaging app has it: the box is one rounded
  container holding +, the words and Send, one line that grows with what is
  written, sitting right on the keyboard with the newest messages above it;
  it keeps the keyboard after Send for the next message. The group's page
  now ends where the keyboard begins (it kept the full height under it
  before, which hid the box): Android's browsers and app resize the page
  themselves (interactive-widget), and on iOS the page is fitted to what
  the keyboard leaves, and put back after iOS 26 leaves it panned. A group
  opened on a phone no longer brings the keyboard up by itself. Messages
  are softer bubbles with a light shadow, their pointed corner at the top
  beside the name and face; the conversation fades at its top and foot,
  and the list of groups runs out softly above the tab bar.
- **Groups on a phone on its side**: the list and the group side by side;
  the group starts at the very top, beside the tab bar, with its name, Info
  and the day's reading in one row, and the rest of the height for the
  conversation.
- **Today, beside the list of groups**, no longer repeats the groups: it has
  the day's passages, each once with the groups that read it and a Read
  button, and the verses the groups are holding up.
- Library's bar: check for updates has the refresh arrows; More's Settings
  button opens Settings.
- **One head on every page**: the large title in the middle, as big as a
  tab's, rising into the bar as the page scrolls and settling whole or in
  the bar when let go; nothing behind the bar at rest, a glass fade once
  the page runs under it. Back is one round button in one place on every
  page, Groups and the Inbox included, and a swipe from the edge takes any
  of them back. In a group the name is the title (Info opens the info), a
  long conversation keeps it in the bar, and messages are at the reading's
  size. A test walks every page and fails if a Back or a title is out of
  place.
- **Groups fit the phone**: choosing a passage, inviting people, the join
  code, a new group and the readings open as the phone's own sheet, with its
  title and Done, not as boxes over the page; with the keyboard up the
  conversation stands above it and still scrolls; the group's info has a
  Back that can be reached under the status bar, and Back looks and sits as
  it does everywhere else; Android's Back steps back within a group.
- **New icons for Read and Groups**: a book with a page turning, and three
  people gathered round an open book; the tab bar's icons all drawn in the
  same fine line.
- **Every choice of a few slides**: the Books sheet's testaments, a group's
  dialogs, the Workspace's levels and the composer's modes have the thumb
  that slides and can be dragged, as the others did. Pressing New Testament
  moves the list once and marks Gospels once, with nothing drawn anew on the
  way.
- **One box for a field and its button**: a group's join code, an invite by
  email and the searches in Groups.
- **Groups in the tab bar**: Read · Search · Library · Groups · More, with a
  dot while messages or an invite wait. Study moves to the top of More as
  tiles. Signed out, or without groups, Study keeps its place.
- **Groups as a tab of their own**: a large title with Find and Start beside
  it; an open group has one bar (its mark, name, people and today's
  reading), and the tab bar steps aside for the composer.
- **Sheet heads** in three places on one line: actions at the start, the name
  in the middle with a line under it, Done and other actions at the end,
  each a quiet pill or circle centred on the name's line.
- **The Books sheet**: Old and New Testament, a row of the kinds of book
  (Law, History, Poetry…) that goes straight to each and slides by finger,
  mouse or wheel, both held in the sheet's head; the row holds the kinds of
  both testaments, and a kind pressed brings its testament along; every book with its number,
  1 to 66, and its chapters; the book being read is marked.
- Groups on the phone draw to the screen's edges with no fade over their
  heads or the composer; Find and Start are plain icons.
- **Android and iOS apps** built and sent to the stores from the App workflow
  (Play internal testing, TestFlight), store listings kept in the repository.
- A phone's own layout throughout: tab bar with the dock, large titles, sheets
  that follow the finger, Back that slides the page away, Search and the
  Library redesigned as whole pages, two translations side by side on its
  side, text size by pinching, the board, graph, card studio and projects as
  places to work.

#### Desktop

- **Text and layout stays where it was opened.** Choosing *Plain* for words
  with Strong's numbers, or leaving it, sent the panel to the top corner of
  the window: its hint changes from one line to two, and the panel was placed
  again by a status bar button that had since been redrawn.
- **Tauri 2.13** (crates and CLI 2.13.1), now that its dialog plugin (2.9)
  has followed it to the newer GTK bindings; Rust 1.92 or later.
- **The app is now built with Tauri instead of Electron**, and the same build
  makes Android and iOS apps. The app shows the same page in the system's own
  webview, so the downloads are about a twentieth of the size (a 4 MB `.deb`
  where Electron's was about 100 MB). Readers moving from the Electron app
  export their material (*Settings → Your material*) and import it in the new
  one; translations download again.
- **The desktop app updates itself.** *Install and restart* downloads the new
  version, checks it against the release's signature, installs it and starts
  it again (Windows, macOS, AppImage). A `.deb` or `.rpm` is left to the
  system's package manager, with a link to the release.
- On Windows and Linux the window's minimise, maximise and close buttons are
  drawn by the app, at the end of the top band, which still moves the window;
  macOS keeps its own traffic lights.
- **Android:** the Back button steps back through the phone layout — a sheet,
  a menu, a page, then the reading — and leaves the app only from the
  reading. Read aloud uses Android's own voices, since its webview has none.
  *Print a sheet* is not offered on a phone, which has no print dialog.
- Linux packages carry the build of the day in their version (`26.10.18+2`), so
  a second build on one day installs as an upgrade.
- Not carried over: the portable Windows `.exe` and the Linux `.tar.gz`; read
  aloud on Linux, whose webview has no speech (the command says so).

### 26.10.18.1 — 18 October 2026


- A new icon: a lit candle in a disc. The candle is filled, so the mark reads
  on a dark tab bar, taskbar or theme as well as a light one, and a browser in
  a dark scheme shows it with the colours swapped. Android's adaptive icon is
  the disc itself, whatever shape the launcher cuts.
- Fixed (desktop): the window could be led away from the app — a file
  dropped on it, or an address under another app:// host — and the page it
  went to could use the app's bridge to the system. Addresses are now
  compared by scheme and host; the old comparison treated every app:, file:
  and data: address as the same place.
- Fixed (desktop): the update check offered every installed copy its own
  version as an update, by comparing the release tag with package.json's
  three-part version instead of the build's own.
- Fixed: "Print a sheet" never opened on the desktop and printed unstyled on
  the web. The sheet is now printed from a hidden frame, with its styles
  applied in a way the app's content policy allows.
- Fixed: saving a chapter's notes in source mode deleted the old notes before
  writing the new ones, one by one; a failure on the way lost them. It is
  now one transaction.
- Fixed: what was typed in the last moment before a note, the composer or a
  project closed — or the window did — was dropped instead of saved. A name
  typed into one project just before switching to another no longer renames
  the other.
- An action that fails after its button was pressed (a clipboard that
  refuses, a full disk) now says so, instead of failing without a word.
- Web: a new version reloads every open tab of the app, not only the one
  where it was accepted, and is cached past the browser's own HTTP cache, so
  an offline start never pairs one build's page with another's files.
- Desktop: saving a file offers its own type (Markdown for a passage), a
  download that redirects off https is refused, and one that stops sending
  is given up after 30 s. Electron 44.9.0.
- The palette tells a screen reader which entry is selected, has a label,
  returns the focus where it was when closed, and its key hints are in the
  interface language. The interlinear line carries a language tag instead of
  a language name.

- Words that carry a Strong's number have one setting with four looks, in
  place of two switches: **plain** (nothing marked), **quiet** (a faint
  dotted line, for reading), **marked** (a tint and an underline, the
  default) and **numbers** (the number beside each word). The button in the
  status bar names the look in use and opens the four; the Text box and
  Settings offer the same choice. None of the looks moves the text. Settings
  saved with the two earlier switches are carried over.
- The Text box is arranged by what a reader is deciding: the type, the verse
  layout, then what is shown in the text, each with a line saying what it
  does and a sample of each look for marked words.
- A translation's information card lays short facts out as tiles with an
  icon each, and gives anything that is a sentence — what it contains, the
  overlays added to it, what differs from the usual text, the licence — the
  full width under its own heading.
- On a phone the Search and Library pages are whole pages like the reading
  page: the bottom bar leaves while scrolling down and returns on the way
  up; the search field stays at the top as a floating capsule once the
  results move under it, and the Library filter drops in the same way after
  the heading has scrolled away.

- Messages stay on screen while the pointer is on them, and while part of
  their text is selected; their words select and copy like any text. Left
  alone they go as before, resuming from the time they had left.
- `scripts/lexicon.mjs` builds the two lexicons the app fetches
  (`lexicon/strongs-h.json`, `lexicon/strongs-g.json` in the catalog
  repository), from Strong's own dictionaries by default — public domain,
  free to host — with a short gloss for each entry. The Greek entries whose
  definition Open Scriptures' edition filed with the derivation (θεός among
  them) are put back.
- Lexicon entries may carry a `gloss`; the interlinear line and the word
  study use it. A STEPBible lexicon imported by hand gives its own glosses.
- Verse numbers are mapped between English Bibles and the Hebrew Bible
  (Malachi 4:1 is Hebrew 3:19, a psalm's title is Hebrew verse 1): the word
  study and the interlinear line find the original's verse, and the word
  study says where it is ("Malachi 4:1 = 3:19"). The table comes from
  STEPBible's TVTMS (CC BY 4.0) through `scripts/versification.mjs`.
- Study data, a third page of the Library: cross-references, topical indexes
  and Bible dictionaries, got from their publishers in one press
  (OpenBible.info's cross-references, Nave's Topical Bible, Easton's Bible
  Dictionary) or added from a file — OpenBible.info's text file or zip, a
  CCEL ThML reference work (asked whether it is a dictionary or a topical
  index), or the app's own JSON.
- Imported cross-references show under each verse, the most voted first and
  the rest a press away, mapped to a Hebrew-numbered text's verses; the
  cross-reference setting covers them.
- A Reference pane: a dictionary searched and read, its verses as links that
  open and peek; the topics the chapter being read is filed under, or any
  topic searched for. From the palette, `define grace` and `topic prayer`.
  The word study links to the dictionary's article on the word when there is
  one.
- Messages can carry several buttons and say what to do next: an installed
  translation offers *Read it*, imported study data *Show*. A web address in
  a message is a link. With buttons, the text keeps a readable width and the
  buttons go under it on a phone.
- A failed download says what happened — no connection, a site that could
  not be reached, a site that answered but does not allow a web page to read
  the file (CORS), or an HTTP error — instead of guessing, with *Open the
  page* and *Add the file*.
- Study data's *Get* uses copies in the catalog repository (`study/`) where a
  web page cannot read from the publisher; the desktop app goes to the
  publisher first. `scripts/studydata.mjs` makes the copies (dry run by
  default).
- The status bar: every item has an icon (Strong's numbers and synchronised
  scrolling had a dot), and each can be taken off and put back like the
  ribbon's buttons — right-click an item, right-click the bar, or Settings →
  Appearance.
- A menu button in the ribbon's corner: Welcome, the tour, Help, shortcuts,
  Settings, the Library, updates, About.
- Words with a Strong's number are a shade toward the accent while the
  numbers are hidden (Reading → Show, or Settings → Reading).
- A walkthrough: a few steps round the screen, each lighting one part. It
  starts once on its own, the first time a new reader has a chapter on
  screen; it can be taken again from Welcome, the menu, the palette or the
  Guide, and kept from starting in Settings → Study.
- The Guide works out answers: the time and the date, how many books,
  chapters and verses (in the Bible, a testament, a book or a chapter), where
  the reading is, what it is, where to begin, the app's version, greetings,
  and "play the walkthrough again". English, Norwegian and Burmese ways of
  asking are all read. What it cannot answer it says so, with what it can.
- The Guide answers from what is on the device: a passage asked for shows
  its words in the translation being read and the imported cross-references
  from it; "who was Aaron", "what is grace" open the imported dictionary's
  article, "verses about prayer" the topical index's entry, with the Guide's
  own answers under it.
- The Library says what a translation carries — both testaments or one,
  Strong's numbers, cross-references, headings — with the counts in their
  tooltips, before it is downloaded where the catalog has the figures, and
  for every translation on the device. `scripts/catalog-content.mjs` writes
  the figures into the catalog's book.json (dry run by default).
- About is a quiet column: the version, what is on the device (with a bar
  for storage), and the sources of the texts, the lexicon, the verse map, the
  grammar and the study data with their licences.
- A phone gets its own shell, after iPhone conventions (step 1 of 3). Five
  places in a floating tab bar — Read, Search, Library, Study, More — which
  follows the reading's scroll and settles when the finger lifts. Over the
  text, as separate pieces of glass: the translation, the passage, the text
  settings and the chapter's menu; they thin out while text passes under
  them. Books and chapters, translations, a verse's actions (with highlight
  colours and every action named) and the chapter's menu arrive as sheets
  from the bottom, pulled down to put away. A swipe turns the chapter. Study
  and More list what the build has; a pane or page opens full screen with a
  way back. History stands in for open tabs. The desktop's tab band, ribbon,
  sidebars and status bar are not on a phone; a window up to 600 px wide is
  one.
- On a phone (steps 2 and 3): Search and Library carry a large title. Search
  waits for the keyboard's Search key — nothing moves while typing — then puts
  the keyboard away; the device's autocorrect, capitals and saved entries are
  off for the field, and it is sized so the browser does not zoom. Settings is
  a list of sections, one open at a time, without the ribbon, status bar and
  tab settings a phone has no use for. The word study, Reference, the Guide,
  notes, links and outline come up over the reading as a half-height sheet,
  pulled up to the full screen. A translation read alongside goes under each
  verse of the first, in one column, and is taken away from the translation
  sheet. The tour counts only the steps a screen will show.
- Phone: a sheet takes the focus when it comes up and gives it back when put
  away; what is behind it is out of reach of a keyboard and a screen reader
  meanwhile, and a sheet put away is out of reach itself. The handle is a
  button that raises and lowers a sheet, for those who cannot drag. A sheet
  stands on top of the on-screen keyboard instead of under it.
- Phone: the tab bar and the controls over the reading are no longer rebuilt
  at every repaint, which took the focus from them. The tab bar is a
  navigation landmark with the current place marked; reached by keyboard
  while slid away, it comes back.
- Phone: a swipe that starts at the screen's edge is left to the system's own
  back gesture, a slow drag does not turn the chapter, and a press on a
  cross-reference or a footnote no longer moves the tab bar.
- Phone: Settings has one Back button, which leaves a section before it
  leaves the page. A study pane's sheet is put away when a link in it goes to
  another passage; a pane left open from Study no longer keeps the word study
  from coming up as a sheet.
- Phone: touch targets of at least 44 px; solid surfaces where the system
  asks for less transparency, drawn edges under forced colours, arrows that
  turn with a right-to-left interface.
- The walkthrough says each step to a screen reader, gives the focus back
  where it was, its arrow keys follow the direction of the text, and the
  step about the phone's tab bar brings the bar into view.
- Fixed: the cross-reference line under a verse and the Guide's passage card
  could print the word "null".
- Fixed: imported cross-references were numbered by the Hebrew verse map only
  in the Old Testament check, leaving out books past Malachi in a translation
  that numbers differently.
- Fixed: Settings' "All notes" opened nothing. A search result opened from a
  book's group used what was in the box, not what had been searched for.
- Fixed: study data removed and got again in one sitting could answer from
  the set that was removed. A whole-chapter topic showed as "verse 0".
- Fixed: the Guide took any question with "tour" or "walk" in it for a
  request for the walkthrough.
- Failures that were kept quiet are said: interlinear and cross-reference
  lines that could not be read, the Reference pane, the history and the
  walkthrough's record.
- Interface languages are fetched when chosen. English and Norwegian stay
  part of the app; Burmese and the new Zolai (Tedim) are downloaded from the
  catalog repository's `locale/` folder the first time one is chosen in
  Settings, kept on the device, and read from there at every start. A device
  set to a language the repository has is offered it once. The main bundle is
  about a fifth smaller. `scripts/locale.mjs` checks the files and writes
  their index.
- Zolai (Tedim) interface, a first draft awaiting review by a native reader.
- The nine catalog translations the app refused now install. What can be
  read is kept and what is wrong is said, in the Library before and after
  downloading and in the translation's information: books outside the 66
  left out, book names that do not line up with the books replaced by the
  standard names, books that are a copy of another left out, verses without
  text, and joined verses also given on their own.
- Phone: the Library and Study data are lists in the phone's own style — a
  segmented control for the three pages, the sources as a row of chips, and
  each row with one thing to press at its end.
- A reference is written the same way everywhere (bookmarks, notes, cards,
  plans, memory verses, compare): the translation's book name and its own
  digits. Sizes are written one way too ("837 KB", "8.4 MB").
- Removed: 31 interface strings and 44 style classes that nothing used,
  among them the styles of the old verse sheet and window buttons.
- Phone: every page has the whole screen, as the reading does. A page
  scrolls under the controls at the top and the tab bar at the foot, and the
  tab bar gets out of its way going down; no band is kept for either. The
  Library's large title, its pages, sources and filter are the top of the
  page and leave with it instead of holding the upper half of the screen. A
  page's title is said once, by the controls over it.
- The interface language is chosen from a list, not a row of buttons, so it
  takes any number of languages on any screen: what is on the device first,
  then what would be downloaded.
- A new reader starts with the page alone: neither sidebar is open until
  there is something for it to hold. The Books side opens by itself when the
  first translation can be read; the study side opens when a pane in it is
  asked for. The ribbon and the status bar are as before, and an existing
  install keeps its layout.
- Overlays: Strong's numbers and cross-references that the catalog
  repository keeps beside a translation (`strongs/`, `refs/`) are laid over
  it when it is installed. References that are not a draft come with the
  translation. Strong's numbers that are a draft are said to be one on the
  translation's row before it is downloaded, offered once it is installed,
  explained before they are added, and marked as a draft afterwards; either
  kind is taken off again from the translation's menu. A newer overlay shows
  as an update. The translation's information names the method and the
  sources. First data: Lai Siangtho 1977 (Tedim).

### 26.10.01.3 — 1 October 2026

- A new icon: an open book with a red ribbon, one colour, no background, so
  it reads at the 14–20 px the app and the browser draw it at. Desktop icons
  are set in from the edge; Android's adaptive icon sits on a tile.
- The app's mark is gone from the ribbon's corner, the status bar and the
  phone's top band. The corner stays as the window's drag handle.
- A sidebar pane can be opened as a workspace tab — right-click its tab, drag
  it onto the tab band, or *Open a pane as a tab…* in the palette. It is the
  same pane, moved, with whatever it was showing; closing the tab puts it
  back. Settings → Reading → *Panes as tabs on narrow screens* opens every
  pane this way where the sidebars would be drawers.
- Fixed: double-clicking a tab to detach it, as documented, never worked.


### 26.10.01.2 — 1 October 2026

- The app describes itself in its listings: the web page and its install
  manifest carry a description and categories, and the Linux software-centre
  entry lists what the app does.
- The Library's empty "Yours" list names every format it reads, browserBible
  and USX included.
- README rewritten to open with what the app does and how to get it;
  `docs/roadmap.md` added.

### 26.10.01.1 — 1 October 2026

Hebrew and Greek, for reading closely:

- browserBible zips (eBible.org's `<id>_browserBible.zip`) are read: chapter
  pages, headings, poetry lines, Strong's numbers and morphology. The
  `index/` and `indexlemma/` folders are noted and not read — the app builds
  its own index from the text it keeps.
- Morphology codes are kept on import (OSIS, USFM, USX, Zefania,
  browserBible) and written back on export.
- STEPBible's lexicons, TBESH (Hebrew) and TBESG (Greek), import as files;
  a plain number finds its first sense and says which senses there are.
- Word study (right sidebar, "study H430" in the palette, or "Study this
  word" from a pressed word): the original word in that verse with its
  morphology written out, the lexicon entry, and the translation's words for
  the number with counts and verses. Each section says what is missing and
  where it comes from.
- Interlinear line (Reading → Show, or the palette).
- A word with several Strong's numbers shows them all, and the popover
  offers each.
- Help and the Guide are one knowledge in three views: Help in the
  workspace starts with a question and lays out every topic below; the Guide
  pane is the same answers as a conversation; "?" in the palette lists the
  answers as rows under the question.

Found by testing with real downloads:

- Fixed: a browserBible zip imported through the Library failed with
  "$.info.language.text: expected string"; the language typed in the dialog
  also lost the right-to-left direction info.json states.
- Fixed: the Strong's popover could show the word "null" where an entry had
  no transliteration or part of speech.


### 26.09.30.10 — 30 September 2026

Found by running every command, document and pane on a desktop (dark,
light, Norwegian) and a phone (English, Burmese), and every reading layout
with Strong's numbers on and off, one and two panes:

- Fixed: in the List layout, a word carrying a Strong's number stood on a
  line of its own, apart from its verse.
- Fixed: Ctrl/⌘ P while the quick switcher or any list was open fell
  through to the browser and opened the Print dialog; it now opens the
  palette in the list's place.
- Fixed: with the ribbon hidden, its "Add a button" control still hung,
  faded and pressable, off the top-left corner.
- Escape closes a sidebar drawer on a phone (and a phone's back gesture,
  where the browser sends it as Escape).
- A message about a setting replaces the last one about the same setting:
  "Strong's numbers: off" and "on" no longer stand one above the other.
- An empty note opens where it can be written, not in Preview.
- The Library's page and source buttons keep their names when their labels
  are hidden, for screen readers and tooltips.
- A language named in its own script is marked as that language, so it is
  drawn in a face for that script.
- The ribbon's setting described removing a button with an × that no longer
  exists; it now says to drag it to the bin.
- Data and formats says, in the reader's language, that its reference
  sections are in English and why, and marks them as English.

### 26.09.30.9 — 30 September 2026

- The Library takes the Cards page's shape: one band of tools, no title and
  no standing paragraph; storage and catalog facts are a readout with their
  detail in its tooltip.
- Fixed: Strong's numbers appeared as raw codes — `word{H430}` — on cards, in
  the verse of the day, in search results, in exported passages, in the word
  count and when a verse was read aloud. Only the reading surface shows them,
  and only when switched on.
- Numbers an edition uses past the end of Strong's lexicon, like the H9999
  that eBible.org's tagged Judson Bible puts on Burmese particles, are kept
  but never shown as links; a translation's information says how many words
  carry Strong's numbers and which of its own numbers it uses.
- A search for a Strong's number (`H430`) finds the words tagged with it, and
  a phrase is found across a tagged word.
- An export writes Strong's numbers in each format's own markup (USFM `\w`,
  USX `char`, OSIS `w`, Zefania `gr`), and Zefania's are read on import.
- Section headings and cross-references can be switched off, like Strong's
  numbers: from the reading panel's Show row, the palette or Settings.
- An eBible.org read-aloud, Browser Bible or website download is recognised,
  and the import names the `_usfx.zip` to take instead.
- Fixed: in the card studio's panels, every label sat far above its control.
- Fixed: the guide answered "how can you help me?" with a title and nothing
  under it; every answer now says something, and the question has its own.
- Fixed: a whole-word search in Burmese matched a letter inside a word.
- Guide data: searching and regular expressions, from plain words to
  lookarounds, with every example checked against the app's own matcher.

### 26.09.30.8 — 30 September 2026

- The Library is two pages. *On this device* shows only what is here, with
  a button to read each and a menu for the rest. *Get more* brings
  translations in, one source at a time: the Lai Siangtho catalog, getBible,
  eBible.org, a web address, or a file. Every list marks what is already
  here, including the same translation from another source.
- getBible's JSON is a format the importer reads.
- The desktop app downloads from eBible.org and other sites itself; the web
  version says when a site does not allow a web page to download from it.
- The guide can download more answers: an introduction to each of the 66
  books and help written topic by topic, kept offline once fetched. The data
  is schema.org FAQPage JSON-LD in the catalog repository's `guide/` folder.
- "What is John about" finds John, not 3 John.
- Every PNG icon is drawn from the SVG by `npm run icons`, and a test notices
  when they fall out of step. The ribbon in the icons is red, as in the SVG.
- The Library's list-or-grid setting is gone with the page it arranged.

### 26.09.30.7 — 30 September 2026

- Fixed: the boxes in the import dialog could not be typed in — each
  keystroke was replaced by what the file suggested.
- An OSIS file is named from its header title, and a language written right
  to left (Hebrew, Arabic, Persian, Urdu…) is set right to left on import.
- Your own translations are listed under the name you gave them.

### 26.09.30.6 — 30 September 2026

- **Compare a verse in every translation** on the device, in one sheet, from
  a verse number or `compare jn 3:16`; step through the passage with the
  arrows, copy one translation or all of them.
- **Links to a verse.** Copy link in the verse bar gives an address that
  opens on that verse (`#/43/3/16`, or a run `#/19/23/1-3`); from the desktop
  app it points at the web app, so it opens for anyone.
- **Memory verses.** Add a passage with Memorize; practise the ones due with
  words hidden — more as it sticks — and Again, Hard or Got it; spaced over
  1, 3, 7, 14, 30 and 90 days. Burmese is hidden by syllable.
- **Reading streak.** The Plan pane shows days in a row with reading,
  chapters this week, and how much of the Bible has been read.
- The guide knows about all four.

### 26.09.30.5 — 30 September 2026

- Detached tab windows and the note composer redrawn: one surface instead of
  a dark title band, a soft shadow instead of a drawn border, quieter window
  buttons, and notes written in the interface face rather than a typewriter
  one.

### 26.09.30.4 — 30 September 2026

- **Guide.** A new pane that answers "how do I…" in English, Norwegian or
  Burmese from what the app knows about itself, and offers the button that
  does it. A passage is answered with the passage; a question it cannot
  answer offers a Bible search. It starts switched off: `? …` or `ask …` in
  the palette opens it. It learns which answers you use, on this device only,
  and Settings → Study forgets that. No text is generated and nothing is sent
  anywhere.
- **Export options.** The Library's export dialog is drop-downs and chips:
  one file, gzipped, or a compressed zip; leave out Strong's numbers,
  headings or cross-references (offered only when the translation has them);
  add your own notes to Markdown or a spreadsheet; compact JSON and XML;
  English book names. It estimates the size, reports the real one, and
  remembers your choices per format. Every export keeps the copyright, and
  every zip carries ABOUT.txt.
- Licence: MIT throughout (package.json said UNLICENSED), copyright
  2016–2026 Khen Solomon Lethil.
- Fixed: importing USX or OSIS headed verse 1 with the book's own title, or
  the file's title; the export dialog's notes on what a format loses were
  English in every language; Zefania was said to keep cross-references.

### 26.09.30.3 — 30 September 2026

- Search is six times faster. Most of a search was spent folding text one
  character at a time; folds are now remembered per character, plain ASCII is
  only lowercased, and the offset map is built only for a verse that matches.
  Chapters are read a hundred at a time instead of one by one. One full Bible:
  1.35 s → 0.21 s in the worker; three: 3.7 s → 1.1 s.
- Release files renamed `LaiSiangtho.<os>.<arch>.<ext>` — for example
  `LaiSiangtho.win.x64.exe`, `LaiSiangtho.win.x64.portable.exe`,
  `LaiSiangtho.mac.arm64.dmg`, `LaiSiangtho.linux.x64.deb` — with no spaces and
  no version, giving each a permanent latest-download link.
- Fixed: in a wide window with both sidebars open, Settings squeezed its
  settings to 130 px beside its menu, the graph's and the card studio's
  buttons were clipped, and the tab strip pushed its new-tab button out of
  sight. Pages now follow the width of their pane.
- This changelog.

### 26.09.30.2 — 30 September 2026

- Interface in Norsk bokmål and Burmese as well as English, following the
  device's language or chosen in Settings → Language. Dates and counts are
  written in the interface language.
- Projects became a studio like Cards: one band with the project switcher and
  name, a stage that uses the full width, counts at the foot.
- The command palette puts an exact title first.

### 26.09.30.1 — 30 September 2026

- Phones: documents keep a finger's margin, Library rows give the name the
  width and put the button under it, row buttons are soft rather than solid,
  notices sit above the bottom bar, and controls get touch-sized room.
- Asking for a pane (Bookmarks, Plan, a note, find) opens its drawer on a
  phone, or its sidebar if closed.
- The first translation installed is the one in use at once.
- The desktop band always keeps an empty end to drag the window by.
- Text on the accent colour keeps its contrast in both themes.

### 26.09.29.19 — 29 September 2026

- Sidebars no longer come back empty after a restart once translations have
  been installed.

### 26.09.29.18 — 29 September 2026 (desktop)

- Window buttons as tall as the band.
- Linux software centres list the app, so it can be uninstalled from them.

### 26.09.29.17 — 29 September 2026 (desktop)

- The window can be dragged by the empty tab strip.
- The app's own icon on Linux instead of a generic one.

### 26.09.29.16 — 29 September 2026 (desktop)

- Frameless window on Linux, with the window buttons in the band's colours.

### 26.09.29.15 — 29 September 2026 (desktop)

- More download formats: Windows portable, macOS zip, Linux `.deb`, `.rpm`
  and `.tar.gz`.
- The AppImage runs without libfuse2.
- Releases are titled with their tag, and their notes are the commits since
  the previous release; running a published release's workflow again succeeds.

### 26.09.29.11 — 29 September 2026 (desktop)

- First desktop installers from the release workflow.

### 26.09.29.10 — 29 September 2026

- First release from the workflow: the web build published to
  laisiangtho.github.io.

### v0.2.0

- Phase 1: the single-file `index.html` reader, kept as this tag. Phase 2
  (everything above) is a rewrite on Vite and Electron sharing one interface.
