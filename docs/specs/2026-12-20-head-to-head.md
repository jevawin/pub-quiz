# Head-to-head (pass and play) — spec, 2026-12-20

Decided with Jamie in chat 2026-12-20. Phase 3D of `docs/plan.md`, first cut.

## Game
- Two teams (a team can be one person or a group — managed in real life), one phone.
- Each team gets its OWN questions. Team A reads Team B's question aloud (question + 4 options), Team B
  calls an answer, the reader taps it and locks it in. Then the phone passes and roles swap.
- Order per round: Team A's question, then Team B's. Running score always on screen.
- 1 point per correct answer. **No speed bonus** (parked; would need the answering team to control the clock,
  since the reader is the opponent).
- Tie after the last round → **sudden death**: one more pair; repeat while tied and reserve pairs remain
  (3 reserves fetched); still tied after that = draw.
- No fun facts in head-to-head. Answers still feed telemetry (`question_plays`) and are marked seen on
  this device, exactly like solo.

## Fairness
- Same category AND difficulty mix for both teams: questions are fetched per (picked category × difficulty band)
  and handed out in PAIRS from the same (category, band) bucket — one to each team, side chosen at random.
  E.g. 2 History + 3 Science + 5 General each.
- "Mixed" difficulty fetches each band (Easy/Medium/Hard) separately so the pair shares a band.
- Category for pairing = the picked category, or for "All" the question's root category (from the
  breadcrumb RPC).
- Each category therefore needs double the questions; the Setup pool warning compares against 2 × count.

## UI
- Setup: a Mode card (Solo / Head-to-head). Head-to-head shows two team-name inputs (remembered in
  localStorage, default "Team A"/"Team B") and one line of rules. The count card reads "Questions per team".
- `/h2h` screen: scoreboard, "Round n of N" (or "Sudden death"), "<reader>, read this to <team>", the
  question + options, Lock In, result (right/wrong + correct answer), "Pass the phone to <next reader>".
- End (same screen): winner (or draw), final score, Play again → Setup.
- Refresh-safe (sessionStorage), like solo.

## Not in this cut
Speed bonus, more than 2 teams, rematch-with-same-settings, separate stats for h2h plays.
