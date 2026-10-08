import { CONFIG, ALL_PLAYER_IDS } from "../shared/sim.js";

// In-match overlay: player cards (name + one health segment per life),
// status line, mute button. Blue (2) and yellow (4) on the left, red (1) and
// green (3) on the right; cards of players not in the room are hidden.

function createCard(id) {
  const card = document.getElementById(`card-${id}`);
  const nameEl = card.querySelector(".card-name");
  const box = card.querySelector(".pips");
  const pips = [];
  for (let i = 0; i < CONFIG.maxHealth; i++) {
    const pip = document.createElement("span");
    pip.className = "pip";
    box.appendChild(pip);
    pips.push(pip);
  }

  let shown = CONFIG.maxHealth;
  return {
    // health: lives left; null/undefined: not in this match (card hidden);
    // 0: eliminated (card dimmed)
    set(health) {
      if (card.hidden !== (health == null)) card.hidden = health == null;
      card.classList.toggle("is-out", health === 0);
      const value = health ?? CONFIG.maxHealth;
      if (value === shown) return;
      pips.forEach((pip, i) => {
        const wasFull = i < shown;
        const full = i < value;
        pip.classList.toggle("lost", !full);
        if (wasFull && !full) {
          pip.classList.remove("just-lost");
          void pip.offsetWidth; // restart the animation
          pip.classList.add("just-lost");
        }
      });
      if (value < shown) {
        card.classList.remove("hit");
        void card.offsetWidth;
        card.classList.add("hit");
      }
      shown = value;
    },
    setName(name) {
      if (nameEl.textContent !== name) nameEl.textContent = name;
    },
    setYou(isYou) {
      card.classList.toggle("is-you", isYou);
    },
  };
}

export function createHud() {
  const status = document.getElementById("status");
  const cards = Object.fromEntries(ALL_PLAYER_IDS.map((id) => [id, createCard(id)]));

  return {
    // health: number, or null/undefined when that player is not in the game
    setHealth(id, health) {
      cards[id].set(health);
    },
    setName(id, name) {
      cards[id].setName(name);
    },
    setYou(id) {
      for (const [cid, card] of Object.entries(cards)) card.setYou(Number(cid) === id);
    },
    setStatus(text) {
      if (status.textContent !== text) status.textContent = text;
    },
    // speaker button + M key
    bindMute(sfx) {
      const button = document.getElementById("mute-button");
      // small single-colour speaker icon (emoji render big and colourful on phones)
      const SPEAKER = '<path d="M2 6h3l4-3v10l-4-3H2z" fill="currentColor" stroke="none"/>';
      const WAVES = '<path d="M11 5.5c1 .8 1 4.2 0 5M12.8 3.8c2 1.8 2 6.6 0 8.4"/>';
      const CROSS = '<path d="M11 6l4 4M15 6l-4 4"/>';
      const render = (muted) => {
        button.innerHTML = `<svg viewBox="0 0 16 16" aria-hidden="true">${SPEAKER}${muted ? CROSS : WAVES}</svg>`;
        button.title = muted ? "Sesi aç (M)" : "Sesi kapat (M)";
      };
      render(sfx.muted);
      sfx.onMuteChange(render);
      button.addEventListener("click", () => sfx.setMuted(!sfx.muted));
      window.addEventListener("keydown", (e) => {
        if (e.code === "KeyM" && !e.repeat && !(e.target instanceof HTMLInputElement)) sfx.setMuted(!sfx.muted);
      });
    },
  };
}
