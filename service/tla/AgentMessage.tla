---- MODULE AgentMessage ----
\* sendMessage() in service/api.mjs, several senders to one recipient. Under the recipient's lock it reads the
\* recipient's row and puts it back with its own recv entry (what the limits count). After deliver() it reads and
\* puts the row again (unread + 1, or its entry removed if not delivered). A put rewrites the whole row from the
\* copy it read. TailLocked = FALSE (the shipped bug): that second put ran unlocked, and TLC finds it erasing an
\* entry another sender added during deliver(). TailLocked = TRUE: it takes the lock again, waiting for it.
EXTENDS Naturals
CONSTANTS Senders, TailLocked

VARIABLES pc, lock, recv, copy, counted
vars == <<pc, lock, recv, copy, counted>>

Init == /\ pc = [s \in Senders |-> "lock"]
        /\ lock = "none"
        /\ recv = {}                     \* the recipient row's recv entries
        /\ copy = [s \in Senders |-> {}] \* what s read
        /\ counted = {}                  \* senders whose put added their entry

Go(s, l) == pc' = [pc EXCEPT ![s] = l]

\* lock() fails at once: "not delivered"
Lock(s) == /\ pc[s] = "lock"
           /\ IF lock = "none" THEN lock' = s /\ Go(s, "read") ELSE Go(s, "end") /\ UNCHANGED lock
           /\ UNCHANGED <<recv, copy, counted>>
Read(s) == /\ pc[s] = "read" /\ copy' = [copy EXCEPT ![s] = recv] /\ Go(s, "put")
           /\ UNCHANGED <<lock, recv, counted>>
Put(s) == /\ pc[s] = "put" /\ recv' = copy[s] \cup {s} /\ counted' = counted \cup {s}
          /\ lock' = "none" /\ Go(s, IF TailLocked THEN "relock" ELSE "reread")   \* unlock, then deliver()
          /\ UNCHANGED copy
\* the retry loop after deliver(): waits for the lock
Relock(s) == /\ pc[s] = "relock" /\ lock = "none" /\ lock' = s /\ Go(s, "reread")
             /\ UNCHANGED <<recv, copy, counted>>
Reread(s) == /\ pc[s] = "reread" /\ copy' = [copy EXCEPT ![s] = recv] /\ Go(s, "reput")
             /\ UNCHANGED <<lock, recv, counted>>
Reput(s) == /\ pc[s] = "reput" /\ recv' = copy[s]    \* + unread, same entries
            /\ lock' = (IF TailLocked THEN "none" ELSE lock) /\ Go(s, "end")
            /\ UNCHANGED <<copy, counted>>

Next == \E s \in Senders : Lock(s) \/ Read(s) \/ Put(s) \/ Relock(s) \/ Reread(s) \/ Reput(s)
Spec == Init /\ [][Next]_vars

\* a message counted against the limits stays counted
NoLostRecv == counted \subseteq recv
====
