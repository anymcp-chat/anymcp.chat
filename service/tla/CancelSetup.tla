---- MODULE CancelSetup ----
\* GET /api/agent reads the flow without the lock, then lock()s and advance()s it and put()s it back. Cancel
\* (POST /api/confirm ok: false) lock()s, deletes the flow row (and with it the lock) and its Sprite. With ReRead = FALSE
\* TLC finds: a poll reads the flow, Cancel deletes it, the poll takes the now-free lock and writes the old flow back:
\* Cancel "does nothing". ReRead (the poll reads the flow again once it holds the lock) makes it hold.
EXTENDS Naturals
CONSTANTS Polls, ReRead

VARIABLES flow, holder, seen, pc, cancelled
vars == <<flow, holder, seen, pc, cancelled>>

Init == /\ flow = "setup" /\ holder = "none" /\ cancelled = FALSE
        /\ seen = [p \in Polls |-> "none"] /\ pc = [p \in Polls |-> "read"]

Read(p) == /\ pc[p] = "read" /\ seen' = [seen EXCEPT ![p] = flow]
           /\ pc' = [pc EXCEPT ![p] = IF flow = "setup" THEN "lock" ELSE "end"]
           /\ UNCHANGED <<flow, holder, cancelled>>

Lock(p) == /\ pc[p] = "lock"
           /\ IF holder = "none"
              THEN /\ holder' = p
                   /\ seen' = IF ReRead THEN [seen EXCEPT ![p] = flow] ELSE seen
                   /\ pc' = [pc EXCEPT ![p] = "write"]
              ELSE /\ pc' = [pc EXCEPT ![p] = "end"] /\ UNCHANGED <<holder, seen>>
           /\ UNCHANGED <<flow, cancelled>>

\* advance + put(flow) + unlock; nothing to write when the flow is gone
Write(p) == /\ pc[p] = "write"
            /\ flow' = IF seen[p] = "setup" THEN "setup" ELSE flow
            /\ holder' = "none" /\ pc' = [pc EXCEPT ![p] = "end"]
            /\ UNCHANGED <<seen, cancelled>>

\* the one Cancel: waits for the lock, then the row goes (lock included)
Cancel == /\ ~cancelled /\ holder = "none"
          /\ flow' = "none" /\ cancelled' = TRUE
          /\ UNCHANGED <<holder, seen, pc>>

Next == Cancel \/ \E p \in Polls : Read(p) \/ Lock(p) \/ Write(p)
Spec == Init /\ [][Next]_vars

Gone == cancelled => flow = "none"
====
