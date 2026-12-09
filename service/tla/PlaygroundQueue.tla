---- MODULE PlaygroundQueue ----
\* An app's places on its own Claude (anymcp.json hosted.max; the playground's free sessions) in service/api.mjs:
\* slotQueue() (each check-in: drop stale entries, join, read used and ahead) and POST /api/enable (slotQueue, then one
\* batch: take a place and leave the queue). Every query is scoped to one tenant, so this models one app's queue.
\* The read and the batch are separate requests, and meanwhile a queue entry can time out (its page stopped
\* checking in) or a place can end. Guard = TRUE: the batch's INSERT only takes a place while fewer than Max
\* are taken (INSERT ... SELECT ... WHERE COUNT < Max); Guard = FALSE: a plain insert (TLC: Max + 1 places).
EXTENDS Naturals, FiniteSets
CONSTANTS Visitors, Max, Guard

VARIABLES queue, joined, slots, pc, ok, clock
vars == <<queue, joined, slots, pc, ok, clock>>

Init == /\ queue = {} /\ joined = [v \in Visitors |-> 0] /\ slots = {} /\ clock = 1
        /\ pc = [v \in Visitors |-> "idle"] /\ ok = [v \in Visitors |-> FALSE]

Ahead(v) == IF v \in queue THEN Cardinality({w \in queue : joined[w] < joined[v]}) ELSE Cardinality(queue)

Join(v) == /\ pc[v] = "idle" /\ v \notin queue /\ v \notin slots /\ clock < 4
           /\ queue' = queue \cup {v} /\ joined' = [joined EXCEPT ![v] = clock] /\ clock' = clock + 1
           /\ UNCHANGED <<slots, pc, ok>>
\* POST /api/enable: pgQueue's read (go = ahead < free places)
Read(v) == /\ pc[v] = "idle" /\ v \notin slots
           /\ ok' = [ok EXCEPT ![v] = Ahead(v) < Max - Cardinality(slots)] /\ pc' = [pc EXCEPT ![v] = "admit"]
           /\ UNCHANGED <<queue, joined, slots, clock>>
\* its batch, only when the read said go
Admit(v) == /\ pc[v] = "admit" /\ pc' = [pc EXCEPT ![v] = "idle"]
            /\ IF ok[v] /\ (~Guard \/ Cardinality(slots \ {v}) < Max)
               THEN slots' = slots \cup {v} /\ queue' = queue \ {v}
               ELSE UNCHANGED <<slots, queue>>
            /\ UNCHANGED <<joined, ok, clock>>
TimeOut(v) == /\ v \in queue /\ queue' = queue \ {v} /\ UNCHANGED <<joined, slots, pc, ok, clock>>
End(v) == /\ v \in slots /\ slots' = slots \ {v} /\ UNCHANGED <<queue, joined, pc, ok, clock>>

Next == \E v \in Visitors : Join(v) \/ Read(v) \/ Admit(v) \/ TimeOut(v) \/ End(v)
Spec == Init /\ [][Next]_vars

AtMostMax == Cardinality(slots) <= Max
====
