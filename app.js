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
$("againBtn").onclick = () => generate();
$("cancelBtn").onclick = () => { cancelled = true; try { job?.cancel(); } catch {} job = null; show("empty"); $("goBtn").disabled = false; };

async function generate() {
  const base = $("prompt").value.trim();
  if (mode === "image" && !imageFile) return fail("Avval rasm tanlang.");
  if (mode === "text" && !base) return fail("Video uchun tavsif yozing.");
  const prompt = [base || "make this image come alive, natural motion", ...chosen].join(", ");
  const dur = Number($("duration").value);

  cancelled = false;
  $("goBtn").disabled = true;
  show("progress"); status("Serverga ulanmoqda…", 3);

  const attempts = mode === "text"
    ? [() => runLTX("text", prompt, dur)]
    : [() => runWan(prompt, dur), () => runLTX("image", prompt, dur)];

  let lastErr;
  for (const attempt of attempts) {
    try {
      const url = await attempt();
      if (cancelled) return;
      await done(url, base || "Rasmdan video");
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

async function runWan(prompt, dur) {
  const client = await Client.connect(WAN, { hf_token: getToken(), events: ["data", "status"] });
  return stream(client.submit("/generate_video", {
    input_image: handle_file(imageFile),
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

async function runLTX(kind, prompt, dur) {
  const client = await Client.connect(LTX, { hf_token: getToken(), events: ["data", "status"] });
  const [h, w] = SIZES[$("aspect").value];
  const common = {
    prompt, negative_prompt: NEG, height_ui: h, width_ui: w,
    duration_ui: Math.min(dur, 8), ui_frames_to_use: 9, seed_ui: 42,
    randomize_seed: true, ui_guidance_scale: 1, improve_texture_flag: true,
  };
  const sub = kind === "text"
    ? client.submit("/text_to_video", { ...common, mode: "text-to-video", input_image_filepath: null, input_video_filepath: null })
    : client.submit("/image_to_video", { ...common, mode: "image-to-video", input_image_filepath: handle_file(imageFile), input_video_filepath: null });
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

async function done(url, title) {
  status("Tayyor! Yuklanmoqda…", 100);
  let src = url, blob = null;
  try {
    blob = await (await fetch(url)).blob();
    src = URL.createObjectURL(blob);
  } catch { /* URL orqali ko'rsatamiz */ }
  $("video").src = src;
  $("downloadBtn").href = src;
  show("result");
  $("video").play().catch(() => {});
  $("goBtn").disabled = false;
  job = null;
  await saveVideo({ title, created: Date.now(), blob, url });
  renderGallery();
}

function fail(text) {
  $("error").textContent = text;
  show("error");
  $("goBtn").disabled = false;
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
