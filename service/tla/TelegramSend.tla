---- MODULE TelegramSend ----
\* The user's own Telegram bot as a second sender beside the bar (public/runtime/server.mjs: POST /telegram ->
\* telegramUpdate; the bar's POST /messages). Telegram resends an update until it gets a 200, over up to 40 parallel
\* connections, so updates can arrive twice and out of order. The runtime (in one tick) drops an update id it has seen,
\* then, after asking the service to keep it awake, (in one tick) starts a turn when idle or adds it to state.pending, then answers 200; next() runs pending one
\* at a time after each turn. The bar starts a turn only when idle (409 busy) or queues into the same pending.
\* Fixed = FALSE: dedupe on the highest update id seen (update 2 first, then 1: 1 is dropped as a resend, lost).
\* Fixed = TRUE (shipped): dedupe on the set of recent ids (state.telegram.seen).
EXTENDS Naturals, FiniteSets
CONSTANTS Fixed
Tg == {1, 2}      \* two Telegram messages
Bar0 == 3          \* the bar's message (0: no turn running)
Msgs == Tg \cup {Bar0}

VARIABLES acked, seen, running, pending, runs, barSent
vars == <<acked, seen, running, pending, runs, barSent>>

Init == acked = {} /\ seen = {} /\ running = 0 /\ pending = {} /\ runs = [m \in Msgs |-> 0] /\ barSent = FALSE

Max(S) == CHOOSE x \in S : \A y \in S : y <= x
Dup(u) == IF Fixed THEN u \in seen ELSE seen # {} /\ u <= Max(seen)
Take(m) == IF running = 0
           THEN running' = m /\ runs' = [runs EXCEPT ![m] = @ + 1] /\ UNCHANGED pending
           ELSE pending' = pending \cup {m} /\ UNCHANGED <<running, runs>>

\* Telegram (re)sends an update it has no 200 for; the 200 may be lost, so it may send it again later.
Deliver(u) == /\ u \notin acked
              /\ seen' = seen \cup {u}
              /\ IF Dup(u) THEN UNCHANGED <<running, pending, runs>> ELSE Take(u)
              /\ \/ acked' = acked \cup {u}
                 \/ UNCHANGED acked                      \* the 200 was lost
              /\ UNCHANGED barSent
Bar == /\ ~barSent /\ barSent' = TRUE /\ Take(Bar0) /\ UNCHANGED <<acked, seen>>
\* the turn ends: next() runs one queued message
Finish == /\ running # 0
          /\ IF pending = {} THEN running' = 0 /\ UNCHANGED <<pending, runs>>
             ELSE \E m \in pending : running' = m /\ pending' = pending \ {m} /\ runs' = [runs EXCEPT ![m] = @ + 1]
          /\ UNCHANGED <<acked, seen, barSent>>

Next == (\E u \in Tg : Deliver(u)) \/ Bar \/ Finish
Spec == Init /\ [][Next]_vars /\ WF_vars(Finish) /\ \A u \in Tg : WF_vars(Deliver(u))

AtMostOnce == \A m \in Msgs : runs[m] <= 1                \* each message runs once at most
NoIdleQueue == pending # {} => running # 0          \* nothing waits while no turn runs
NeverLost == \A u \in Tg : <>(runs[u] = 1)              \* every Telegram message runs
====
