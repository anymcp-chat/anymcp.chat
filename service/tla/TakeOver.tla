---- MODULE TakeOver ----
\* The user drives the Browser's page (public/runtime/server.mjs openView / endView / userTurn, and browser.mjs's check of BR/held).
\* One page; the agent's calls come only during a turn. A user's own message ends the view before its turn starts; a scheduled run
\* may start meanwhile, and its calls are refused. Two devices may both open the view: the last one has it.
\* Mode "held" (shipped): held is checked by every agent call, and the view opens only between turns.
\* Mode "nolock": calls don't check it. Fails: a scheduled run acts on the page under the user.
\* Mode "anytime": the view opens during a turn too. Fails: a call already under way acts under the user.
EXTENDS Naturals
CONSTANTS Mode, Devices
VARIABLES turn, call, view, held, clash
vars == <<turn, call, view, held, clash>>
\* turn: none | user | sched.  call: an agent's call is acting on the page.  view: the device that has it (0: nobody).
Init == turn = "none" /\ call = FALSE /\ view = 0 /\ held = FALSE /\ clash = FALSE
Open(d) == /\ turn = "none" \/ Mode = "anytime"
           /\ view' = d /\ held' = TRUE /\ UNCHANGED <<turn, call, clash>>
\* Close, Done, a dropped connection, the idle limit: only the view that has the page may drop held (endView's v === view).
Close(d) == view = d /\ view' = 0 /\ held' = FALSE /\ UNCHANGED <<turn, call, clash>>
UserTurn == turn = "none" /\ turn' = "user" /\ view' = 0 /\ held' = FALSE /\ UNCHANGED <<call, clash>>
SchedTurn == turn = "none" /\ turn' = "sched" /\ UNCHANGED <<call, view, held, clash>>
Call == turn # "none" /\ ~call /\ (~held \/ Mode = "nolock") /\ call' = TRUE /\ UNCHANGED <<turn, view, held, clash>>
CallEnds == call /\ call' = FALSE /\ UNCHANGED <<turn, view, held, clash>>
TurnEnds == turn # "none" /\ ~call /\ turn' = "none" /\ UNCHANGED <<call, view, held, clash>>
Tap(d) == view = d /\ clash' = (clash \/ call) /\ UNCHANGED <<turn, call, view, held>>
\* The runtime restarts: its view, turn and claude die with it, and it clears a leftover held.
Restart == turn' = "none" /\ call' = FALSE /\ view' = 0 /\ held' = FALSE /\ UNCHANGED clash
Next == UserTurn \/ SchedTurn \/ Call \/ CallEnds \/ TurnEnds \/ Restart \/ \E d \in Devices : Open(d) \/ Close(d) \/ Tap(d)
Spec == Init /\ [][Next]_vars
NeverBoth == ~clash /\ ~(call /\ view # 0)
HeldIsView == held <=> view # 0
====
