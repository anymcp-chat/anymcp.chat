---- MODULE CancelSetup_TTrace_1796930741 ----
EXTENDS Sequences, TLCExt, Toolbox, Naturals, TLC, CancelSetup_TEConstants, CancelSetup

_expression ==
    LET CancelSetup_TEExpression == INSTANCE CancelSetup_TEExpression
    IN CancelSetup_TEExpression!expression
----

_trace ==
    LET CancelSetup_TETrace == INSTANCE CancelSetup_TETrace
    IN CancelSetup_TETrace!trace
----

_inv ==
    ~(
        TLCGet("level") = Len(_TETrace)
        /\
        pc = ((a :> "end" @@ b :> "read"))
        /\
        cancelled = (TRUE)
        /\
        holder = ("none")
        /\
        seen = ((a :> "setup" @@ b :> "none"))
        /\
        flow = ("setup")
    )
----

_init ==
    /\ holder = _TETrace[1].holder
    /\ cancelled = _TETrace[1].cancelled
    /\ seen = _TETrace[1].seen
    /\ flow = _TETrace[1].flow
    /\ pc = _TETrace[1].pc
----

_next ==
    /\ \E i,j \in DOMAIN _TETrace:
        /\ \/ /\ j = i + 1
              /\ i = TLCGet("level")
        /\ holder  = _TETrace[i].holder
        /\ holder' = _TETrace[j].holder
        /\ cancelled  = _TETrace[i].cancelled
        /\ cancelled' = _TETrace[j].cancelled
        /\ seen  = _TETrace[i].seen
        /\ seen' = _TETrace[j].seen
        /\ flow  = _TETrace[i].flow
        /\ flow' = _TETrace[j].flow
        /\ pc  = _TETrace[i].pc
        /\ pc' = _TETrace[j].pc

\* Uncomment the ASSUME below to write the states of the error trace
\* to the given file in Json format. Note that you can pass any tuple
\* to `JsonSerialize`. For example, a sub-sequence of _TETrace.
    \* ASSUME
    \*     LET J == INSTANCE Json
    \*         IN J!JsonSerialize("CancelSetup_TTrace_1796930741.json", _TETrace)

=============================================================================

 Note that you can extract this module `CancelSetup_TEExpression`
  to a dedicated file to reuse `expression` (the module in the 
  dedicated `CancelSetup_TEExpression.tla` file takes precedence 
  over the module `CancelSetup_TEExpression` below).

---- MODULE CancelSetup_TEExpression ----
EXTENDS Sequences, TLCExt, Toolbox, Naturals, TLC, CancelSetup_TEConstants, CancelSetup

expression == 
    [
        \* To hide variables of the `CancelSetup` spec from the error trace,
        \* remove the variables below.  The trace will be written in the order
        \* of the fields of this record.
        holder |-> holder
        ,cancelled |-> cancelled
        ,seen |-> seen
        ,flow |-> flow
        ,pc |-> pc
        
        \* Put additional constant-, state-, and action-level expressions here:
        \* ,_stateNumber |-> _TEPosition
        \* ,_holderUnchanged |-> holder = holder'
        
        \* Format the `holder` variable as Json value.
        \* ,_holderJson |->
        \*     LET J == INSTANCE Json
        \*     IN J!ToJson(holder)
        
        \* Lastly, you may build expressions over arbitrary sets of states by
        \* leveraging the _TETrace operator.  For example, this is how to
        \* count the number of times a spec variable changed up to the current
        \* state in the trace.
        \* ,_holderModCount |->
        \*     LET F[s \in DOMAIN _TETrace] ==
        \*         IF s = 1 THEN 0
        \*         ELSE IF _TETrace[s].holder # _TETrace[s-1].holder
        \*             THEN 1 + F[s-1] ELSE F[s-1]
        \*     IN F[_TEPosition - 1]
    ]

=============================================================================



Parsing and semantic processing can take forever if the trace below is long.
 In this case, it is advised to uncomment the module below to deserialize the
 trace from a generated binary file.

\*
\*---- MODULE CancelSetup_TETrace ----
\*EXTENDS IOUtils, TLC, CancelSetup_TEConstants, CancelSetup
\*
\*trace == IODeserialize("CancelSetup_TTrace_1796930741.bin", TRUE)
\*
\*=============================================================================
\*

---- MODULE CancelSetup_TETrace ----
EXTENDS TLC, CancelSetup_TEConstants, CancelSetup

trace == 
    <<
    ([pc |-> (a :> "read" @@ b :> "read"),cancelled |-> FALSE,holder |-> "none",seen |-> (a :> "none" @@ b :> "none"),flow |-> "setup"]),
    ([pc |-> (a :> "lock" @@ b :> "read"),cancelled |-> FALSE,holder |-> "none",seen |-> (a :> "setup" @@ b :> "none"),flow |-> "setup"]),
    ([pc |-> (a :> "lock" @@ b :> "read"),cancelled |-> TRUE,holder |-> "none",seen |-> (a :> "setup" @@ b :> "none"),flow |-> "none"]),
    ([pc |-> (a :> "write" @@ b :> "read"),cancelled |-> TRUE,holder |-> a,seen |-> (a :> "setup" @@ b :> "none"),flow |-> "none"]),
    ([pc |-> (a :> "end" @@ b :> "read"),cancelled |-> TRUE,holder |-> "none",seen |-> (a :> "setup" @@ b :> "none"),flow |-> "setup"])
    >>
----


=============================================================================

---- MODULE CancelSetup_TEConstants ----
EXTENDS CancelSetup

CONSTANTS a, b

=============================================================================

---- CONFIG CancelSetup_TTrace_1796930741 ----
CONSTANTS
    Polls = { a , b }
    ReRead = FALSE
    b = b
    a = a

INVARIANT
    _inv

CHECK_DEADLOCK
    \* CHECK_DEADLOCK off because of PROPERTY or INVARIANT above.
    FALSE

INIT
    _init

NEXT
    _next

CONSTANT
    _TETrace <- _trace

ALIAS
    _expression
=============================================================================
\* Generated on Thu Dec 10 19:25:41 UTC 2026