#!/usr/bin/env bash
# One-shot server setup for a fresh Ubuntu VM (Oracle Cloud or any VPS).
# Safe to run again: it updates the code and restarts the game.
#
#   bash setup.sh
#
# Installs Node 22, opens the game port in the VM's own firewall, gets the
# code, and runs the game as a systemd service (starts on boot, restarts on
# crash). The cloud provider's firewall (Oracle: Security List) must allow
# the port too; that part is done in the web console.
set -euo pipefail

REPO="${REPO:-https://github.com/hbaklan943/html5-game-web.git}"
BRANCH="${BRANCH:-claude/practical-edison-m23lga}"
PORT="${PORT:-8080}"
DIR="$HOME/html5-game-web"
SERVICE=fight

step() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }

step "Node.js"
if command -v node >/dev/null && [ "$(node -p 'process.versions.node.split(".")[0]')" -ge 18 ]; then
  echo "node $(node -v) already installed"
else
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi
command -v git >/dev/null || sudo apt-get install -y git

step "Firewall on the VM: allow TCP $PORT"
# Oracle's Ubuntu images ship iptables rules that REJECT everything not
# explicitly allowed; insert our rule before that REJECT line.
if sudo iptables -C INPUT -p tcp --dport "$PORT" -j ACCEPT 2>/dev/null; then
  echo "already open"
else
  reject_line=$(sudo iptables -L INPUT --line-numbers -n | awk '/REJECT/ {print $1; exit}')
  if [ -n "$reject_line" ]; then
    sudo iptables -I INPUT "$reject_line" -p tcp --dport "$PORT" -j ACCEPT
  else
    sudo iptables -A INPUT -p tcp --dport "$PORT" -j ACCEPT
  fi
  if command -v netfilter-persistent >/dev/null; then
    sudo netfilter-persistent save
  else
    echo "note: netfilter-persistent not found; the rule lasts until reboot"
  fi
fi

step "Code ($BRANCH)"
if [ -d "$DIR/.git" ]; then
  git -C "$DIR" fetch origin "$BRANCH"
  git -C "$DIR" checkout -q "$BRANCH"
  git -C "$DIR" reset -q --hard "origin/$BRANCH"
else
  git clone -b "$BRANCH" "$REPO" "$DIR"
fi
(cd "$DIR" && npm ci --omit=dev --no-audit --no-fund)

step "Service"
sudo tee /etc/systemd/system/$SERVICE.service >/dev/null <<EOF
[Unit]
Description=Fight!!! game server
After=network.target

[Service]
Type=simple
User=$USER
WorkingDirectory=$DIR
ExecStart=$(command -v node) server/index.js
Environment=PORT=$PORT
Restart=always
RestartSec=2

[Install]
WantedBy=multi-user.target
EOF
sudo systemctl daemon-reload
sudo systemctl enable -q $SERVICE
sudo systemctl restart $SERVICE
sleep 1

step "Check"
if curl -fsS "http://localhost:$PORT/healthz" >/dev/null; then
  ip=$(curl -fsS --max-time 5 https://api.ipify.org || echo "<public-ip>")
  echo "Game server is running."
  echo "Open: http://$ip:$PORT/?room=TEST"
  echo "If that does not load from your PC, open TCP $PORT in the provider's"
  echo "firewall (Oracle: VCN -> Security List -> Ingress rule)."
  echo "Logs: journalctl -u $SERVICE -f"
else
  echo "Server did not answer; last log lines:"
  sudo journalctl -u $SERVICE -n 30 --no-pager
  exit 1
fi
