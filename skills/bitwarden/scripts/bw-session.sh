#!/usr/bin/env bash
# Bitwarden secure session wrapper
# Source this in a dedicated tmux session, never in main shell
#
# Usage:
#   tmux new-session -d -s bw-secure
#   tmux send-keys -t bw-secure 'source ~/.moltbot/scripts/bw-session.sh && bw_unlock' Enter

set -euo pipefail

# Ensure we're in tmux (session isolation)
if [[ -z "${TMUX:-}" ]]; then
  echo "ERROR: This script must run inside tmux for session isolation"
  echo "Run: tmux new-session -s bw-secure"
  return 1 2>/dev/null || exit 1
fi

# Disable history for this session
unset HISTFILE
set +o history

# Colors
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m'

bw_unlock() {
  echo -e "${YELLOW}Unlocking Bitwarden vault...${NC}"

  # Check if already logged in
  if ! bw login --check &>/dev/null; then
    echo -e "${YELLOW}Not logged in. Running bw login...${NC}"
    bw login
  fi

  # Get session key
  local session
  session=$(bw unlock --raw)

  if [[ -n "$session" ]]; then
    export BW_SESSION="$session"
    echo -e "${GREEN}Vault unlocked. Session active in this tmux window only.${NC}"
    echo -e "${YELLOW}Remember: 'bw_lock' when done, or 'exit' to kill session.${NC}"
  else
    echo -e "${RED}Failed to unlock vault.${NC}"
    return 1
  fi
}

bw_lock() {
  echo -e "${YELLOW}Locking vault...${NC}"
  bw lock
  unset BW_SESSION
  echo -e "${GREEN}Vault locked. Session cleared.${NC}"
}

bw_get_password() {
  local item_name="$1"
  if [[ -z "$item_name" ]]; then
    echo "Usage: bw_get_password <item-name>"
    return 1
  fi

  # Return password via stdout for piping - never display directly
  bw get password "$item_name"
}

bw_get_otp() {
  local item_name="$1"
  if [[ -z "$item_name" ]]; then
    echo "Usage: bw_get_otp <item-name>"
    return 1
  fi

  bw get totp "$item_name"
}

# Trap to lock on exit
trap 'bw lock 2>/dev/null; unset BW_SESSION' EXIT

echo -e "${GREEN}Bitwarden session wrapper loaded.${NC}"
echo "Commands: bw_unlock, bw_lock, bw_get_password <name>, bw_get_otp <name>"
echo "Session is isolated to this tmux window."
