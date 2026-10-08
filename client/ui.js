import { TICK_RATE } from "../shared/sim.js";
import { cleanName, cleanRoomCode } from "../shared/protocol.js";

// Menu, lobby, countdown, end-of-match and message screens. Pure DOM; the
// game modes call the setters below and the UI calls back on button presses.

const NAME_KEY = "fight.name";
const TEAM = { 1: "Kırmızı", 2: "Mavi", 3: "Yeşil", 4: "Sarı" };
const ERRORS = {
  not_found: "Bu kodla açık bir oda yok. Kodu kontrol et ya da yeni oda kur.",
  full: "Oda dolu.",
  in_progress: "Bu odada maç sürüyor. Bitince tekrar dene.",
  bad_code: "Geçerli bir oda kodu gir.",
};

const $ = (id) => document.getElementById(id);
// the online mode calls update() every frame: only touch the DOM on change
const setText = (el, text) => {
  if (el.textContent !== text) el.textContent = text;
};
const setHidden = (el, hidden) => {
  if (el.hidden !== hidden) el.hidden = hidden;
};

function store(key, value) {
  try {
    if (value === undefined) return localStorage.getItem(key);
    localStorage.setItem(key, value);
  } catch {
    // storage blocked: not remembered
  }
  return null;
}

// navigator.clipboard only exists on secure pages (https / localhost); the
// game is usually opened over plain http, so fall back to execCommand.
async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to the old way
  }
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.cssText = "position:fixed;top:0;left:0;opacity:0;";
  document.body.appendChild(area);
  area.select();
  area.setSelectionRange(0, text.length);
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  area.remove();
  return ok;
}

export function createUi() {
  const screens = ["menu", "lobby", "countdown", "end", "message", "confirm"].map((n) => $(`screen-${n}`));
  let current = null;
  function show(name) {
    if (current === name) return;
    current = name;
    for (const s of screens) s.hidden = s.id !== `screen-${name}`;
    // the quit confirmation floats over a running match (online cannot pause)
    document.body.classList.toggle("in-match", name === null || name === "countdown" || name === "confirm");
  }

  // ------------------------------------------------------------ quit during a match
  let confirmOpen = false;
  function openConfirm() {
    if (current !== null && current !== "countdown") return; // only from a match
    confirmOpen = true;
    show("confirm");
    $("btn-confirm-stay").focus();
  }
  function closeConfirm() {
    if (!confirmOpen) return;
    confirmOpen = false;
    show(null);
  }
  $("quit-button").onclick = openConfirm;
  $("btn-confirm-stay").onclick = closeConfirm;
  $("btn-confirm-quit").onclick = () => {
    confirmOpen = false;
    onLeave();
  };
  window.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || e.target instanceof HTMLInputElement) return;
    if (confirmOpen) closeConfirm();
    else openConfirm();
  });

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
    room = null;
    myId = 0;
    readyWanted = false;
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
    // (an on-handler returning false cancels the key, e.g. Backspace)
    codeInput.onkeydown = (e) => {
      if (e.key === "Enter") join();
    };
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
    const ok = await copyText(url.toString());
    setText($("btn-copy"), ok ? "Kopyalandı" : "Kopyalanamadı");
    setTimeout(() => setText($("btn-copy"), "Davet linkini kopyala"), 2000);
  };

  // autoStart: quick match, ticks until the countdown starts (0: not running)
  function renderLobby(autoStart) {
    const players = room?.players ?? [];
    const max = room?.max ?? 4;
    const me = players.find((p) => p.id === myId);
    readyWanted = !!me?.ready;
    setText($("room-code"), room?.code ?? "-----");
    setHidden($("room-code-box"), !!room?.quick);
    setText($("lobby-kicker"), `${room?.quick ? "Hızlı oyun" : "Özel oda"} · ${players.length}/${max}`);
    const enough = players.length >= 2;
    let title;
    if (!enough) title = room?.quick ? "Rakip aranıyor" : "Oyuncular bekleniyor";
    else if (room?.quick) title = autoStart > 0 ? `${Math.ceil(autoStart / TICK_RATE)} sn içinde başlıyor` : "Başlıyor";
    else {
      const ready = players.filter((p) => p.ready).length;
      title = ready === players.length ? "Başlıyor" : `Hazır olunca başla (${ready}/${players.length})`;
    }
    setText($("lobby-title"), title);
    for (const slot of document.querySelectorAll(".slot")) {
      const id = Number(slot.dataset.id);
      const p = players.find((pl) => pl.id === id);
      slot.classList.toggle("is-empty", !p);
      slot.classList.toggle("is-ready", !!p?.ready);
      setText(slot.querySelector(".slot-name"), p ? p.name + (p.id === myId ? " (sen)" : "") : "Bekleniyor…");
      setText(slot.querySelector(".slot-state"), !p ? "Boş" : room?.quick ? "Hazır" : p.ready ? "Hazır" : "Bekliyor");
    }
    const readyBtn = $("btn-ready");
    setHidden(readyBtn, !enough || !!room?.quick);
    readyBtn.classList.toggle("is-on", readyWanted);
    setText(readyBtn, readyWanted ? "Hazırım ✓" : "Hazır");
  }

  function renderEnd(winner) {
    const players = room?.players ?? [];
    const others = players.filter((p) => p.id !== myId);
    const me = players.find((p) => p.id === myId);
    const winnerName = players.find((p) => p.id === winner)?.name ?? TEAM[winner] ?? "Rakip";
    readyWanted = !!me?.ready;
    const won = winner === myId;
    setText($("end-kicker"), "Maç sonu");
    setText($("end-title"), won ? "Zafer" : "Yenilgi");
    $("end-title").classList.toggle("is-loss", !won);
    let sub = won ? (others.length > 1 ? "Ayakta kalan son sensin." : `${others[0]?.name ?? "Rakip"} yenildi.`) : `${winnerName} kazandı.`;
    const wanting = players.filter((p) => p.ready).length;
    if (!others.length) sub = "Diğer oyuncular ayrıldı.";
    else if (wanting > 0) sub = `Rövanş: ${wanting}/${players.length} hazır${readyWanted ? ", diğerleri bekleniyor…" : ""}`;
    setText($("end-sub"), sub);
    const btn = $("btn-rematch");
    setHidden(btn, !others.length);
    btn.classList.toggle("is-on", readyWanted);
    setText(btn, readyWanted ? "Rövanş istendi ✓" : "Rövanş");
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
    bindRoom({ ready, leave, quitText }) {
      onReady = ready;
      onLeave = leave;
      setText($("confirm-text"), quitText ?? "Odadan ayrılırsın; rakibin lobiye döner.");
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
    update({ phase, winner, countdown, autoStart }) {
      // keep the quit question up while the match runs underneath
      if (confirmOpen && (phase === "playing" || phase === "countdown")) return;
      confirmOpen = false;
      if (phase === "connecting") {
        showMessage("Bağlantı", "Sunucuya bağlanılıyor…", "", false);
      } else if (phase === "waiting" || phase === "lobby") {
        show("lobby");
        renderLobby(autoStart);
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
      confirmOpen = false;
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
    setText($("message-kicker"), kicker);
    setText($("message-title"), title);
    setText($("message-text"), text);
    setHidden($("btn-message-menu"), !withButton);
  }
}
