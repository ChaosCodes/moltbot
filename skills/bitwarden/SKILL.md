---
name: bitwarden
description: Secure secrets management via Bitwarden CLI with session isolation and auto-lock.
metadata: {"moltbot":{"emoji":"🔐","requires":{"anyBins":["bw"]}}}
---

# Bitwarden CLI Skill

Secure wrapper for Bitwarden CLI operations with proper session isolation.

## Prerequisites

```bash
# Install Bitwarden CLI
brew install bitwarden-cli

# Verify installation
bw --version
```

## Security Principles

1. **Never display secrets in plain text** - always use `bw get` directly into env vars or pipes
2. **Session isolation** - sessions are scoped to tmux windows, never leaked to main shell
3. **Auto-lock** - sessions expire; re-auth required after timeout
4. **No history** - commands run with leading space or in subshells to avoid shell history

## Session Management

All Bitwarden operations MUST run inside a dedicated tmux session:

```bash
# Start a secure Bitwarden session
tmux new-session -d -s bw-secure
tmux send-keys -t bw-secure 'source ~/.moltbot/scripts/bw-session.sh && bw_unlock' Enter

# Run operations in that session
tmux send-keys -t bw-secure 'bw get password "Netflix"' Enter

# Lock and kill when done
tmux send-keys -t bw-secure 'bw lock && exit' Enter
```

## Usage Patterns

### Get a password (into variable, never displayed)

```bash
# CORRECT - password never shown
 BW_SESSION=$(bw unlock --raw)
 export BW_SESSION
 PASSWORD=$(bw get password "item-name")
 # Use $PASSWORD in command, then unset
 unset PASSWORD BW_SESSION

# WRONG - never do this!
bw get password "item-name"  # displays to terminal!
echo $PASSWORD               # exposes in output!
```

### Get OTP for 2FA

```bash
 OTP=$(bw get totp "npm")
npm publish --otp="$OTP"
unset OTP
```

### Search for items

```bash
bw list items --search "github" | jq '.[].name'  # names only, not secrets
```

## Wrapper Script

Install the wrapper to `~/.moltbot/scripts/bw-session.sh`:

```bash
mkdir -p ~/.moltbot/scripts
cp skills/bitwarden/scripts/bw-session.sh ~/.moltbot/scripts/
chmod 700 ~/.moltbot/scripts/bw-session.sh
```

## Rules for AI Agents

1. **NEVER** run `bw get password` in a way that displays output to user
2. **NEVER** store passwords in variables that get logged
3. **ALWAYS** use tmux session isolation for Bitwarden operations
4. **ALWAYS** lock vault and kill session when done
5. **ALWAYS** use `unset` to clear sensitive variables immediately after use
6. **NEVER** include secrets in commit messages, logs, or error reports

## Emergency: If Secrets Were Exposed

1. Lock Bitwarden immediately: `bw lock`
2. Rotate the exposed credential in Bitwarden
3. Log the incident to `~/.moltbot/memory/security-incidents.md`
4. Clear shell history: `history -c && history -w`
5. Check for any logs that might contain the secret

## Reference Commands

| Command | Purpose |
|---------|---------|
| `bw login` | Initial login (interactive) |
| `bw unlock --raw` | Get session key (pipe to BW_SESSION) |
| `bw lock` | Lock vault (clears session) |
| `bw get password <name>` | Get password (use in subshell!) |
| `bw get totp <name>` | Get TOTP code |
| `bw list items --search <q>` | Search items |
| `bw sync` | Sync with server |
