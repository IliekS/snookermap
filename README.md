# Snookermap

Turns a snooker broadcast into a 2D table, from a YouTube link as it plays or from a screenshot. No AI model, no dependencies, nothing uploaded.

## From a YouTube link

1. Run `python -m http.server 8123 --bind 127.0.0.1` in this folder and open http://localhost:8123 in Chrome or Edge on a computer. (YouTube does not play inside a page opened as a file.)
2. Paste the link, choose **Play and map**, then allow the browser to share this tab.

A web page may not read an embedded YouTube video directly, so the page captures its own tab, cropped to the player. The picture is used in the page and then discarded; nothing is recorded or sent. Videos whose owner has blocked embedding cannot be used.

After a first full look at the table, only the parts of the picture that changed are looked at again, which usually takes well under a tenth of a second. Everything is checked once more when the balls come to rest.

Balls move on the table as they roll on screen, except while the broadcast shows another camera. Close-ups and other cameras are ignored, balls hidden by a player stay where they were last seen (faded), and the positions calibrate themselves whenever a full rack is shown. Keep the tab in front and the pointer off the player, because its controls cover the picture.

The table position is worked out once per video and then stays fixed, because the main camera does not move. If the outline is off, drag its four corners over the video (or focus one and use the arrow keys; Shift moves further). Pausing makes this easier. Corners set by hand are kept until you open another link or choose **Find table again**. If no table is found, choose **Set corners by hand**.

**Show table lines / Hide table lines** turns the table lines and ball rings on or off. The table lines stay until you hide them, even while another camera is showing; only the ball rings go away then. Over a video this needs Chrome or Edge 132 or newer, which can capture the player without the lines on top.

## From a screenshot

Open, drop or paste a full, uncropped frame from the main camera. This also works by opening `index.html` directly.

1. Check the four corner handles. They belong where the edges (noses) of the cushions would meet, not on the pockets. The yellow lines show where the baulk line, D and spots should be; if they land on the real ones, the corners are right.
2. Fix any mistakes by dragging balls, changing their colour, or adding and removing them.
3. Save the table as an image, or the positions in millimetres as JSON.

## How it works

- `src/camera.js` works out the camera from the corners and the known table size, and places each ball at its real height above the cloth.
- `src/detect.js` finds the table, using the side cushions, far cushion and baulk line to work out where the near cushion must be, then models the cloth colour, then looks for discs of the size a ball should be at each spot. Clustered reds are fitted together. A green ball the same colour as the cloth is found by its reflection and shading.
- `src/tracker.js` rejects other camera views and turns many looks at the table into one steady set of balls. `src/worker.js` runs it in the background.
- `src/video.js` plays the YouTube link and captures the player.
- `src/demo.js` draws synthetic frames for the example button and the test.

## Calibrating positions

1. Open a picture taken just after the referee has set up the balls, before the break.
2. Choose **Calibrate from rack**. It uses the six colours on their spots and the 15 reds in the standard triangle. If the reds have been broken up it uses the colours alone, which is less exact; at least five must fit, and one that has moved is left out.
3. Open later pictures from the same broadcast. The calibration stays on until you clear it or reload the page. If a player hides an edge of the table, the edge is taken from the rack picture.

Clear it before switching to another broadcast.

## Tests

- `node test/real.js` scores detection on the real broadcast stills in `screenshots/`, against `labels.json` (ball centres in pixels, labelled by eye). Add `tune`, `check`, `fresh` or `cushion` or `rack` to run one group.
- `node test/table.js` checks that the table is found in the same place in small or dark pictures and when a player or caption covers part of it.
- `node test/calibration.js` calibrates on one still and measures how far colours are from their spots in others from the same broadcast.
- `node test/video.js` checks that frames in a row become one steady table.
- `node test/accuracy.js` measures position error in millimetres on synthetic frames, where the truth is known exactly.

| Stills | Balls right | False balls | Wrong colour |
|---|---|---|---|
| Used for tuning (6) | 118 of 118 | 0 | 0 |
| Guided later fixes (5) | 71 of 72 | 2 | 0 |
| Scored once, after freezing the detector (4) | 68 of 70 | 0 | 0 |
| Balls on the near cushion, used to fix that case (4) | 50 of 50 | 0 | 0 |
| Full racks and later moments, used to fix the green and the front red (6) | 116 of 117 | 1 | 0 |

The labels of the last group started as the detector's own positions, corrected by eye, so they check which balls are found, not how exactly.

The detector has changed since that freeze (67 of 70 then), so those stills are no longer unseen. If you change the detector after looking at the "fresh" stills, add new ones to get an unbiased score.

The stills are frames from copyrighted broadcasts, kept for local testing only. `.gitignore` leaves them out; do not publish them.

Known gaps: balls partly hidden by a player or cue, and black or red balls right beside a player.
