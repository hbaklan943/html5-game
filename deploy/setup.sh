#!/usr/bin/env bash
# One-shot server setup for a fresh Ubuntu VM (Oracle Cloud or any VPS).
# Safe to run again: it updates the code and restarts the game.
#
#   bash setup.sh
#   DOMAIN=name.duckdns.org bash setup.sh    # also HTTPS on that domain
#
# Installs Node 22, opens the game port in the VM's own firewall, gets the
# code, and runs the game as a systemd service (starts on boot, restarts on
# crash). It also installs a timer that checks GitHub every minute and
# applies new commits on the branch (deploy/update.sh). With DOMAIN set it
# puts Caddy in front for HTTPS (automatic Let's Encrypt certificate). The
# cloud provider's firewall (Oracle: Security List) must allow the ports
# too; that part is done in the web console.
set -euo pipefail

REPO="${REPO:-https://github.com/hbaklan943/html5-game-web.git}"
BRANCH="${BRANCH:-master}"
PORT="${PORT:-8080}"
DIR="$HOME/html5-game-web"
SERVICE=fight
# HTTPS domain: given once, remembered for later runs
DOMAIN_FILE="$HOME/.fight-domain"
DOMAIN="${DOMAIN:-$(cat "$DOMAIN_FILE" 2>/dev/null || true)}"

step() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }

# Oracle's Ubuntu images ship iptables rules that REJECT everything not
# explicitly allowed; insert ours before that REJECT line.
open_port() {
  local port=$1
  if sudo iptables -C INPUT -p tcp --dport "$port" -j ACCEPT 2>/dev/null; then
    echo "TCP $port already open"
    return
  fi
  local reject_line
  reject_line=$(sudo iptables -L INPUT --line-numbers -n | awk '/REJECT/ {print $1; exit}')
  if [ -n "$reject_line" ]; then
    sudo iptables -I INPUT "$reject_line" -p tcp --dport "$port" -j ACCEPT
  else
    sudo iptables -A INPUT -p tcp --dport "$port" -j ACCEPT
  fi
  if command -v netfilter-persistent >/dev/null; then
    sudo netfilter-persistent save
  else
    echo "note: netfilter-persistent not found; the rule lasts until reboot"
  fi
  echo "TCP $port opened"
}

# Everything runs inside main(), which bash parses completely before running:
# this script updates its own file (git reset), and bash would otherwise
# keep reading the changed file from the middle.
main() {
  step "Node.js"
  if command -v node >/dev/null && [ "$(node -p 'process.versions.node.split(".")[0]')" -ge 18 ]; then
    echo "node $(node -v) already installed"
  else
    curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
    sudo apt-get install -y nodejs
  fi
  command -v git >/dev/null || sudo apt-get install -y git

  step "Firewall on the VM: allow TCP $PORT"
  open_port "$PORT"

  step "Code ($BRANCH)"
  if [ -d "$DIR/.git" ]; then
    git -C "$DIR" fetch origin "$BRANCH"
    git -C "$DIR" checkout -q -B "$BRANCH" "origin/$BRANCH"
  else
    git clone -b "$BRANCH" "$REPO" "$DIR"
  fi
  (cd "$DIR" && npm ci --omit=dev --no-audit --no-fund)

  step "Service"
  sudo tee /etc/systemd/system/$SERVICE.service >/dev/null <<UNIT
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
UNIT
  sudo systemctl daemon-reload
  sudo systemctl enable -q $SERVICE
  sudo systemctl restart $SERVICE

  step "Auto-update (every minute, branch $BRANCH)"
  sudo tee /etc/systemd/system/$SERVICE-update.service >/dev/null <<UNIT
[Unit]
Description=Fight!!! auto-update from GitHub
After=network-online.target

[Service]
Type=oneshot
User=$USER
Environment=BRANCH=$BRANCH
ExecStart=/bin/bash $DIR/deploy/update.sh
UNIT
  sudo tee /etc/systemd/system/$SERVICE-update.timer >/dev/null <<UNIT
[Unit]
Description=Check GitHub for game updates every minute

[Timer]
OnBootSec=1min
OnUnitActiveSec=1min

[Install]
WantedBy=timers.target
UNIT
  sudo systemctl daemon-reload
  sudo systemctl enable -q --now $SERVICE-update.timer

  if [ -n "$DOMAIN" ]; then
    step "HTTPS for $DOMAIN (Caddy, automatic Let's Encrypt certificate)"
    echo "$DOMAIN" > "$DOMAIN_FILE"
    if ! command -v caddy >/dev/null; then
      sudo apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl gnupg
      curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' |
        sudo gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
      curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' |
        sudo tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
      sudo apt-get update
      sudo apt-get install -y caddy
    fi
    # Let's Encrypt checks the domain over port 80; Caddy then redirects to https
    open_port 80
    open_port 443
    # Caddy forwards WebSocket upgrades on its own; the game stays on $PORT
    sudo tee /etc/caddy/Caddyfile >/dev/null <<CADDY
$DOMAIN {
	encode gzip
	reverse_proxy localhost:$PORT
}
CADDY
    sudo systemctl enable -q caddy
    sudo systemctl reload caddy 2>/dev/null || sudo systemctl restart caddy
  fi
  sleep 1

  step "Check"
  if curl -fsS "http://localhost:$PORT/healthz" >/dev/null; then
    local ip
    ip=$(curl -fsS --max-time 5 https://api.ipify.org || echo "<public-ip>")
    echo "Game server is running."
    echo "Open: http://$ip:$PORT/"
    if [ -n "$DOMAIN" ]; then
      echo "      https://$DOMAIN/   (the first certificate can take a minute)"
      echo "If https does not load: $DOMAIN must point to $ip, and TCP 80 and 443"
      echo "must be open in the provider's firewall (Oracle: Security List, ingress rules)."
      echo "Caddy log: journalctl -u caddy -f"
    else
      echo "If that does not load from your PC, open TCP $PORT in the provider's"
      echo "firewall (Oracle: VCN, Security List, ingress rule)."
    fi
    echo "Logs: journalctl -u $SERVICE -f"
    echo "Auto-update log: journalctl -u $SERVICE-update -f"
  else
    echo "Server did not answer; last log lines:"
    sudo journalctl -u $SERVICE -n 30 --no-pager
    exit 1
  fi
}

main "$@"
