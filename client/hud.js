import { CONFIG } from "../shared/sim.js";

// DOM overlay: player cards with hearts, status line, victory screen.
// Blue (player 2) is shown on the left, red (player 1) on the right.
const WIN_TEXT = { 1: "Kirmizi Aldi Eli Helal!", 2: "Mavi Aldi Eli Helal!" };
const HEART_PATH =
  "M12 21s-7.5-4.6-10-9.3C.3 8.4 2 4.5 5.8 4.1 8.1 3.9 9.9 5.2 12 7.5c2.1-2.3 3.9-3.6 6.2-3.4 3.8.4 5.5 4.3 3.8 7.6C19.5 16.4 12 21 12 21z";
const SVG_NS = "http://www.w3.org/2000/svg";

function createCard(id) {
  const card = document.getElementById(`card-${id}`);
  const hearts = [];
  const box = card.querySelector(".hearts");
  for (let i = 0; i < CONFIG.maxHealth; i++) {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", HEART_PATH);
    svg.appendChild(path);
    box.appendChild(svg);
    hearts.push(svg);
  }
  // red's card is right-aligned: its hearts drain from the outside in too
  if (id === 1) hearts.reverse();

  let shown = CONFIG.maxHealth;
  return {
    set(health) {
      card.classList.toggle("absent", health == null);
      const value = health ?? CONFIG.maxHealth;
      if (value === shown) return;
      const lostOne = value < shown;
      hearts.forEach((h, i) => {
        const wasFull = i < shown;
        const full = i < value;
        h.classList.toggle("lost", !full);
        if (wasFull && !full) {
          h.classList.remove("just-lost");
          void h.getBoundingClientRect(); // restart the animation
          h.classList.add("just-lost");
        }
      });
      if (lostOne) {
        card.classList.remove("hit");
        void card.offsetWidth;
        card.classList.add("hit");
      }
      shown = value;
    },
    setYou(isYou) {
      card.classList.toggle("is-you", isYou);
    },
  };
}

export function createHud() {
  const status = document.getElementById("status");
  const victory = document.getElementById("victory-div");
  const victoryText = document.getElementById("victory-p");
  const restart = document.getElementById("restart-button");
  const cards = { 1: createCard(1), 2: createCard(2) };
  let winnerShown = null;

  return {
    // health: number, or null/undefined when that player is not in the game
    setHealth(id, health) {
      cards[id].set(health);
    },
    setYou(id) {
      for (const [cid, card] of Object.entries(cards)) card.setYou(Number(cid) === id);
    },
    setStatus(text) {
      if (status.textContent !== text) status.textContent = text;
    },
    showWinner(winnerId, extra = "") {
      const key = winnerId ? `${winnerId}${extra}` : "";
      if (key === winnerShown) return;
      winnerShown = key;
      if (!winnerId) {
        victory.style.display = "none";
        return;
      }
      victoryText.textContent = WIN_TEXT[winnerId] + extra;
      victory.style.display = "flex";
    },
    // speaker button + M key
    bindMute(sfx) {
      const button = document.getElementById("mute-button");
      const render = (muted) => {
        button.textContent = muted ? "🔇" : "🔊";
        button.title = muted ? "Sesi aç (M)" : "Sesi kapat (M)";
      };
      render(sfx.muted);
      sfx.onMuteChange(render);
      button.addEventListener("click", () => sfx.setMuted(!sfx.muted));
      window.addEventListener("keydown", (e) => {
        if (e.code === "KeyM" && !e.repeat) sfx.setMuted(!sfx.muted);
      });
    },
    setRestartLabel(text) {
      restart.textContent = text;
    },
    onRestart(cb) {
      restart.onclick = cb;
    },
  };
}
