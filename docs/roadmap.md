# Roadmap

What is planned, in the order it is worth doing. Each item says why it matters
and what "done" means, so it can be picked up cold. Items marked **decide**
need an architecture discussion before any code: they change what the app
stores, fetches or promises.

Last reviewed at 26.12.21+275 (22 December 2026), the version in production on
Google Play and on the App Store. Numbers are kept as they
were, so a number said elsewhere still finds its item; what is done is listed
at the foot.

---

## Now — gaps a reader can hit today

3. **A Greek original, tested.** Only Hebrew has gone through the import,
   word study and interlinear line end to end. Robinson's codes, the Greek
   lexicon path and `G` numbers in the KJV New Testament have unit tests only.
   Done when: a trimmed Greek New Testament fixture (an eBible.org browserBible
   or USFX text with Strong's numbers) runs through the same e2e steps as the
   Hebrew one.

4. **Burmese and Zolai review.** Every Burmese and Zolai (Tedim) interface
   string was written without a native reader's check, the phone's and the
   groups' among them. Settings marks both languages as *review*.
   Done when: a native reader has gone through `locale/my.json` and
   `locale/ctd.json` and the marks are removed.

5. **Strong's tense codes.** The KJV's morphology is `strongMorph:TH8804`,
   which the word study shows as a raw code.
   Done when: the TH/TG table (published with the tagged KJV texts; its licence to be checked first) is generated
   into `morph-data.js` and `describeMorph` reads it.

## Next — deeper study

6. **Show what corresponds.** Resting on a word in the translation marks the
   original word with the same number in the interlinear line, and the
   reverse. The data is already on screen (`data-codes` on both); this is
   presentation only.

7. **Word study across translations.** Today the renderings are those of the
   translation being read. A tab comparing every tagged translation on the
   device ("H2617: lovingkindness 30, mercy 149, steadfast love …") is the
   same index, built per translation.

8. **The original's own concordance.** Every place the Hebrew or Greek word
   occurs in the original, with its form in each, from the original's index —
   not only where the translation tagged it.

9. **Notes on a word.** A note can be filed against a Strong's number as well
   as a passage, and the word study lists them. **decide**: annotations are
   keyed on book/chapter/verse today; a second key is a schema change and an
   export-format change.

11. **Guide data for the new features.** Downloadable answers in the catalog
    repository's `guide/` for word study, originals, interlinear and lexicons,
    in all three languages.

## Later — platform and quality

12. **Lazy panes.** Every pane is mounted at startup, including those not on
    show. Mounting on first show is the larger startup saving and changes
    behaviour for every reader, so it was left as its own change.

13. **Split the main bundle.** The main chunk is about 1 MB minified; features
    a reader may never open (the card studio, the board, the graph, export)
    can load the way the guide and word study do. Measure startup before and
    after with `npm run test:perf`.

14. **Measure the lemma index at full size.** Building it for a whole tagged
    Bible is estimated at a second or two and has not been measured. Add it
    to `test:perf`, and show progress in the pane if it is slow.

15. **Crawl on release commits.** `npm run test:crawl` runs every night on
    `dev`, by hand, and whenever the crawler changes (`crawl.yml`): eight
    screens, each its own job, with its screenshots kept when it finds
    anything. Still to do: run it as part of a release's gate.

16. **Accessibility pass.** A screen-reader and keyboard-only walk through the
    card studio, the board, the graph and the word study, which the crawl's
    unnamed-button check covers only partly.

17. **Signed desktop builds.** macOS is ad-hoc signed and Windows unsigned, so
    both warn on first run. Needs a Developer ID and a code-signing
    certificate, kept as CI secrets. **decide**: cost and who holds the keys.

18. **Release metadata in the AppStream file.** `version.mjs` could stamp a
    `<release>` into `assets/linux/org.laisiangtho.app.metainfo.xml`, so
    software centres show the version and its date.

## Ideas that need a decision first

19. **Large records synced item by item.** Everything of a reader's own
    syncs (`docs/sync.md`), but the reading plan, projects, the board, cards
    and ink each sync as one record: two devices changing the same one
    before either syncs leaves the later, and the other's change is lost.
    Done when the ones readers change on two devices (the board, ink,
    projects) keep each card, stroke or entry as its own item. Also: the
    Workspace's Members page showing how many items a member keeps (never
    what), and pruning rows deleted long ago.

21. **Recorded audio.** Read aloud speaks with the device's voices, which
    have no Zolai and often no Burmese. eBible.org and others publish
    recordings for some translations; playing them verse by verse needs
    timing data most do not have. **decide**: which sources have verse
    timings, and their licences.

22. **A generative model with the reader's own key**, for questions the guide
    cannot answer. Deliberately not done: it needs a network and a trust the
    rest of the app does not ask for. **decide**.

## The phone's Books sheet

Agreed on 17 December 2026, after the row of kinds came to hold both
testaments. In the order suggested.

23. **Type to find a book.** A search button in the sheet's head; "jo" lists
    Joshua, Job, Joel, John, 1–3 John and Jonah, and "jn 3" opens John 3.
    Done when: names and common abbreviations match in every interface
    language, a reference goes straight to its chapter, and an e2e test types
    one of each.

24. **Plainer short names for the letters.** In the row of kinds, "Gentiles",
    "Individuals" and "The Jews" are cut from longer names and do not explain
    themselves. Short names of their own ("Letters to churches", "Personal
    letters", "Hebrews") in place of the cut; the section headings in the list
    keep the full names. Needs Zolai, Norwegian and Burmese wording.

25. **Recently read at the top.** The last three or four books, each opening at
    the chapter left off.

26. **A grid of the 66 books.** A switch between the list and a grid of short
    tiles (Gen, Exo…), the whole Bible on one or two screens.

27. **Chapters read.** A dot on each chapter read in the opened chapter grid.
    **decide**: what counts as read, and whether a reading history is kept
    (and synced) at all.

## The stores

28. **A fuller Library page for the tablets' pictures.** The page taken for
    the stores shows four Zolai rows and an empty half (`scripts/store-shots.mjs`,
    scene `library`).

29. **Passage links on iPhones.** The site serves the association file and
    the app declares the domains; the App ID needs Associated Domains turned
    on in the developer portal, and a build made after it, before
    `laisiangtho.com/john/3/16` opens the app (`docs/deep-links.md`).

31. **The stores' forms for sync.** Play's Data safety form and the App
    Store's privacy answers have to name what a reader makes (notes, bookmarks,
    highlights, plans, projects and the rest) as user content kept with the
    account before a build with sync is released
    (`docs/sync.md`, Privacy).

30. **Play's foreground-service declaration.** Read aloud with the screen
    off uses a media-playback service; Play holds a production release until
    the declaration is filled in the console
    (`store/play/en-US/review-notes.txt`).

32. **iPhone Duo.** Done here: the place kept when it opens and closes;
    two readings meeting at the fold, or the sidebar and the reading either
    side of it; a desk on the lower half when it stands half open; the
    native side that tells the page what the system keeps and where the
    fold is; the closed screen's column and the open screen's corner kept
    clear, as measured in the simulator (`docs/fold.md`, "What the system
    keeps"); the pictures for its two screens. Left:
    - the open Duo turned on its side (the fold across: one tall page, and
      the desk when half open): written and tested with a reported fold,
      never seen on the simulator, which cannot be turned without its
      window. A look by hand on a Mac (Simulator, Device, Rotate Left);
    - store pictures taken from the simulator instead of drawn: the scenes
      are there (`scripts/sim/scene.js`: read, alongside, search, listen,
      library, dark), the cover and the frames are not;
    - the pictures go with the listing (`apple listing`): one set for both
      screens, five of it closed and five open, under a display type
      (`APP_IPHONE_DUO`) that Apple's reference does not list yet. Apple
      asks for them from April 2027 of an app built with the iOS 27.1 SDK;
    - a companion (notes, cross-references, a word's study) in the second
      half beside one reading.

33. **Apple Watch.** Nothing is built and the Watch's place in App Store
    Connect stays empty. An app for it is a native one beside this one (Tauri
    does not build for watchOS). The smallest piece worth making is a verse
    of the day on the watch face; after the stores have the first release.

34. **The update from the earlier app, watched.** 26.12.21+275 is in the
    stores in place of the earlier app, so the bring-over
    (`docs/bring-over.md`) now runs on readers' own phones; it was never
    tried here on a file the Flutter app itself wrote. To do: one update on
    an iPhone and one on an Android phone with a highlight, a note and a
    bookmark made in the earlier app, and a watch on reviews and the Inbox
    for anything lost. Later: remove the earlier app's files once a version
    has gone by.

35. **An iOS privacy manifest, if Apple asks.** The iOS app carries no
    `PrivacyInfo.xcprivacy`. App Store Connect scans each upload for the
    APIs that need a declared reason (file timestamps, the system's uptime,
    user defaults) and emails *ITMS-91053: Missing API declaration* naming
    the categories it found. If such an email has come for a TestFlight
    build, add the manifest with those categories to the generated Xcode
    project in the App workflow (after `tauri ios init`), and try it with a
    TestFlight upload.

## Done since the review of 1 October 2026

- 1, the lexicons: `lexicon/strongs-h.json` and `strongs-g.json` are in the
  catalog repository (`scripts/lexicon.mjs`).
- 2, versification between a translation and its original
  (`scripts/versification.mjs`, `test/e2e/versification.test.mjs`).
- 10, study packs, as Study data: cross-references, Nave's Topical Bible and
  others, got from the Library (`docs/architecture.md`, 3d-x-c-iii).
- 20, an interface in Zolai (Tedim): shipped, awaiting review (item 4).
- 19, in part: everything a signed-in reader makes is the same on every
  device (`docs/sync.md`); the large records whole.
- Reading aloud, reading groups, accounts, passage links that open the app,
  and the phone shell were not on this list and are described in
  `docs/architecture.md`, `docs/groups.md`, `docs/accounts.md` and
  `docs/deep-links.md`.
