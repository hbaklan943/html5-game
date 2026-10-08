// DOM overlay: health, status line, victory screen.
// Red (player 1) is shown on the right, blue (player 2) on the left.
const HEALTH_EL = { 1: "health-right", 2: "health-left" };
const WIN_TEXT = { 1: "Kirmizi Aldi Eli Helal!", 2: "Mavi Aldi Eli Helal!" };

export function createHud() {
  const status = document.getElementById("status");
  const victory = document.getElementById("victory-div");
  const victoryText = document.getElementById("victory-p");
  const restart = document.getElementById("restart-button");
  let last = {};

  return {
    setHealth(id, value) {
      if (last[id] === value) return;
      last[id] = value;
      const el = document.getElementById(HEALTH_EL[id]);
      el.textContent = value == null ? "-" : `${value}❤`;
    },
    setStatus(text) {
      if (status.textContent !== text) status.textContent = text;
    },
    showWinner(winnerId, extra = "") {
      if (!winnerId) {
        victory.style.display = "none";
        return;
      }
      victoryText.textContent = WIN_TEXT[winnerId] + extra;
      victory.style.display = "flex";
    },
    setRestartLabel(text) {
      restart.textContent = text;
    },
    onRestart(cb) {
      restart.onclick = cb;
    },
  };
}
