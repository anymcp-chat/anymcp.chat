---- MODULE LeaseLock ----
\* lock()/unlock() in service/api.mjs: one atomic INSERT ... ON CONFLICT DO UPDATE SET lock = now + 120 s
\* WHERE lock < now, and unlock() = UPDATE flows SET lock = 0 WHERE key = ? (whoever holds it).
\* Expiry: a holder may still be working when its 120 s run out. With Expiry = TRUE and OwnUnlock = FALSE,
\* TLC finds: a's lease runs out, b takes the lock, a's unlock clears b's lease, c gets in beside b.
\* OwnUnlock (unlock only WHERE lock = the value our lock() wrote) makes it hold again.
EXTENDS Naturals, FiniteSets
CONSTANTS Callers, Expiry, OwnUnlock

VARIABLES pc, holder, expired
vars == <<pc, holder, expired>>

Init == /\ pc = [c \in Callers |-> "lock"]
        /\ holder = "none"                        \* whose lease the row holds
        /\ expired = [c \in Callers |-> FALSE]    \* c's lease ran out while it worked

\* the one statement: free or ran out -> ours; else busy (callers give up or retry)
Lock(c) == /\ pc[c] = "lock"
           /\ pc' = [pc EXCEPT ![c] = IF holder = "none" THEN "work" ELSE "end"]
           /\ holder' = IF holder = "none" THEN c ELSE holder
           /\ UNCHANGED expired

Unlock(c) == /\ pc[c] = "work"
             /\ holder' = IF OwnUnlock /\ holder # c THEN holder ELSE "none"
             /\ pc' = [pc EXCEPT ![c] = "end"]
             /\ UNCHANGED expired

Expire(c) == /\ Expiry /\ holder = c /\ ~expired[c]
             /\ holder' = "none" /\ expired' = [expired EXCEPT ![c] = TRUE]
             /\ UNCHANGED pc

Next == \E c \in Callers : Lock(c) \/ Unlock(c) \/ Expire(c)
Spec == Init /\ [][Next]_vars

\* at most one caller with a live lease works on the row
Mutex == Cardinality({c \in Callers : pc[c] = "work" /\ ~expired[c]}) <= 1
====
