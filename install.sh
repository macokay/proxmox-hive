#!/usr/bin/env bash

# Copyright (c) 2026 Mac O Kay
# Author: macokay
# License: MIT
# Source: https://github.com/macokay/proxmox-hive

set -euo pipefail

# ─── Colours ────────────────────────────────────────────────────────────────
YW=$(echo "\033[33m")
GN=$(echo "\033[1;92m")
RD=$(echo "\033[01;31m")
BL=$(echo "\033[36m")
CL=$(echo "\033[m")
CM="${GN}✓${CL}"
CROSS="${RD}✗${CL}"

msg_info()  { echo -e " ${BL}[i]${CL} $1 ..." >&2; }
msg_ok()    { echo -e " ${CM} $1" >&2; }
msg_error() { echo -e " ${CROSS} $1" >&2; exit 1; }

header_info() {
  clear
  cat <<'EOF'
  ____   ____    ___ __  __ __  __   ___ __  __  _   _  ___ __     __ _____
  |  _ \ |  _ \  / _ \\ \/ /|  \/  | / _ \\ \/ / | | | ||_ _|\ \   / /| ____|
  | |_) || |_) || | | |\  / | |\/| || | | |\  /  | |_| | | |  \ \ / / |  _|
  |  __/ |  _ < | |_| |/  \ | |  | || |_| |/  \  |  _  | | |   \ V /  | |___
  |_|    |_| \_\ \___//_/\_\|_|  |_| \___//_/\_\ |_| |_||___|   \_/   |_____|

EOF
  echo -e " ${YW}Proxmox Hive — unified Proxmox update dashboard${CL}"
  echo
}

# ─── Requirements ────────────────────────────────────────────────────────────
check_root() {
  if [[ $EUID -ne 0 ]]; then
    msg_error "This script must be run as root (try: sudo bash install.sh)"
  fi
}

check_os() {
  if ! command -v apt-get &>/dev/null; then
    msg_error "This installer requires a Debian / Ubuntu based system"
  fi
}

# ─── Docker ──────────────────────────────────────────────────────────────────
install_docker() {
  if command -v docker &>/dev/null; then
    msg_ok "Docker already installed ($(docker --version | awk '{print $3}' | tr -d ','))"
    return
  fi

  msg_info "Installing Docker"
  apt-get update -qq >/dev/null 2>&1
  apt-get install -y -qq ca-certificates curl gnupg lsb-release >/dev/null 2>&1

  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/$(. /etc/os-release && echo "$ID")/gpg \
    | gpg --dearmor -o /etc/apt/keyrings/docker.gpg 2>/dev/null
  chmod a+r /etc/apt/keyrings/docker.gpg

  echo \
    "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] \
    https://download.docker.com/linux/$(. /etc/os-release && echo "$ID") \
    $(lsb_release -cs) stable" \
    > /etc/apt/sources.list.d/docker.list

  apt-get update -qq >/dev/null 2>&1
  apt-get install -y -qq docker-ce docker-ce-cli containerd.io docker-compose-plugin >/dev/null 2>&1
  systemctl enable --now docker >/dev/null 2>&1
  msg_ok "Installed Docker"
}

# ─── Proxmox Hive ────────────────────────────────────────────────────────────
INSTALL_DIR="/opt/proxmox-hive"
PORT="${PORT:-3000}"

resolve_image() {
  local tag
  tag=$(curl -fsSL -o /dev/null -w '%{url_effective}' \
    https://github.com/macokay/proxmox-hive/releases/latest \
    | grep -o '[^/]*$' | sed 's/^v//')
  if [[ -n "$tag" && "$tag" =~ ^[0-9] ]]; then
    echo "ghcr.io/macokay/proxmox-hive:${tag}"
  else
    echo "ghcr.io/macokay/proxmox-hive:latest"
  fi
}

IMAGE=$(resolve_image)

deploy_proxmox_hive() {
  msg_info "Setting up Proxmox Hive in ${INSTALL_DIR}"
  mkdir -p "$INSTALL_DIR"

  cat > "$INSTALL_DIR/docker-compose.yml" <<EOF
services:
  proxmox-hive:
    image: ${IMAGE}
    container_name: proxmox-hive
    ports:
      - "${PORT}:3000"
    volumes:
      - proxmox-hive-data:/data
      - /var/run/docker.sock:/var/run/docker.sock
      - ${INSTALL_DIR}:${INSTALL_DIR}
    restart: unless-stopped
    environment:
      - NODE_ENV=production

volumes:
  proxmox-hive-data:
EOF
  msg_ok "Created ${INSTALL_DIR}/docker-compose.yml"

  msg_info "Pulling Proxmox Hive image"
  docker compose -f "$INSTALL_DIR/docker-compose.yml" pull -q
  msg_ok "Pulled image"

  msg_info "Starting Proxmox Hive"
  docker compose -f "$INSTALL_DIR/docker-compose.yml" up -d --remove-orphans
  msg_ok "Started Proxmox Hive"
}

# ─── LXC creation ────────────────────────────────────────────────────────────
LXC_HOSTNAME="proxmox-hive"
LXC_CORES=1
LXC_RAM=1536
LXC_DISK=4

get_template() {
  # Use already-downloaded Debian 12 template if available
  local tmpl
  tmpl=$(pveam list local 2>/dev/null \
    | awk '/debian-12-standard/ {print $1}' \
    | sed 's|local:vztmpl/||' \
    | sort -V | tail -1)

  if [[ -z "$tmpl" ]]; then
    msg_info "Downloading Debian 12 template"
    pveam update >/dev/null 2>&1 || true
    tmpl=$(pveam available --section system 2>/dev/null \
      | awk '/debian-12-standard/ {print $NF}' \
      | sort -V | tail -1)
    [[ -z "$tmpl" ]] && msg_error "Could not find Debian 12 template in catalog"
    pveam download local "$tmpl" 2>&1 | grep -v "^$" >&2 || msg_error "Failed to download template: $tmpl"
    msg_ok "Downloaded $tmpl"
  fi

  echo "$tmpl"
}

get_storage() {
  # Active storages that can hold a container disk. The Proxmox default wins,
  # otherwise the first one.
  { pvesm status --content rootdir 2>/dev/null || true; } | awk '
    NR > 1 && $3 == "active" {
      if (first == "") first = $1
      if ($1 == "local-lvm" || $1 == "local-zfs") preferred = $1
    }
    END { print (preferred != "" ? preferred : first) }'
}

# ─── Welcome screen ──────────────────────────────────────────────────────────
# Only for the container this script creates. The address and port are read at
# every login, so a new DHCP lease or an edited compose file shows up by itself.
install_banner() {
  local ctid="$1" banner
  banner=$(mktemp)
  cat > "$banner" <<'EOF'
case $- in *i*) ;; *) return ;; esac
[ -z "${SSH_CONNECTION:-}${SSH_TTY:-}" ] && [ -t 1 ] && printf '\033[3J\033[H\033[2J'
_ip=$(ip -4 route get 1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p' | head -1)
_port=$(sed -n 's/.*"\([0-9]*\):3000".*/\1/p' /opt/proxmox-hive/docker-compose.yml 2>/dev/null | head -1)
_os=$(. /etc/os-release && echo "$NAME - Version: $VERSION_ID")
printf '\n\033[1;33mProxmox Hive LXC Container\033[m\n'
printf '  🌐  \033[33mProvided by: \033[1;92mMac O Kay \033[33m| GitHub: \033[1;92mhttps://github.com/macokay/proxmox-hive\033[m\n\n'
printf '  🖥️  \033[33mOS: \033[1;92m%s\033[m\n' "$_os"
printf '  🏠  \033[33mHostname: \033[1;92m%s\033[m\n' "$(uname -n)"
printf '  💡  \033[33mIP Address: \033[1;92m%s\033[m\n' "$_ip"
printf '  🔗  \033[33mWeb UI: \033[1;92mhttp://%s:%s\033[m\n\n' "$_ip" "${_port:-3000}"
unset _ip _port _os
EOF
  pct push "$ctid" "$banner" /etc/profile.d/00_proxmox-hive.sh --perms 644
  rm -f "$banner"
  pct exec "$ctid" -- bash -c \
    ": > /etc/motd; chmod -x /etc/update-motd.d/* 2>/dev/null; touch /root/.hushlogin"
}

create_lxc() {
  local ctid
  ctid=$(pvesh get /cluster/nextid 2>/dev/null || echo 200)

  local template
  template=$(get_template)

  local storage
  storage=$(get_storage)
  [[ -z "$storage" ]] && msg_error "No active storage accepts container disks"

  msg_info "Creating LXC container ${ctid} (${LXC_CORES} cores, ${LXC_RAM}MB RAM, ${LXC_DISK}GB)"
  pct create "$ctid" "local:vztmpl/${template}" \
    -hostname "$LXC_HOSTNAME" \
    -features nesting=1,keyctl=1 \
    -cores "$LXC_CORES" \
    -memory "$LXC_RAM" \
    -rootfs "${storage}:${LXC_DISK}" \
    -net0 name=eth0,bridge=vmbr0,ip=dhcp \
    -onboot 1 \
    -unprivileged 1 \
    -start 1 >/dev/null
  msg_ok "Created LXC ${ctid}"

  msg_info "Waiting for network"
  local ip=""
  for i in {1..30}; do
    ip=$(pct exec "$ctid" -- ip -4 addr show dev eth0 2>/dev/null \
      | awk '/inet / {gsub(/\/.*/, "", $2); print $2; exit}')
    [[ -n "$ip" ]] && break
    sleep 1
  done
  [[ -z "$ip" ]] && msg_error "LXC did not get an IP address"
  msg_ok "LXC is up at ${ip}"

  msg_info "Updating LXC packages"
  pct exec "$ctid" -- bash -c \
    "apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get dist-upgrade -y -qq && apt-get install -y -qq curl locales && locale-gen en_US.UTF-8 >/dev/null" >/dev/null 2>&1
  msg_ok "Packages up to date"

  msg_info "Configuring console auto-login"
  local _override
  _override=$(mktemp)
  cat > "$_override" << 'EOF'
[Service]
ExecStart=
ExecStart=-/sbin/agetty --autologin root --noclear --keep-baud tty%I 115200,38400,9600 $TERM
EOF
  pct exec "$ctid" -- mkdir -p /etc/systemd/system/container-getty@1.service.d
  pct push "$ctid" "$_override" /etc/systemd/system/container-getty@1.service.d/override.conf
  rm -f "$_override"
  pct exec "$ctid" -- bash -c \
    "systemctl daemon-reload && systemctl restart 'container-getty@1'" >/dev/null
  msg_ok "Console auto-login enabled"

  msg_info "Configuring console login banner"
  local _banner
  _banner=$(mktemp)
  cat > "$_banner" << 'EOF'
echo -e ""
echo -e "\033[1mProxmox Hive LXC Container\033[m"
echo -e "    🌐  \033[m\033[33m Provided by: \033[1;92mMac O Kay \033[33m| GitHub: \033[1;92mhttps://github.com/macokay/proxmox-hive\033[m"
echo ""
echo -e "    🖥️  \033[m\033[33m OS: \033[1;92m$(grep ^NAME /etc/os-release | cut -d= -f2 | tr -d '"') - Version: $(grep ^VERSION_ID /etc/os-release | cut -d= -f2 | tr -d '"')\033[m"
echo -e "    🏠  \033[m\033[33m Hostname: \033[1;92m$(hostname)\033[m"
echo -e "    💡  \033[m\033[33m IP Address: \033[1;92m$(hostname -I | awk '{print $1}')\033[m"
EOF
  pct push "$ctid" "$_banner" /etc/profile.d/00_lxc-details.sh --perms 0644
  rm -f "$_banner"
  msg_ok "Console login banner set"

  msg_info "Installing Proxmox Hive inside LXC ${ctid}"
  pct exec "$ctid" -- bash -c \
    "export LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8 && bash <(curl -fsSL https://raw.githubusercontent.com/macokay/proxmox-hive/main/install.sh)"

  msg_info "Adding the welcome screen"
  install_banner "$ctid"
  msg_ok "Welcome screen added"

  msg_info "Setting Proxmox tag and notes for CT ${ctid}"
  pct set "$ctid" --tags "mac-o-kay"
  pct set "$ctid" --description "<div align='center'>
<a href='https://github.com/macokay/proxmox-hive' target='_blank'>
<img src='https://raw.githubusercontent.com/macokay/proxmox-hive/main/misc/logo-112x112.png' alt='Logo' style='width:112px;height:112px;'/>
</a>
<h2>Proxmox Hive</h2>
<a href='https://www.buymeacoffee.com/macokay' target='_blank'>☕ Buy me a coffee</a>
<br><br>
<a href='https://github.com/macokay/proxmox-hive' target='_blank'>GitHub</a> &nbsp;
<a href='https://github.com/macokay/proxmox-hive/issues' target='_blank'>Issues</a>
</div>"
  msg_ok "Tag and notes set for CT ${ctid}"
}

# ─── Entry point ─────────────────────────────────────────────────────────────
header_info
check_root

# If running on a Proxmox node, offer LXC vs direct install
if command -v pct &>/dev/null; then
  CHOICE=$(whiptail --title "Proxmox Hive — Installation" \
    --menu "\nWhere should Proxmox Hive be installed?" 14 55 2 \
    "1" "New LXC container (recommended)" \
    "2" "This Proxmox node directly" \
    3>&1 1>&2 2>&3) || msg_error "Installation cancelled"

  case "$CHOICE" in
    1) create_lxc ;;
    2)
      check_os
      install_docker
      deploy_proxmox_hive
      IP=$(hostname -I | awk '{print $1}')
      echo
      echo -e " ${GN}Proxmox Hive is running!${CL}"
      echo -e " Access it at: ${BL}http://${IP}:${PORT}${CL}"
      echo
      ;;
  esac
else
  check_os
  install_docker
  deploy_proxmox_hive
  IP=$(hostname -I | awk '{print $1}')
  echo
  echo -e " ${GN}Proxmox Hive is running!${CL}"
  echo -e " Access it at: ${BL}http://${IP}:${PORT}${CL}"
  echo
fi
