import { TICK_RATE } from "../shared/sim.js";
import { cleanName, cleanRoomCode } from "../shared/protocol.js";

// Menu, lobby, countdown, end-of-match and message screens. Pure DOM; the
// game modes call the setters below and the UI calls back on button presses.

const NAME_KEY = "fight.name";
const TEAM = { 1: "Kırmızı", 2: "Mavi" };
const ERRORS = {
  not_found: "Bu kodla açık bir oda yok. Kodu kontrol et ya da yeni oda kur.",
  full: "Oda dolu.",
  bad_code: "Geçerli bir oda kodu gir.",
};

const $ = (id) => document.getElementById(id);

function store(key, value) {
  try {
    if (value === undefined) return localStorage.getItem(key);
    localStorage.setItem(key, value);
  } catch {
    // storage blocked: not remembered
  }
  return null;
}

export function createUi() {
  const screens = ["menu", "lobby", "countdown", "end", "message"].map((n) => $(`screen-${n}`));
  let current = null;
  function show(name) {
    if (current === name) return;
    current = name;
    for (const s of screens) s.hidden = s.id !== `screen-${name}`;
    document.body.classList.toggle("in-match", name === null || name === "countdown");
  }

  // ------------------------------------------------------------ menu
  const nameInput = $("name-input");
  const codeInput = $("code-input");
  nameInput.value = store(NAME_KEY) ?? "";

  function readName() {
    const name = cleanName(nameInput.value, "");
    store(NAME_KEY, name);
    return name;
  }

  function showMenu({ onPlay, onLocal, error, code, allowLocal = true }) {
    show("menu");
    $("menu-error").hidden = !error;
    $("menu-error").textContent = ERRORS[error] ?? error ?? "";
    if (code) codeInput.value = code;
    $("btn-local").hidden = !allowLocal;
    $("btn-quick").onclick = () => onPlay({ mode: "quick", name: readName() });
    $("btn-create").onclick = () => onPlay({ mode: "create", name: readName() });
    const join = () => {
      const room = cleanRoomCode(codeInput.value);
      if (!room) {
        $("menu-error").hidden = false;
        $("menu-error").textContent = ERRORS.bad_code;
        codeInput.focus();
        return;
      }
      onPlay({ mode: "join", room, name: readName() });
    };
    $("btn-join").onclick = join;
    codeInput.onkeydown = (e) => e.key === "Enter" && join();
    $("btn-local").onclick = onLocal;
    (code ? $("btn-join") : nameInput.value ? $("btn-quick") : nameInput).focus();
  }

  // ------------------------------------------------------------ in a room
  let myId = 0;
  let room = null; // last { code, quick, phase, players }
  let onReady = () => {};
  let onLeave = () => {};
  let readyWanted = false;

  $("btn-leave").onclick = () => onLeave();
  $("btn-end-menu").onclick = () => onLeave();
  $("btn-message-menu").onclick = () => onLeave();
  $("btn-ready").onclick = () => onReady(!readyWanted);
  $("btn-rematch").onclick = () => onReady(!readyWanted);
  $("btn-copy").onclick = async () => {
    const url = new URL(location.href);
    url.search = `?room=${room?.code ?? ""}`;
    try {
      await navigator.clipboard.writeText(url.toString());
      $("btn-copy").textContent = "Kopyalandı";
    } catch {
      $("btn-copy").textContent = url.toString();
    }
    setTimeout(() => ($("btn-copy").textContent = "Davet linkini kopyala"), 2000);
  };

  function renderLobby() {
    const players = room?.players ?? [];
    const me = players.find((p) => p.id === myId);
    readyWanted = !!me?.ready;
    $("room-code").textContent = room?.code ?? "-----";
    $("room-code-box").hidden = !!room?.quick;
    $("lobby-kicker").textContent = room?.quick ? "Hızlı oyun" : "Özel oda";
    const full = players.length >= 2;
    $("lobby-title").textContent = !full
      ? room?.quick
        ? "Rakip aranıyor"
        : "Rakip bekleniyor"
      : "Hazır olunca başla";
    for (const slot of document.querySelectorAll(".slot")) {
      const id = Number(slot.dataset.id);
      const p = players.find((pl) => pl.id === id);
      slot.classList.toggle("is-empty", !p);
      slot.classList.toggle("is-ready", !!p?.ready);
      slot.querySelector(".slot-name").textContent = p ? p.name + (p.id === myId ? " (sen)" : "") : "Bekleniyor…";
      slot.querySelector(".slot-state").textContent = !p ? "Boş" : p.ready ? "Hazır" : "Bekliyor";
    }
    const readyBtn = $("btn-ready");
    readyBtn.hidden = !full || room?.quick;
    readyBtn.classList.toggle("is-on", readyWanted);
    readyBtn.textContent = readyWanted ? "Hazırım ✓" : "Hazır";
  }

  function renderEnd(winner) {
    const players = room?.players ?? [];
    const other = players.find((p) => p.id !== myId);
    const me = players.find((p) => p.id === myId);
    readyWanted = !!me?.ready;
    const won = winner === myId;
    $("end-kicker").textContent = "Maç sonu";
    $("end-title").textContent = won ? "Zafer" : "Yenilgi";
    $("end-title").classList.toggle("is-loss", !won);
    let sub = won ? `${other?.name ?? "Rakip"} yenildi.` : `${other?.name ?? "Rakip"} kazandı.`;
    if (!other) sub = "Rakip oyundan ayrıldı.";
    else if (other.ready && !readyWanted) sub = `${other.name} rövanş istiyor.`;
    else if (readyWanted) sub = "Rakibin onayı bekleniyor…";
    $("end-sub").textContent = sub;
    const btn = $("btn-rematch");
    btn.hidden = !other;
    btn.classList.toggle("is-on", readyWanted);
    btn.textContent = readyWanted ? "Rövanş istendi ✓" : "Rövanş";
  }

  let lastCount = null;
  function renderCountdown(ticksLeft) {
    const n = Math.max(1, Math.ceil(ticksLeft / TICK_RATE));
    if (n === lastCount) return;
    lastCount = n;
    const el = $("countdown-number");
    el.textContent = String(n);
    el.classList.remove("pop");
    void el.offsetWidth;
    el.classList.add("pop");
  }

  return {
    showMenu,

    // online session wiring
    bindRoom({ ready, leave }) {
      onReady = ready;
      onLeave = leave;
    },
    setMe(id) {
      myId = id;
    },
    setRoom(info) {
      room = info;
    },
    get room() {
      return room;
    },
    // called every frame by the online mode with the latest server state
    update({ phase, winner, countdown }) {
      if (phase === "connecting") {
        showMessage("Bağlantı", "Sunucuya bağlanılıyor…", "", false);
      } else if (phase === "waiting" || phase === "lobby") {
        show("lobby");
        renderLobby();
      } else if (phase === "countdown") {
        show("countdown");
        renderCountdown(countdown);
      } else if (phase === "playing") {
        lastCount = null;
        show(null);
      } else if (phase === "ended") {
        show("end");
        renderEnd(winner);
      }
    },
    showMessage,
    // local mode: no menu screens during play
    hideAll() {
      show(null);
    },
    // local mode end screen (no rematch handshake)
    showLocalEnd(winner, { rematch, leave }) {
      show("end");
      $("end-kicker").textContent = "Maç sonu";
      $("end-title").textContent = `${TEAM[winner]} kazandı`;
      $("end-title").classList.remove("is-loss");
      $("end-sub").textContent = "";
      $("btn-rematch").hidden = false;
      $("btn-rematch").classList.remove("is-on");
      $("btn-rematch").textContent = "Tekrar";
      $("btn-rematch").onclick = rematch;
      $("btn-end-menu").onclick = leave;
    },
  };

  function showMessage(kicker, title, text, withButton = true) {
    show("message");
    $("message-kicker").textContent = kicker;
    $("message-title").textContent = title;
    $("message-text").textContent = text;
    $("btn-message-menu").hidden = !withButton;
  }
}
