# A screen that folds

How the app behaves on a phone whose screen folds (iPhone Duo, the Android
foldables): what is kept when it opens and closes, how the fold is learnt,
and what is laid out for it. The rules are `app/core/fold.js`; the page's
side is `app/shell/fold.js`; the styles are the last section of
`app/styles/shell.css`.

## The place is kept

Closed, an iPhone Duo is 466 points wide and the app is a phone's. Open, it
is 669 points wide, past the width a phone's layout goes to (`PHONE_WIDTH`,
600), and the app is a tablet's. The change happens in place, mid-chapter.

A scroll position is a number of pixels, and the text is set again at the
new width. `keepVerse` (`app/shell/fold.js`) notes the verse at the top of
each reading as the reader scrolls, how far down it starts, and how wide
the reading was, and puts each reading back at that verse when its width
changes: a fold, a turn of the device, a window resized, a sidebar opened.
It puts back for a moment (until twelve frames have passed with nothing to
move), because a phone's layout becomes a tablet's a frame or more after
the window changes; the reader's own hand on the page ends it at once. The
place is noted when the browser reports scrolling and again shortly after a
touch, a wheel or a key: `scroll` is sent with the browser's next drawing,
which can be the one the window changes in, and `resize` is sent first.
Height alone (a keyboard) moves nothing, neither does a reading at the top
of its chapter, and a place noted in one chapter is not used in the next.

## The phone's layout on the open screen

Open, such a phone takes the tablet's layout by its width. A reader who
would keep the phone's (the tabs at the foot, one page at a time) turns on
*Phone layout on this screen* in Settings (`widePhone`). It is offered, and
applies, on a screen worked by touch between 601 and 760 px wide
(`WIDE_PHONE`, `app/shell/phone.js`): an open folding phone, a small tablet.
It is a setting of the device and is not synced.

## Where the fold is

A fold is two segments of the screen, as the Viewport Segments API gives
them, and a posture, as the Device Posture API gives it. `foldOf` turns the
two into one of three:

| Fold | When | Layout |
|---|---|---|
| `none` | one segment, or a report that is not two rectangles | as on any screen |
| `book` | two segments side by side, each at least 240 px wide | two readings meet at the fold |
| `tabletop` | two segments one over the other, posture `folded` | the app above, the desk below |

A fold across the screen with the device held flat is `none`: the screen is
one page. So is `tabletop` under a phone's own layout, whose bars are fixed
to the foot of the screen.

The report comes from one of two places.

1. **The browser.** Where `visualViewport.segments` and
   `navigator.devicePosture` exist they are read, and read again when the
   viewport or the posture changes.
2. **The app's native side.** An app's web view on iPhone Duo has neither
   API (Safari 27.1 has both behind a switch; a web view cannot turn them
   on). On iOS 27.1 the Tauri shell asks UIKit what the system keeps
   (`reservedRegions`, in `targets/tauri/plugins/web-sheet`) and sends it
   after each load and each change of layout:

   ```js
   window.dispatchEvent(new CustomEvent('laisiangtho:regions', { detail: {
     width, height,                                   // the web view, in points
     occlusions: [{ x, y, width, height, active }],   // camera, clock and battery
     divisions:  [{ x, y, width, height, active }],   // the fold
   } }));
   ```

   A division is active only while the device is partly folded;
   `reportOfRegions` turns an active one into two segments and the posture
   `folded`, and an inactive one into a screen in one piece. Any other shell
   may send the fold directly:

   ```js
   window.dispatchEvent(new CustomEvent('laisiangtho:fold', { detail: {
     segments: [{ x, y, width, height }, { x, y, width, height }], // or null: one piece
     posture: 'continuous', // or 'folded'
   } }));
   ```

   Rectangles are in CSS pixels of the viewport. What was last sent stands,
   and is taken over the browser's own report. A `detail` that is not an
   object throws.

The page sets `body[data-fold]` (`book` or `tabletop`), `--fold-at` (where
the first half ends) and `--fold-gap` (what lies between the halves).

## Open like a book

With two readings open, the first pane ends at the fold and the second
starts past the gap; the divider between them is the gap and cannot be
dragged. The split is made only where the fold falls inside the row of
readings with 160 px of it either side (`body[data-fold-pane]`,
`--fold-pane`). One reading keeps the whole width. The bar of buttons over
the foot of the reading stands in the first half.

An open sidebar may leave the readings no room to meet at the fold (on an
open iPhone Duo the fold is at 455 of 951 points and the sidebar ends at
313). The sidebar then takes the whole first page and the readings the
second (`body[data-fold-side]`, `--fold-side`).

## Standing half open

The app is the upper half (`#app` ends at `--fold-at`) without its status
bar. The lower half is the desk (`.fold-desk`): the passage, the chapter
before and after, reading aloud, and the text one size smaller or larger.
Opened flat, the desk goes and the app has the screen again.

## What the system keeps

Measured in the iPhone Duo simulator (Xcode 27.1), in points:

| Screen | Viewport | Safe area | Occlusions | Division |
|---|---|---|---|---|
| Closed (outer) | 466 x 678 | right 84, bottom 34, top 0 | 84 x 174 at the top right; the camera inside it | none |
| Open (inner) | 951 x 669 | top 82, bottom 34 | 84 x 124 at the top right; the camera at 677, 21 (inactive) | 40 wide at 455.5, active while half open |

- **Closed**, the phone's layout stands beside the column: `body` ends
  where the safe area starts and holds everything fixed to the screen
  (`body[data-inset-right]`, phone.css "the system's column"). A ruler as
  wide as what is left is watched, since the inset can arrive after the
  page has started.
- **Open**, the layout is the wide one under the top safe area. The clock's
  corner reaches 42 points below it, so the top row ends before the corner
  (`body[data-keep-end]`, `--keep-end`).

The open screen is wider than tall. The store pictures in
`iphone-duo-inner` are drawn upright (669 x 951), the size App Store
Connect asks for.

## What has been tried, and what has not

- Tried, in `test/fold.test.js` and `test/e2e/fold.test.mjs`: the rules;
  the place kept from 466 to 669 points and back; the split at a fold off
  the middle; the desk and its buttons; a phone's layout left alone; the
  closed Duo's column (Chromium, told the safe area); the open Duo with the
  report its simulator gave.
- Tried in the simulator (`.github/workflows/simulator.yml`,
  `scripts/sim`): the app built for the iOS Simulator and pictured on an
  iPhone, an iPad and a Duo closed, flat and half open. The pictures go to
  the branch `simulator-shots`. The Duo is opened with
  `scripts/sim/duo-hinge.m`, which drives the hinge through the
  simulator's own private interface: `simctl` has no command for it.
- Not tried: the browser's own two APIs (written to their specifications,
  never run against a device that has them); an open Duo turned on its side,
  where the fold runs across (one tall page held flat, the desk when half
  open); and any real folding device. A simulator run without its window
  could not be turned: asking from inside the app
  (`requestGeometryUpdate`) and sending the device the orientation event
  its window sends were both ignored under Xcode 27.1, on the Duo and on an
  ordinary iPhone. It takes a hand on the Simulator's own window (Device,
  Rotate Left) or a device.
