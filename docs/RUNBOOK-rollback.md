# Runbook — roll back (2026-12-22, dev-rigour P0.7)

Three separate things can be rolled back, and **none of them rolls back the others**. The DB is never rolled back by
a deploy (see INVARIANTS #7).

## 1. Web app (Worker `quiz`)
Every push builds a Worker **version**. A push to `main` also creates a **deployment** of that version at 100%.
Rolling back = a new deployment at 100% on an older version id. The dashboard does the same thing:
Workers & Pages → `quiz` → Deployments → (older one) → Rollback.

From the Opti (no jq there; by hand only: the master token must never go into a script or cron):
```bash
T=$(grep -E '^CLOUDFLARE_MASTER_TOKEN=' ~/secrets.env | cut -d= -f2- | sed -E "s/^'(.*)'$/\1/")
A=$(curl -s -H "Authorization: Bearer $T" https://api.cloudflare.com/client/v4/accounts | python3 -c 'import json,sys;print(json.load(sys.stdin)["result"][0]["id"])')
W=https://api.cloudflare.com/client/v4/accounts/$A/workers/scripts/quiz
# What is live, and the deployments before it (newest first):
curl -s -H "Authorization: Bearer $T" $W/deployments | python3 -c 'import json,sys
for d in json.load(sys.stdin)["result"]["deployments"]: print(d["created_on"], d["versions"][0]["version_id"], d["versions"][0]["percentage"])'
# Roll back (or forward) to version V:
curl -s -X POST -H "Authorization: Bearer $T" -H 'Content-Type: application/json' $W/deployments \
  -d "{\"strategy\":\"percentage\",\"versions\":[{\"version_id\":\"$V\",\"percentage\":100}],\"annotations\":{\"workers/message\":\"rollback: <why>\"}}" | python3 -c 'import json,sys;print(json.load(sys.stdin)["success"])'
```
Pick V from the **deployments** list, not the versions list: versions include every preview build.
A deployment's `created_on` lines up with the squash-merge time in `git log origin/main`.

Verify: the deployments list shows V at 100%, and `curl -sI https://quiz.evawin.uk/` returns 200. Check the behaviour
you rolled back in a browser.

**Roll forward** = merge the fix to `main`, which deploys it automatically. Or redeploy the newer version id the
same way.
**Caveat:** the next merge to `main` deploys over a rollback, so fix the problem on a branch first.

## 2. Pipeline (Opti cron)
The cron jobs run `~/deploy/pub-quiz/current` → `releases/<sha>` (5 kept):
```bash
ls -t ~/deploy/pub-quiz/releases            # newest first
cd ~/deploy/pub-quiz && ln -sfn releases/<old-sha> current.tmp && mv -T current.tmp current
touch ~/deploy/pub-quiz/pin                 # stops the hourly sync moving it back
```
Remove `pin` once the fix is merged, then run `~/scripts/pubquiz-deploy-sync.sh`. The healthcheck nags if a pin is
left for 7 days. Don't swap while a night run is live: check `~/scripts/pubquiz-night.log`, or simply rely on the
release being held and swap after 06:40.

## 3. Database
There is no automatic rollback. A migration's PR states its down path. Apply it by hand with Jamie's OK, or through
`scripts/pubquiz-migrate.sh` once P3b lands. Nightly dumps are in `/mnt/backup/pubquiz-db/` on the Opti (and R2) for
disaster recovery only.

## Rehearsal log
- 2026-12-22: see the PR that added this file (version ids before/after + curl at each step).
