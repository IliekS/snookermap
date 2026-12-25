// Looks at video frames away from the page, so the video keeps playing smoothly.
importScripts('camera.js', 'detect.js', 'tracker.js');
const watcher = Snooker.createWatcher();
let rev = 0;
onmessage = ({ data }) => {
  // Corners set by hand, or null to look for the table again.
  if ('corners' in data) { rev = data.rev; watcher.setCorners(data.corners); return; }
  const t = performance.now(), img = { data: new Uint8ClampedArray(data.pixels), width: data.width, height: data.height };
  let result;
  try { result = watcher.look(img, data.time); } catch (e) { result = { failed: String(e) }; }
  postMessage({ ...result, id: data.id, rev, ms: Math.round(performance.now() - t) });
};
