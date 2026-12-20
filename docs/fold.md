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
   on). The native side says where the fold is with an event:

   ```js
   window.dispatchEvent(new CustomEvent('laisiangtho:fold', { detail: {
     segments: [{ x, y, width, height }, { x, y, width, height }], // or null: one piece
     posture: 'continuous', // or 'folded'
   } }));
   ```

   Rectangles are in CSS pixels of the viewport. The event is sent again
   whenever either value changes. What was last sent stands, and is taken
   over the browser's own report. A `detail` that is not an object throws.

The page sets `body[data-fold]` (`book` or `tabletop`), `--fold-at` (where
the first half ends) and `--fold-gap` (what lies between the halves).

## Open like a book

With two readings open, the first pane ends at the fold and the second
starts past the gap; the divider between them is the gap and cannot be
dragged. The split is made only where the fold falls inside the row of
readings with 160 px of it either side (`body[data-fold-pane]`,
`--fold-pane`). One reading keeps the whole width. The bar of buttons over
the foot of the reading stands in the first half.

## Standing half open

The app is the upper half (`#app` ends at `--fold-at`) without its status
bar. The lower half is the desk (`.fold-desk`): the passage, the chapter
before and after, reading aloud, and the text one size smaller or larger.
Opened flat, the desk goes and the app has the screen again.

## What has been tried, and what has not

- Tried, in `test/fold.test.js` and `test/e2e/fold.test.mjs`: the rules;
  the place kept from 466 to 669 points and back; the split at a fold off
  the middle; the desk and its buttons; a phone's layout left alone. The
  fold is reported through the event: the browser the checks run in has no
  folding screen.
- Not tried: the browser's own two APIs (written to their specifications,
  never run against a device that has them), any real folding device, and
  the iPhone Duo's simulator.
- Not built: the native side that sends the event. On iOS it belongs in the
  Tauri shell (`targets/tauri`), reading the fold from UIKit, and needs
  Xcode 27.1 to write and try. The Duo's safe areas are also unknown here:
  the store pictures stand a phone's in.
