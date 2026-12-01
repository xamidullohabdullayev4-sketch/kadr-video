// Hugging Face serverlari cookie bilan so'rovlarni (CORS) rad etadi — ularni cookiesiz yuboramiz.
const nativeFetch = window.fetch.bind(window);
window.fetch = (input, init = {}) => {
  const url = typeof input === "string" ? input : input?.url || String(input);
  if (/\.hf\.space|huggingface\.co/.test(url)) init = { ...init, credentials: "omit" };
  return nativeFetch(input, init);
};
const { Client, handle_file } = await import("https://cdn.jsdelivr.net/npm/@gradio/client@1/dist/index.min.js");

// ---- Bepul modellar (Hugging Face Spaces) ----
const LTX = "Lightricks/ltx-video-distilled";
const WAN = "zerogpu-aoti/wan2-2-fp8da-aoti-faster";

const SIZES = { landscape: [512, 704], portrait: [704, 512], square: [512, 512] }; // [height, width]

const MOVES = [
  ["Zoom in", "slow camera zoom in"],
  ["Zoom out", "slow camera zoom out"],
  ["Orbit", "camera orbits around the subject"],
  ["Dolly", "smooth dolly shot moving forward"],
  ["Crane up", "crane shot rising upward"],
  ["Pan", "slow horizontal camera pan"],
  ["FPV dron", "fast FPV drone fly-through"],
  ["Qo'lda", "handheld camera, natural shake"],
  ["Slow-mo", "slow motion"],
  ["Kino", "cinematic lighting, film look, shallow depth of field"],
];

const NEG = "worst quality, inconsistent motion, blurry, jittery, distorted, watermark, text";

// ---- Elementlar ----
const $ = (id) => document.getElementById(id);
let mode = "text";
let imageFile = null;
let job = null;
let cancelled = false;
const chosen = new Set();

// Kamera harakatlari tugmalari
for (const [label, phrase] of MOVES) {
  const b = document.createElement("button");
  b.type = "button"; b.className = "chip"; b.textContent = label;
  b.onclick = () => { chosen.has(phrase) ? chosen.delete(phrase) : chosen.add(phrase); b.classList.toggle("on"); };
  $("moves").append(b);
}

// Rejim (matn / rasm)
document.querySelectorAll(".tab").forEach((t) => t.onclick = () => {
  document.querySelectorAll(".tab").forEach((x) => x.classList.remove("active"));
  t.classList.add("active");
  mode = t.dataset.mode;
  $("imageBox").classList.toggle("hidden", mode !== "image");
  $("aspect").closest(".field").classList.toggle("hidden", mode === "image");
  $("prompt").placeholder = mode === "image"
    ? "The person smiles and turns their head, hair moving in the wind"
    : "A golden retriever running on a beach at sunset, waves splashing";
  $("modelNote").textContent = mode === "image"
    ? "Model: Wan 2.2 (band bo'lsa — LTX-Video). Format rasmdan olinadi."
    : "Model: LTX-Video";
});
$("modelNote").textContent = "Model: LTX-Video";

// Rasm yuklash
const box = $("imageBox");
box.onclick = () => $("imageInput").click();
$("imageInput").onchange = (e) => setImage(e.target.files[0]);
box.ondragover = (e) => { e.preventDefault(); box.classList.add("over"); };
box.ondragleave = () => box.classList.remove("over");
box.ondrop = (e) => { e.preventDefault(); box.classList.remove("over"); setImage(e.dataTransfer.files[0]); };
function setImage(f) {
  if (!f || !f.type.startsWith("image/")) return;
  imageFile = f;
  $("preview").src = URL.createObjectURL(f);
  $("preview").classList.remove("hidden");
  $("dropText").classList.add("hidden");
}

// Sozlamalar (HF token)
const getToken = () => localStorage.getItem("hf_token") || undefined;
$("settingsBtn").onclick = () => { $("tokenInput").value = getToken() || ""; $("settings").showModal(); };
$("settings").addEventListener("close", () => {
  if ($("settings").returnValue !== "save") return;
  const v = $("tokenInput").value.trim();
  v ? localStorage.setItem("hf_token", v) : localStorage.removeItem("hf_token");
});

// ---- Holat ko'rsatish ----
function show(which) {
  for (const id of ["empty", "progress", "result", "error"]) $(id).classList.toggle("hidden", id !== which);
}
function status(text, pct) {
  $("statusText").textContent = text;
  if (pct != null) $("barFill").style.width = Math.max(3, Math.min(100, pct)) + "%";
}

// ---- Video yaratish ----
$("genForm").onsubmit = (e) => { e.preventDefault(); generate(); };
$("againBtn").onclick = () => generate({ redo: true });
$("continueBtn").onclick = () => generate({ cont: true });
$("cancelBtn").onclick = () => { cancelled = true; try { job?.cancel(); } catch {} job = null; show("empty"); $("goBtn").disabled = false; };

let genOpts = {};
async function generate(opts = {}) {
  // "Qayta yaratish" oxirgi urinish qanday bo'lgan bo'lsa, shunday takrorlaydi
  if (opts.redo) opts = { ...genOpts, redo: true };
  const cont = !!opts.cont;
  if (cont && !scene.length) return fail("Avval birinchi videoni yarating.");
  const base = $("prompt").value.trim();
  if (!cont && mode === "image" && !imageFile) return fail("Avval rasm tanlang.");
  if (!cont && mode === "text" && !base) return fail("Video uchun tavsif yozing.");
  const prompt = [base || (cont ? "the scene continues naturally, smooth motion" : "make this image come alive, natural motion"), ...chosen].join(", ");
  const dur = Number($("duration").value);
  genOpts = { cont };

  cancelled = false;
  setBusy(true);
  show("progress"); status("Serverga ulanmoqda…", 3);

  // Davomi: oldingi klipning oxirgi kadridan boshlanadi
  let img = imageFile;
  if (cont) {
    // "Qayta yaratish" davomni almashtiradi, shuning uchun undan oldingi klipdan boshlaymiz
    const from = opts.redo && scene.length > 1 ? scene.at(-2) : scene.at(-1);
    try { img = await lastFrame(from.blob); }
    catch { return fail("Oldingi klipning oxirgi kadrini olib bo'lmadi."); }
  }
  const useImage = cont || mode === "image";
  const attempts = useImage
    ? [() => runWan(img, prompt, dur), () => runLTX("image", prompt, dur, img)]
    : [() => runLTX("text", prompt, dur)];

  let lastErr;
  for (const attempt of attempts) {
    try {
      const url = await attempt();
      if (cancelled) return;
      await done(url, base || (cont ? "Davomi" : "Rasmdan video"), cont, !!opts.redo);
      return;
    } catch (err) {
      lastErr = err;
      if (cancelled) return;
      console.warn(err);
      status("Bu model band — boshqasiga o'tilmoqda…", 5);
    }
  }
  fail(friendly(lastErr));
}

async function runWan(img, prompt, dur) {
  const client = await Client.connect(WAN, { hf_token: getToken(), events: ["data", "status"] });
  return stream(client.submit("/generate_video", {
    input_image: handle_file(img),
    prompt,
    steps: 6,
    negative_prompt: NEG,
    duration_seconds: Math.min(dur, 5),
    guidance_scale: 1,
    guidance_scale_2: 1,
    seed: 42,
    randomize_seed: true,
  }), "Wan 2.2");
}

async function runLTX(kind, prompt, dur, img) {
  const client = await Client.connect(LTX, { hf_token: getToken(), events: ["data", "status"] });
  const [h, w] = SIZES[$("aspect").value];
  const common = {
    prompt, negative_prompt: NEG, height_ui: h, width_ui: w,
    duration_ui: Math.min(dur, 8), ui_frames_to_use: 9, seed_ui: 42,
    randomize_seed: true, ui_guidance_scale: 1, improve_texture_flag: true,
  };
  const sub = kind === "text"
    ? client.submit("/text_to_video", { ...common, mode: "text-to-video", input_image_filepath: null, input_video_filepath: null })
    : client.submit("/image_to_video", { ...common, mode: "image-to-video", input_image_filepath: handle_file(img), input_video_filepath: null });
  return stream(sub, "LTX-Video");
}

// Navbat va jarayonni kuzatish
async function stream(submission, name) {
  job = submission;
  const t0 = Date.now();
  // for-await ishlatmaymiz: undan chiqishda gradio iteratori osilib qoladi.
  const it = submission[Symbol.asyncIterator]();
  while (true) {
    const { value: msg, done } = await it.next();
    if (done) break;
    if (msg.type === "status") {
      if (msg.stage === "error" || (msg.message && /quota|error|exceeded/i.test(msg.title + " " + msg.message))) {
        try { submission.cancel(); } catch {}
        throw new Error(msg.message || msg.title || "Server xatosi");
      }
      if (msg.stage === "pending" && msg.position > 0) {
        status(`${name}: navbatdasiz, oldingizda ${msg.position} kishi${msg.eta ? `, ~${Math.ceil(msg.eta)} s` : ""}`, 8);
      } else if (msg.stage === "generating" || msg.stage === "pending") {
        const p = msg.progress_data?.[0];
        const pct = p?.length ? (p.index / p.length) * 100 : Math.min(90, 10 + (Date.now() - t0) / 1000);
        status(`${name}: video yaratilmoqda…`, pct);
      }
    } else if (msg.type === "data") {
      const out = msg.data[0];
      const url = out?.video?.url || out?.url || out?.video?.path || out?.path;
      if (!url) throw new Error("Server video qaytarmadi");
      return url;
    }
  }
  throw new Error("Aloqa uzildi");
}

async function done(url, title, cont, redo) {
  status("Tayyor! Yuklanmoqda…", 100);
  let src = url, blob = null;
  try {
    blob = await (await fetch(url)).blob();
    src = URL.createObjectURL(blob);
  } catch { /* URL orqali ko'rsatamiz */ }
  $("video").src = src;
  $("downloadBtn").href = src;
  $("downloadBtn").download = "kadr-video.mp4";
  show("result");
  $("video").play().catch(() => {});
  setBusy(false);
  job = null;
  if (blob) {
    if (!cont && !redo) scene.length = 0;         // yangi sahna
    if (redo && scene.length) scene.pop();        // qayta yaratilgan klip eskisining o'rnini oladi
    scene.push({ blob, src, title });
    renderScene();
  }
  await saveVideo({ title, created: Date.now(), blob, url });
  renderGallery();
}

function fail(text) {
  $("error").textContent = text;
  show("error");
  setBusy(false);
  job = null;
}

function friendly(err) {
  const m = String(err?.message || err || "");
  if (/quota|ZeroGPU|exceeded/i.test(m))
    return "Bepul GPU limiti tugadi. ⚙ Sozlamalarda Hugging Face token qo'ying yoki birozdan keyin qayta urinib ko'ring.";
  if (/sleep|paused|building|not found|404|503/i.test(m))
    return "Model serveri hozir ishlamayapti. Birozdan keyin qayta urinib ko'ring.";
  return "Xatolik: " + (m || "noma'lum") + ". Qayta urinib ko'ring.";
}

function setBusy(b) {
  for (const id of ["goBtn", "continueBtn", "stitchBtn", "againBtn"]) $(id).disabled = b;
}

// ---- Sahna: bir nechta klipni ketma-ket ulash ----
const scene = [];

function renderScene() {
  $("scene").classList.toggle("hidden", scene.length === 0);
  const strip = $("sceneStrip");
  strip.replaceChildren();
  scene.forEach((c, i) => {
    const d = document.createElement("div");
    d.className = "shot";
    const v = document.createElement("video");
    v.src = c.src; v.muted = true; v.loop = true; v.playsInline = true;
    v.onmouseenter = () => v.play().catch(() => {});
    v.onmouseleave = () => v.pause();
    v.onclick = () => { $("video").src = c.src; $("downloadBtn").href = c.src; show("result"); };
    const n = document.createElement("span");
    n.textContent = (i + 1) + ". " + c.title;
    n.title = c.title;
    const x = document.createElement("button");
    x.type = "button"; x.className = "ghost small"; x.textContent = "✕"; x.title = "Olib tashlash";
    x.onclick = () => { scene.splice(i, 1); renderScene(); };
    d.append(v, n, x);
    strip.append(d);
  });
  Promise.all(scene.map((c) => duration(c.src))).then((ds) => {
    const total = ds.reduce((a, b) => a + b, 0);
    $("sceneInfo").textContent = scene.length + " ta klip · " + total.toFixed(1) + " soniya";
  });
}

function duration(src) {
  return new Promise((res) => {
    const v = document.createElement("video");
    v.preload = "metadata"; v.src = src;
    v.onloadedmetadata = () => res(isFinite(v.duration) ? v.duration : 0);
    v.onerror = () => res(0);
  });
}

// Klipning oxirgi kadrini rasm qilib olish
async function lastFrame(blob) {
  const v = document.createElement("video");
  v.muted = true; v.playsInline = true; v.preload = "auto"; v.src = URL.createObjectURL(blob);
  await new Promise((r, j) => { v.onloadeddata = r; v.onerror = j; });
  v.currentTime = Math.max(0, v.duration - 0.05);
  await new Promise((r) => (v.onseeked = r));
  const c = document.createElement("canvas");
  c.width = v.videoWidth; c.height = v.videoHeight;
  c.getContext("2d").drawImage(v, 0, 0);
  return new Promise((r) => c.toBlob((b) => r(new File([b], "frame.png", { type: "image/png" })), "image/png"));
}

// Kliplarni bitta MP4 ga birlashtirish: har bir kadr alohida o'qiladi va kodlanadi (WebCodecs).
// Real vaqtda ijro etishga bog'liq emas, shuning uchun tab fonda bo'lsa ham buzilmaydi.
const FPS = 24;
async function stitch(clips, onProgress) {
  if (!("VideoEncoder" in window)) return stitchRealtime(clips, onProgress);
  const { Muxer, ArrayBufferTarget } = await import("https://cdn.jsdelivr.net/npm/mp4-muxer@5/+esm");

  const vids = [];
  for (const c of clips) {
    const v = document.createElement("video");
    v.muted = true; v.preload = "auto"; v.src = c.src;
    await new Promise((r, j) => { v.onloadeddata = r; v.onerror = () => j(new Error("Klipni o'qib bo'lmadi")); });
    vids.push(v);
  }
  const even = (n) => n - (n % 2);
  const W = even(vids[0].videoWidth), H = even(vids[0].videoHeight);
  const canvas = document.createElement("canvas");
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d");

  const config = { codec: "avc1.4d0028", width: W, height: H, bitrate: 6000000, framerate: FPS };
  if (!(await VideoEncoder.isConfigSupported(config)).supported) return stitchRealtime(clips, onProgress);
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({ target, video: { codec: "avc", width: W, height: H, frameRate: FPS }, fastStart: "in-memory" });
  let encErr = null;
  const enc = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: (e) => (encErr = e) });
  enc.configure(config);

  const total = vids.reduce((a, v) => a + Math.floor(v.duration * FPS), 0);
  let n = 0;
  for (const v of vids) {
    const frames = Math.floor(v.duration * FPS);
    const s = Math.max(W / v.videoWidth, H / v.videoHeight); // kadrni to'liq to'ldirish
    const w = v.videoWidth * s, h = v.videoHeight * s;
    for (let k = 0; k < frames; k++) {
      v.currentTime = Math.min(k / FPS, v.duration - 0.001);
      await new Promise((r) => (v.onseeked = r));
      ctx.drawImage(v, (W - w) / 2, (H - h) / 2, w, h);
      const frame = new VideoFrame(canvas, { timestamp: Math.round((n * 1e6) / FPS), duration: Math.round(1e6 / FPS) });
      enc.encode(frame, { keyFrame: n % (FPS * 2) === 0 });
      frame.close();
      n++;
      if (encErr) throw encErr;
      if (enc.encodeQueueSize > 8) await new Promise((r) => setTimeout(r, 0));
      onProgress?.(n / total);
    }
  }
  await enc.flush();
  if (encErr) throw encErr;
  muxer.finalize();
  return new Blob([target.buffer], { type: "video/mp4" });
}

// Zaxira usul (WebCodecs bo'lmagan brauzerlar uchun): ijro etib yozib olish
async function stitchRealtime(clips, onProgress) {
  const first = document.createElement("video");
  first.src = clips[0].src; first.muted = true;
  await new Promise((r) => (first.onloadedmetadata = r));
  const W = first.videoWidth, H = first.videoHeight;
  const canvas = document.createElement("canvas");
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d");
  const types = ["video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm"];
  const mime = types.find((t) => MediaRecorder.isTypeSupported(t));
  const rec = new MediaRecorder(canvas.captureStream(30), { mimeType: mime, videoBitsPerSecond: 8000000 });
  const parts = [];
  rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
  const stopped = new Promise((r) => (rec.onstop = r));
  rec.start();
  for (let i = 0; i < clips.length; i++) {
    const v = document.createElement("video");
    v.src = clips[i].src; v.muted = true; v.playsInline = true;
    await new Promise((r) => (v.oncanplay = r));
    const draw = () => {
      const s = Math.min(W / v.videoWidth, H / v.videoHeight);
      const w = v.videoWidth * s, h = v.videoHeight * s;
      ctx.fillStyle = "#000"; ctx.fillRect(0, 0, W, H);
      ctx.drawImage(v, (W - w) / 2, (H - h) / 2, w, h);
    };
    await v.play();
    await new Promise((r) => {
      let finished = false;
      const tick = () => {
        if (finished) return;
        draw();
        onProgress?.((i + v.currentTime / v.duration) / clips.length);
        v.requestVideoFrameCallback ? v.requestVideoFrameCallback(tick) : requestAnimationFrame(tick);
      };
      v.onended = () => { finished = true; draw(); r(); };
      tick();
    });
  }
  rec.stop();
  await stopped;
  return new Blob(parts, { type: mime.split(";")[0] });
}

$("stitchBtn").onclick = async () => {
  if (scene.length < 2) return alert("Birlashtirish uchun kamida 2 ta klip kerak. Avval \"Davomini yaratish\" tugmasini bosing.");
  setBusy(true);
  show("progress");
  try {
    const out = await stitch(scene, (p) => status("Kliplar birlashtirilmoqda…", p * 100));
    const ext = out.type.includes("mp4") ? "mp4" : "webm";
    const src = URL.createObjectURL(out);
    $("video").src = src;
    $("downloadBtn").href = src;
    $("downloadBtn").download = "kadr-sahna." + ext;
    show("result");
    $("video").play().catch(() => {});
    await saveVideo({ title: "Sahna: " + scene.map((c) => c.title).join(" → "), created: Date.now(), blob: out });
    renderGallery();
  } catch (e) {
    fail("Birlashtirishda xatolik: " + (e?.message || e));
  }
  setBusy(false);
};
$("newSceneBtn").onclick = () => { scene.length = 0; renderScene(); };

// ---- Galereya (brauzerda saqlanadi) ----
const DB = new Promise((res, rej) => {
  const r = indexedDB.open("kadr", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("videos", { keyPath: "created" });
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});
async function tx(modeRW, fn) {
  const db = await DB;
  return new Promise((res, rej) => {
    const t = db.transaction("videos", modeRW);
    const out = fn(t.objectStore("videos"));
    t.oncomplete = () => res(out.result);
    t.onerror = () => rej(t.error);
  });
}
const saveVideo = (v) => tx("readwrite", (s) => s.put(v));
const allVideos = () => tx("readonly", (s) => s.getAll());
const delVideo = (k) => tx("readwrite", (s) => s.delete(k));

async function renderGallery() {
  const list = (await allVideos()).sort((a, b) => b.created - a.created);
  const g = $("gallery");
  g.replaceChildren();
  $("galleryEmpty").classList.toggle("hidden", list.length > 0);
  for (const v of list) {
    const src = v.blob ? URL.createObjectURL(v.blob) : v.url;
    const card = document.createElement("div");
    card.className = "card";
    const vid = document.createElement("video");
    vid.src = src; vid.muted = true; vid.loop = true; vid.playsInline = true;
    vid.onmouseenter = () => vid.play().catch(() => {});
    vid.onmouseleave = () => vid.pause();
    vid.onclick = () => { $("video").src = src; $("downloadBtn").href = src; show("result"); window.scrollTo({ top: 0, behavior: "smooth" }); };
    const p = document.createElement("p");
    p.textContent = v.title; p.title = v.title;
    const act = document.createElement("div");
    act.className = "cardAct";
    const a = document.createElement("a");
    a.className = "ghost"; a.href = src; a.download = "kadr-video.mp4"; a.textContent = "⬇";
    const del = document.createElement("button");
    del.className = "ghost"; del.textContent = "O'chirish";
    del.onclick = async () => { await delVideo(v.created); renderGallery(); };
    act.append(a, del);
    card.append(vid, p, act);
    g.append(card);
  }
}
$("clearBtn").onclick = async () => {
  if (!confirm("Barcha videolar o'chirilsinmi?")) return;
  await tx("readwrite", (s) => s.clear());
  renderGallery();
};
renderGallery();

// Faqat lokal sinov uchun
if (location.hostname === "localhost") window.__kadr = { scene, renderScene, lastFrame, stitch };
