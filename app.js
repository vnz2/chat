import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { SUPABASE_URL, SUPABASE_ANON_KEY, INITIAL_LIMIT } from "./config.js";
// ---- DEBUG (zeigt Fehler direkt im Chatfenster) ----
window.addEventListener("error", (e) => {
  const msg = `JS error: ${e.message}`;
  const box = document.getElementById("messages");
  if (box) box.innerHTML = `<div class="msg"><div class="msg-head"><span class="msg-name">system</span><span class="msg-room">debug</span><span>–</span></div><div class="msg-text">${msg}</div></div>`;
  const ct = document.getElementById("connText");
  if (ct) ct.textContent = "Fehler (siehe Debug)";
});

window.addEventListener("unhandledrejection", (e) => {
  const msg = `Promise error: ${String(e.reason?.message || e.reason)}`;
  const box = document.getElementById("messages");
  if (box) box.innerHTML = `<div class="msg"><div class="msg-head"><span class="msg-name">system</span><span class="msg-room">debug</span><span>–</span></div><div class="msg-text">${msg}</div></div>`;
  const ct = document.getElementById("connText");
  if (ct) ct.textContent = "Fehler (siehe Debug)";
});

const el = (id) => document.getElementById(id);

const connDot = el("connDot");
const connText = el("connText");
const messagesEl = el("messages");
const form = el("form");
const nameInput = el("name");
const roomSelect = el("room");
const msgInput = el("message");
const clearLocalBtn = el("clearLocal");

function setConn(ok, text){
  connText.textContent = text;
  connDot.classList.toggle("ok", !!ok);
}

function escapeHtml(s){
  return s.replace(/[&<>"']/g, (c) => ({ "&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#039;" }[c]));
}

function fmtTime(iso){
  const d = new Date(iso);
  return d.toLocaleString("de-DE", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" });
}

function scrollToBottom(){
  messagesEl.scrollTop = messagesEl.scrollHeight;
}

function renderMessage(m){
  const div = document.createElement("div");
  div.className = "msg";
  div.innerHTML = \`
    <div class="msg-head">
      <span class="msg-name">\${escapeHtml(m.name)}</span>
      <span class="msg-room">\${escapeHtml(m.room)}</span>
      <span>\${fmtTime(m.created_at)}</span>
    </div>
    <div class="msg-text">\${escapeHtml(m.text)}</div>
  \`;
  return div;
}

function cacheKey(room){ return `chat_cache_${room}`; }

function saveCache(room, list){
  try{
    localStorage.setItem(cacheKey(room), JSON.stringify(list.slice(-INITIAL_LIMIT)));
  }catch{}
}

function loadCache(room){
  try{
    const raw = localStorage.getItem(cacheKey(room));
    return raw ? JSON.parse(raw) : [];
  }catch{ return []; }
}

function clearUI(){
  messagesEl.innerHTML = "";
}

function setUI(list){
  clearUI();
  for(const m of list){
    messagesEl.appendChild(renderMessage(m));
  }
  scrollToBottom();
}

function normalizeName(s){
  const t = (s || "").trim();
  if(!t) return "anon";
  return t.slice(0, 24);
}

function normalizeText(s){
  return (s || "").trim().slice(0, 400);
}

function validateConfig(){
  return SUPABASE_URL && SUPABASE_ANON_KEY &&
    !SUPABASE_URL.includes("YOUR_PROJECT_REF") &&
    !SUPABASE_ANON_KEY.includes("YOUR_SUPABASE_ANON_PUBLIC_KEY");
}

let supabase = null;
let channel = null;
let currentRoom = "global";
let currentList = [];

async function loadInitial(room){
  // zuerst lokalen Cache anzeigen (schnelles UI)
  currentList = loadCache(room);
  if(currentList.length) setUI(currentList);

  // dann „echte“ Daten laden
  const { data, error } = await supabase
    .from("messages")
    .select("id, room, name, text, created_at")
    .eq("room", room)
    .order("created_at", { ascending: true })
    .limit(INITIAL_LIMIT);

  if(error) throw error;

  currentList = data || [];
  saveCache(room, currentList);
  setUI(currentList);
}

function subscribeRoom(room){
  if(channel){
    supabase.removeChannel(channel);
    channel = null;
  }
  channel = supabase
    .channel(`room:${room}`)
    .on("postgres_changes",
      { event: "INSERT", schema: "public", table: "messages", filter: `room=eq.${room}` },
      (payload) => {
        const m = payload.new;
        currentList.push(m);
        currentList = currentList.slice(-INITIAL_LIMIT);
        saveCache(room, currentList);
        messagesEl.appendChild(renderMessage(m));
        scrollToBottom();
      }
    )
    .subscribe((status) => {
      if(status === "SUBSCRIBED") setConn(true, "verbunden");
      if(status === "CHANNEL_ERROR") setConn(false, "Fehler");
      if(status === "TIMED_OUT") setConn(false, "Timeout");
      if(status === "CLOSED") setConn(false, "getrennt");
    });
}

async function sendMessage(){
  const name = normalizeName(nameInput.value);
  const room = roomSelect.value;
  const text = normalizeText(msgInput.value);
  if(!text) return;

  msgInput.value = "";

  const { error } = await supabase
    .from("messages")
    .insert({ room, name, text });

  if(error){
    // Fehlermeldung im Chat anzeigen (lokal), ohne HTML-injection
    const fake = { room, name: "system", text: `Fehler beim Senden: ${error.message}`, created_at: new Date().toISOString() };
    messagesEl.appendChild(renderMessage(fake));
    scrollToBottom();
  }
}

async function switchRoom(room){
  currentRoom = room;
  setConn(false, "lädt…");
  await loadInitial(room);
  subscribeRoom(room);
}

function persistPrefs(){
  localStorage.setItem("chat_name", normalizeName(nameInput.value));
  localStorage.setItem("chat_room", roomSelect.value);
}

function restorePrefs(){
  const n = localStorage.getItem("chat_name");
  const r = localStorage.getItem("chat_room");
  if(n) nameInput.value = n;
  if(r) roomSelect.value = r;
}

async function main(){
  restorePrefs();

  if(!validateConfig()){
    setConn(false, "Setup nötig (config.js)");
    messagesEl.innerHTML = `
      <div class="msg">
        <div class="msg-head"><span class="msg-name">system</span><span class="msg-room">setup</span><span>–</span></div>
        <div class="msg-text">
          Bitte trage in <strong>config.js</strong> deine Supabase URL und den anon key ein.
          Danach neu deployen / Seite neu laden.
        </div>
      </div>
    `;
    return;
  }

  supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    realtime: { params: { eventsPerSecond: 10 } }
  });

  setConn(false, "verbindet…");

  currentRoom = roomSelect.value || "global";
  await switchRoom(currentRoom);

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    persistPrefs();
    await sendMessage();
  });

  roomSelect.addEventListener("change", async () => {
    persistPrefs();
    await switchRoom(roomSelect.value);
  });

  nameInput.addEventListener("change", persistPrefs);

  clearLocalBtn.addEventListener("click", () => {
    localStorage.removeItem(cacheKey(roomSelect.value));
    currentList = [];
    clearUI();
  });
}

main().catch((err) => {
  setConn(false, "Fehler");
  const fake = { room: "system", name: "system", text: String(err?.message || err), created_at: new Date().toISOString() };
  messagesEl.appendChild(renderMessage(fake));
});
