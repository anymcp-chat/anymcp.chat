---- MODULE QueuedSend ----
\* A message sent from the bar while a turn runs (public/bar.js enqueue; public/runtime/server.mjs POST /messages with
\* queue: true -> state.pending, 202; next() runs pending one at a time after the turn; GET /conversation lists
\* `queued`). The request or its 202 can be lost (network, a runtime restart: pending itself is in state.json).
\* Fixed = FALSE (shipped): on an error the bar drops the message ("Couldn't queue that message") and the user
\* types it again, a new request; TLC: the first one was in pending after all, and both run.
\* Fixed = TRUE: the bar keeps the message and re-posts it with the same id until it gets an answer; the runtime
\* answers an id it has in pending or history without adding it again.
EXTENDS Naturals
CONSTANTS Fixed
Ids == {1, 2}   \* 2 = the user typing it again

VARIABLES bar, id, net, pending, ran, runs, accepted
vars == <<bar, id, net, pending, ran, runs, accepted>>

Init == /\ bar = "posting" /\ id = 1      \* typed once, while a turn runs
        /\ net = "none"                   \* none | req | reply | lost
        /\ pending = {} /\ ran = {}       \* ids in state.pending / in history
        /\ runs = 0 /\ accepted = {}

Post == bar = "posting" /\ net = "none" /\ net' = "req" /\ bar' = "waiting"
        /\ UNCHANGED <<id, pending, ran, runs, accepted>>
Arrive == /\ net = "req" /\ net' = "reply"
          /\ pending' = IF Fixed /\ id \in pending \cup ran THEN pending ELSE pending \cup {id}
          /\ accepted' = accepted \cup {id} /\ UNCHANGED <<bar, id, ran, runs>>
Lose == net \in {"req", "reply"} /\ net' = "lost" /\ UNCHANGED <<bar, id, pending, ran, runs, accepted>>
Reply == net = "reply" /\ bar = "waiting" /\ net' = "none" /\ bar' = "sent"
         /\ UNCHANGED <<id, pending, ran, runs, accepted>>
Fail == /\ net = "lost" /\ bar = "waiting" /\ net' = "none"
        /\ bar' = IF Fixed THEN "posting" ELSE "dropped"
        /\ UNCHANGED <<id, pending, ran, runs, accepted>>
\* it isn't in the chat, so the user types it again
Resend == bar = "dropped" /\ id = 1 /\ id' = 2 /\ bar' = "posting"
          /\ UNCHANGED <<net, pending, ran, runs, accepted>>
\* a reload reads /conversation: queued or in history -> shown, else gone (a request already sent has landed)
Reload == /\ bar \in {"posting", "waiting"} /\ net \in {"none", "lost"} /\ net' = "none"
          /\ bar' = IF id \in pending \cup ran THEN "sent" ELSE "dropped"
          /\ UNCHANGED <<id, pending, ran, runs, accepted>>
\* a turn ends: next() runs one
Run == \E i \in pending : pending' = pending \ {i} /\ ran' = ran \cup {i} /\ runs' = runs + 1
                          /\ UNCHANGED <<bar, id, net, accepted>>

Next == Post \/ Arrive \/ Lose \/ Reply \/ Fail \/ Resend \/ Reload \/ Run
Spec == Init /\ [][Next]_vars /\ WF_vars(Run)

AtMostOnce == runs <= 1                                  \* the user meant it once
NeverLost == \A i \in Ids : i \in accepted ~> i \in ran   \* an accepted message runs
====
