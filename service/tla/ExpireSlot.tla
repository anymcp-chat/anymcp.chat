---- MODULE ExpireSlot ----
\* expireDrafts() in service/api.mjs, run after any request. Claiming the hour is one statement
\* (INSERT ... 'expire' ... DO UPDATE SET lock = t + 1 h WHERE lock < t); each draft is sent only by the run whose
\* DELETE ... RETURNING got the row. Atomic = FALSE splits the claim into a read and a write (TLC: two runs in
\* one hour; OnceEach still holds, thanks to the DELETE).
EXTENDS Naturals
CONSTANTS Runs, Drafts, Atomic

VARIABLES pc, claimed, rows, sent, seen
vars == <<pc, claimed, rows, sent, seen>>

Init == /\ pc = [r \in Runs |-> "claim"]
        /\ claimed = 0                        \* runs that won this hour
        /\ rows = Drafts                      \* draft rows still in flows
        /\ sent = [d \in Drafts |-> 0]        \* "didn't answer" notices per draft
        /\ seen = [r \in Runs |-> FALSE]      \* non-atomic: the read saw the slot free

Claim(r) == /\ pc[r] = "claim"
            /\ IF Atomic
               THEN /\ pc' = [pc EXCEPT ![r] = IF claimed = 0 THEN "drafts" ELSE "end"]
                    /\ claimed' = (IF claimed = 0 THEN 1 ELSE claimed) /\ UNCHANGED seen
               ELSE /\ seen' = [seen EXCEPT ![r] = claimed = 0] /\ pc' = [pc EXCEPT ![r] = "stamp"]
                    /\ UNCHANGED claimed
            /\ UNCHANGED <<rows, sent>>
Stamp(r) == /\ pc[r] = "stamp"
            /\ claimed' = IF seen[r] THEN claimed + 1 ELSE claimed
            /\ pc' = [pc EXCEPT ![r] = IF seen[r] THEN "drafts" ELSE "end"]
            /\ UNCHANGED <<rows, sent, seen>>
\* one draft from the SELECT (taken before or not); only a row the DELETE returned is sent
Take(r, d) == /\ pc[r] = "drafts"
              /\ sent' = IF d \in rows THEN [sent EXCEPT ![d] = sent[d] + 1] ELSE sent
              /\ rows' = rows \ {d}
              /\ UNCHANGED <<pc, claimed, seen>>
Done(r) == /\ pc[r] = "drafts" /\ pc' = [pc EXCEPT ![r] = "end"] /\ UNCHANGED <<claimed, rows, sent, seen>>

Next == \E r \in Runs : Claim(r) \/ Stamp(r) \/ Done(r) \/ \E d \in Drafts : Take(r, d)
Spec == Init /\ [][Next]_vars

OncePerHour == claimed <= 1
OnceEach == \A d \in Drafts : sent[d] <= 1
====
