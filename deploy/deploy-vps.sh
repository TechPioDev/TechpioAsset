#!/usr/bin/env bash
#
# Deploy the API and the website to the VPS.
#
# One command, so the permission to run it can be narrow: allowing this script
# is not the same as allowing any command on the production server.
#
#   ./deploy/deploy-vps.sh              # api and web
#   ./deploy/deploy-vps.sh web          # website only - no API restart
#   ./deploy/deploy-vps.sh api          # API only
#
# What it does, in the order that matters:
#
#   1. Refuses to run on a dirty tree. Hand edits on the server are how a
#      deploy silently ships something nobody reviewed, and `git pull` would
#      either clobber them or fail halfway.
#   2. Prints the commit it is leaving, so a rollback is one command away.
#   3. BUILDS before it swaps. A build that fails then costs nothing: the
#      running containers are untouched and the site stays up.
#   4. Swaps with --no-deps, so Postgres and Redis are never restarted - and,
#      once the one-time nginx setup below is in place, WITHOUT a gap (v3.29).
#   5. Waits for the site to answer correctly and fails loudly if it does not.
#
# Database migrations run from the API container's own start command, so they
# happen as part of step 4 and are covered by the health check in step 5.
#
# ── Seamless swap (v3.29) ────────────────────────────────────────────────────
#
# A plain `docker compose up -d` stops the old container before the new one
# answers: on 18 Dec 2026 that was 6 seconds of 502s (3 requests). The same
# server's PioManage deploy solved this and has run it since September with no
# failed requests (0 of 494 measured), so this is that method:
#
#   nginx knows two ports per service: the main one and a standby marked
#   `backup`, which it uses only when the main one REFUSES a connection. A
#   refused connection means the request was never sent, so passing it on is
#   safe even for a form submission. nginx is never reloaded during a deploy.
#
#   For each service: start a standby container from the NEW image on the
#   standby port and wait until it answers; close the main port to new
#   connections (a firewall rule on loopback only - requests already running
#   finish); recreate the main container; open the main port; retire the
#   standby the same way.
#
#   The standby API runs with ENABLE_SCHEDULED_JOBS=false: the nightly sweeps
#   run 5 seconds after an API starts, and two of them would send people every
#   reminder twice.
#
#   Migrations run when the standby API starts, while the old API is still
#   serving: keep them additive (new tables/columns), as they have been. A
#   destructive one needs SEAMLESS=off for that deploy.
#
# One-time nginx setup, per stack. The files are in deploy/nginx/ (production:
# techpioasset-*, staging: techpioasset-staging-*). Until the .inc files exist,
# this script swaps in place exactly as before and says so.
#   cp deploy/nginx/techpioasset-upstream.conf /etc/nginx/conf.d/
#   cp deploy/nginx/techpioasset-api-upstream.inc deploy/nginx/techpioasset-web-upstream.inc /etc/nginx/
#   cp deploy/nginx/pioassets.com.conf /etc/nginx/sites-enabled/pioassets.com   (and piotask.com)
#   nginx -t && systemctl reload nginx
set -euo pipefail

# Was APP_DIR chosen, or defaulted? Captured BEFORE the default is applied.
APP_DIR_WAS_EXPLICIT="${APP_DIR+yes}"

APP_DIR="${APP_DIR:-/opt/techpioasset}"
COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.vps.yml}"
ENV_FILE="${ENV_FILE:-.env.prod}"
SITE="${SITE:-https://pioassets.com}"

# Standing in one checkout does NOT mean you are deploying it.
#
# The script cds to APP_DIR, and APP_DIR defaults to production. So
# `cd /opt/techpioasset-staging && ./deploy/deploy-vps.sh` reads like a staging
# deploy, says nothing, and rebuilds PRODUCTION. That happened on 6 Oct: the
# command looked right, the output said "now at e634ca1", and the containers it
# restarted were the ones 52 people use. Nothing unreviewed shipped - the prod
# checkout was on its own branch and had nothing to pull - but it was luck, not
# design, and the next time the two branches differ it would not be.
#
# So: if you are standing in a DIFFERENT checkout of this repo and have not
# said which one to deploy, stop and say so. Running it by absolute path from
# elsewhere (the documented production route, from root's home) is untouched,
# because that directory is not a checkout.
if [[ -z "$APP_DIR_WAS_EXPLICIT" && -f "$PWD/deploy/deploy-vps.sh" && "$PWD" != "$APP_DIR" ]]; then
  echo "deploy: you are in $PWD but APP_DIR defaults to $APP_DIR - that would deploy the wrong one." >&2
  echo "deploy: pass APP_DIR=$PWD (with its COMPOSE_FILE/ENV_FILE/SITE/HEALTH_* - see docs/STAGING.md)," >&2
  echo "deploy: or run $APP_DIR/deploy/deploy-vps.sh by path if production is what you meant." >&2
  exit 2
fi
# Which line this checkout follows. Defaults to the branch it is ON - the
# production checkout sits on `prod`, staging sits on `main` - so neither needs
# a flag. Defaulting to a literal instead would mean one forgotten variable
# deploys staging's code to production, which is the single mistake the branch
# split exists to prevent.
BRANCH="${BRANCH:-$(git -C "${APP_DIR}" rev-parse --abbrev-ref HEAD 2>/dev/null || echo HEAD)}"
if [ "$BRANCH" = "HEAD" ]; then
  echo "deploy: ${APP_DIR} is on a detached HEAD, so there is no branch to follow." >&2
  echo "        Check out prod (production) or main (staging), or pass BRANCH=." >&2
  exit 1
fi
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-180}"

# The two health-check URLs, overridable because staging sits behind basic auth.
# Pointing them at the public URL there would make nginx answer 401 for BOTH -
# and a 401 is exactly what the API check expects, so a dead API would PASS.
# Staging aims them at the container ports instead, where a 401 can only have
# come from the application.
HEALTH_WEB_URL="${HEALTH_WEB_URL:-$SITE/login}"
HEALTH_API_URL="${HEALTH_API_URL:-$SITE/api/v1/auth/me}"

compose() { docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "$@"; }

# ── Seamless swap helpers (see the header) ───────────────────────────────────
SEAMLESS="${SEAMLESS:-on}"
DRAIN_SECONDS="${DRAIN_SECONDS:-10}"
# Compose names the project after the checkout's folder: techpioasset for
# production, techpioasset-staging for staging. The nginx files follow suit.
PROJECT="$(basename "$APP_DIR")"
upstream_inc() { echo "${UPSTREAM_DIR:-/etc/nginx}/${PROJECT}-$1-upstream.inc"; }
# The port numbers live in the .inc file nginx reads, so the two cannot disagree.
inc_port() { # <inc> main|backup
  if [ "$2" = "backup" ]; then grep -E '^\s*server .*backup' "$1"; else grep -E '^\s*server ' "$1" | grep -v backup; fi |
    head -1 | sed -E 's/.*127\.0\.0\.1:([0-9]+).*/\1/'
}
inner_port() { [ "$1" = "api" ] && echo 3001 || echo 3000; }

# Status code from a URL, 000 when nothing answered.
http_code() { curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$1" || echo 000; }
# Waits for a container to answer like a working one: the API refusing a
# stranger on /auth/me with 401 (routes, guards and database all up), the
# website serving its sign-in page.
wait_answering() { # <svc> <base-url> <timeout>
  local url want start=$SECONDS
  if [ "$1" = "api" ]; then url="$2/api/v1/auth/me"; want=401; else url="$2/login"; want=200; fi
  until [ "$(http_code "$url")" = "$want" ]; do
    (( SECONDS - start >= $3 )) && return 1
    sleep 2
  done
}

CLOSED_PORTS=()
# Refuses NEW connections from this host to 127.0.0.1:<port>; open ones carry
# on. Matched on the ORIGINAL destination, so it holds whether Docker forwards
# through its proxy or NAT. Loopback and one port only: the other stacks on
# this server are untouched.
drain_rule() {
  echo "-o lo -p tcp --syn -m conntrack --ctstate NEW --ctorigdst 127.0.0.1 --ctorigdstport $1 -m comment --comment techpioasset-drain -j REJECT --reject-with tcp-reset"
}
close_port() {
  # shellcheck disable=SC2046
  iptables -C OUTPUT $(drain_rule "$1") 2>/dev/null || iptables -I OUTPUT $(drain_rule "$1")
  CLOSED_PORTS+=("$1")
  echo "deploy: 127.0.0.1:$1 closed to new connections"
}
open_port() {
  # shellcheck disable=SC2046
  while iptables -C OUTPUT $(drain_rule "$1") 2>/dev/null; do iptables -D OUTPUT $(drain_rule "$1"); done
  local keep=() p
  for p in "${CLOSED_PORTS[@]}"; do [ "$p" = "$1" ] || keep+=("$p"); done
  CLOSED_PORTS=("${keep[@]}")
  echo "deploy: 127.0.0.1:$1 open"
}
# No drain rule outlives the script, unless a failure below chose to keep one
# on purpose - it says so and takes it off this list.
cleanup_ports() { local p; for p in "${CLOSED_PORTS[@]}"; do open_port "$p"; done; }
trap cleanup_ports EXIT

swap_seamless() { # <svc> <inc>
  local svc="$1" main standby inner name ip extra=()
  main="$(inc_port "$2" main)"
  standby="$(inc_port "$2" backup)"
  inner="$(inner_port "$svc")"
  name="${PROJECT}-${svc}-standby"
  if [ -z "$main" ] || [ -z "$standby" ]; then
    echo "deploy: $svc - could not read both ports from $2; nothing was changed" >&2
    exit 1
  fi
  [ "$svc" = "api" ] && extra=(-e ENABLE_SCHEDULED_JOBS=false)

  docker rm -f "$name" >/dev/null 2>&1 || true
  echo "deploy: $svc - starting a standby from the new image on 127.0.0.1:$standby"
  compose run -d --no-deps --name "$name" -p "127.0.0.1:${standby}:${inner}" "${extra[@]}" "$svc" >/dev/null
  if ! wait_answering "$svc" "http://127.0.0.1:${standby}" 240; then
    echo "deploy: $svc - the standby never answered; nothing was switched, the old one is still serving" >&2
    docker logs --tail 40 "$name" >&2 || true
    docker rm -f "$name" >/dev/null
    exit 1
  fi

  # From here nginx sends every new request to the standby; requests already
  # on the main container get a moment to finish before it goes.
  close_port "$main"
  sleep "$DRAIN_SECONDS"
  echo "deploy: $svc - recreating the main container on 127.0.0.1:$main"
  compose up -d --no-deps "$svc"
  # Checked on the container's own address: its published port is closed.
  ip="$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' "$(compose ps -q "$svc")" | awk '{print $1}')"
  if ! wait_answering "$svc" "http://${ip}:${inner}" 240; then
    # Left closed on purpose: opening it would send people to a container that
    # does not answer. The standby keeps serving everyone meanwhile.
    CLOSED_PORTS=()
    echo "deploy: $svc - the new main container did not answer. Port $main is LEFT CLOSED and" >&2
    echo "        everyone is on the standby ($name), which is the new version and works." >&2
    echo "        Once the main one is fixed:  iptables -D OUTPUT $(drain_rule "$main")" >&2
    compose logs --tail=40 "$svc" >&2 || true
    exit 1
  fi
  open_port "$main"

  # The standby goes the same way: no new work, a moment to finish, then gone.
  close_port "$standby"
  sleep "$DRAIN_SECONDS"
  docker stop -t 10 "$name" >/dev/null && docker rm "$name" >/dev/null
  open_port "$standby"
  echo "deploy: $svc - switched with no gap"
}

# ── Which services ───────────────────────────────────────────────────────────
#
# Only api and web. Anything else is a typo or an attempt to use this script
# as a general remote shell, and neither should reach docker.
SERVICES=("$@")
if [ "${#SERVICES[@]}" -eq 0 ]; then
  SERVICES=(api web)
fi
for svc in "${SERVICES[@]}"; do
  case "$svc" in
    api | web) ;;
    *)
      echo "deploy: '$svc' is not a deployable service. Use: api, web, or neither for both." >&2
      exit 2
      ;;
  esac
done

cd "$APP_DIR"

# ── 1. A clean tree, or nothing ──────────────────────────────────────────────
# Tracked files only. A MODIFIED tracked file is a hand edit that the merge
# would clobber or trip over, and that must stop the deploy. An UNTRACKED file
# is a different thing: git itself refuses to overwrite one, so the merge below
# fails safely on its own if a new commit ever claims that path. Blocking on
# untracked files instead meant the server's own .env.prod backups - which hold
# live secrets and must never be deleted - made every deploy impossible.
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "deploy: a tracked file on this server has been edited by hand." >&2
  echo "        Deploying would discard or trip over it. Showing it and stopping:" >&2
  git status --short --untracked-files=no >&2
  exit 1
fi

UNTRACKED="$(git status --porcelain | grep '^??' || true)"
if [ -n "$UNTRACKED" ]; then
  echo "deploy: note - untracked files present (not deleted, not committed, not in the way):"
  echo "$UNTRACKED" | sed 's/^?? /          /'
fi

# ── 2. Where we are now, for the rollback ────────────────────────────────────
FROM="$(git rev-parse --short HEAD)"
echo "deploy: at $FROM ($(git log -1 --format=%s))"

git fetch --quiet origin "$BRANCH"
git merge --ff-only "origin/$BRANCH"

TO="$(git rev-parse --short HEAD)"
if [ "$FROM" = "$TO" ]; then
  echo "deploy: already at origin/$BRANCH; rebuilding anyway."
else
  echo "deploy: $FROM -> $TO"
  git log --oneline "$FROM..$TO" | sed 's/^/          /'
fi

# ── 3. Build first; a failure here changes nothing that is running ───────────
echo "deploy: building ${SERVICES[*]}"
compose build "${SERVICES[@]}"

# ── 4. Swap. --no-deps keeps Postgres and Redis running ──────────────────────
for svc in "${SERVICES[@]}"; do
  inc="$(upstream_inc "$svc")"
  if [ "$SEAMLESS" != "off" ] && grep -q "backup" "$inc" 2>/dev/null; then
    swap_seamless "$svc" "$inc"
  else
    if [ "$SEAMLESS" = "off" ]; then
      echo "deploy: $svc - SEAMLESS=off, restarting in place (a few seconds of errors)"
    else
      echo "deploy: $svc - $inc not set up, restarting in place (a few seconds of errors; see the header)"
    fi
    compose up -d --no-deps "$svc"
  fi
done

# ── 5. Prove it came back ────────────────────────────────────────────────────
#
# Two checks, because one is not enough: the sign-in page proves the website is
# serving, and an unauthenticated /auth/me answering 401 proves the API is up
# AND still refusing strangers. A 200 there would be worse news than a 502.
echo "deploy: waiting for the site (up to ${HEALTH_TIMEOUT}s)"
deadline=$(( $(date +%s) + HEALTH_TIMEOUT ))
login=""
me=""
while [ "$(date +%s)" -lt "$deadline" ]; do
  login="$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$HEALTH_WEB_URL" || echo 000)"
  me="$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$HEALTH_API_URL" || echo 000)"
  if [ "$login" = "200" ] && [ "$me" = "401" ]; then
    echo "deploy: ok - login=200 auth/me=401, now at $TO"
    compose ps "${SERVICES[@]}"
    exit 0
  fi
  sleep 5
done

echo "deploy: FAILED health check - login=$login auth/me=$me" >&2
echo "        Last 40 lines from each service:" >&2
compose logs --tail=40 "${SERVICES[@]}" >&2 || true
echo "        To go back:  git reset --hard $FROM && ./deploy/deploy-vps.sh ${SERVICES[*]}" >&2
exit 1
