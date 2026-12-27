---- MODULE FoldedTurn ----
\* When a turn ends once the user sends follow-ups into it (public/runtime/server.mjs runTurn, l.inject). The CLI takes
\* a message sent mid-answer into that answer (one result for both) or starts it after the result (its own result).
\* Fixed = FALSE (shipped): the runtime waits for one result per message; TLC: a folded message has none of its own,
\* so the turn never ends ("Working..." for good, and every later message joins it).
\* Fixed = TRUE: the CLI reports each message it starts, before that answer's result (command_lifecycle); the turn
\* ends at the first result with every message sent so far started.
EXTENDS Naturals, Sequences
CONSTANTS Fixed, Max

VARIABLES sent, stdin, busy, answered, out, results, seen, done
vars == <<sent, stdin, busy, answered, out, results, seen, done>>
\* sent: written by the runtime; stdin: not yet started by the CLI; busy: messages in the running answer; answered: in an
\* answer that ended; out: the CLI's events on their way; results, seen: results and starts the runtime has read

Init == sent = 1 /\ stdin = 1 /\ busy = 0 /\ answered = 0 /\ out = <<>> /\ results = 0 /\ seen = 0 /\ done = FALSE

Inject == ~done /\ sent < Max /\ sent' = sent + 1 /\ stdin' = stdin + 1
          /\ UNCHANGED <<busy, answered, out, results, seen, done>>
\* a new answer, or (busy > 0) folded into the running one
Start == stdin > 0 /\ stdin' = stdin - 1 /\ busy' = busy + 1 /\ out' = Append(out, "started")
         /\ UNCHANGED <<sent, answered, results, seen, done>>
Finish == busy > 0 /\ busy' = 0 /\ answered' = answered + busy /\ out' = Append(out, "result")
          /\ UNCHANGED <<sent, stdin, results, seen, done>>
Read == /\ out # <<>> /\ ~done /\ out' = Tail(out)
        /\ IF Head(out) = "started" THEN seen' = seen + 1 /\ UNCHANGED <<results, done>>
           ELSE /\ results' = results + 1 /\ seen' = seen
                /\ done' = IF Fixed THEN seen = sent ELSE results + 1 = sent
        /\ UNCHANGED <<sent, stdin, busy, answered>>

Next == Inject \/ Start \/ Finish \/ Read
Spec == Init /\ [][Next]_vars /\ WF_vars(Start) /\ WF_vars(Finish) /\ WF_vars(Read)

NotEarly == done => answered = sent   \* no message still unanswered when the turn ends
Ends == <>done
====
