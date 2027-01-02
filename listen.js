// The worker that runs the listening models, one kind at a time: 'beat' or 'voice', taken from its name.
// It only exists when Mixbandit comes from a web server that also has net/ (see tools/get-models.sh).
importScripts('net/ort.wasm.min.js', name === 'voice' ? 'voicenet.js' : 'beatnet.js');
ort.env.wasm.wasmPaths = new URL('net/', location.href).href; ort.env.wasm.numThreads = 1; // more threads need headers that a plain web server doesn't send
const open = (file) => ort.InferenceSession.create(new URL(`net/${file}.onnx`, location.href).href, { executionProviders: ['wasm'] });
const ready = name === 'voice'
  ? Promise.all([open('vocals.fp16'), open('accompaniment.fp16')]).then(([v, r]) => SegueVoiceNet(ort, v, r))
  : open('beat_this_small').then((s) => SegueBeatNet(ort, s));
ready.catch(() => {});
let last = ready.catch(() => {}); // one piece after another
onmessage = ({ data: { id, x } }) => { last = last.then(async () => {
  try { const m = await ready; if (name === 'voice') { const { share, hop } = await m.sung(...x); postMessage({ id, r: { share, hop } }, [share.buffer]); } else { const { beats, downs } = await m.track(x[0]); postMessage({ id, r: { beats, downs } }); } }
  catch (e) { postMessage({ id, e: String(e?.message ?? e) }); }
}); };
