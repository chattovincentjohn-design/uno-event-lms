// Core data model shared by the Supabase backend and the local demo store.
// Mirrors supabase/schema.sql exactly (snake_case column names).

export type Role = 'instructor' | 'student';
export type EventSource = 'web_serial' | 'simulator';
export type SubmissionStatus = 'submitted' | 'auto_graded' | 'graded' | 'returned';
export type FirmwareId =
  | 'lab1a_serial'
  | 'lab1b_traffic'
  | 'lab2a_edges'
  | 'lab2b_alarm'
  | 'lab3a_analog'
  | 'lab3b_threshold'
  | 'lab4a_sevenseg'
  | 'lab5_capstone';

export interface Profile {
  id: string;
  full_name: string;
  role: Role;
  section: string | null;
  /** Lab group (all labs are group work). Assigned by the instructor. */
  group_id: string | null;
  created_at: string;
  /** Client-only: the account still uses the temporary password the instructor handed out. */
  must_change_password?: boolean;
}

export interface Group {
  id: string;
  name: string;
  section: string | null;
  created_at: string;
}

export interface Module {
  id: string;
  title: string;
  description: string;
  order_index: number;
  topic_tag: string;
}

/** One JSON frame emitted by the Uno (or the simulator) on a single line. */
export interface EventFrame {
  event: string;
  ms: number;
  pin?: number;
  state?: string;
  from?: string;
  value?: number;
  [extra: string]: unknown;
}

export interface ExpectedEventRule {
  event: string;
  minCount?: number;
  pin?: number;
  state?: string;
  description?: string;
}
export interface TransitionRule {
  from: string;
  to: string;
}
export type TimingRule =
  | { kind: 'state_duration'; label: string; state: string; next?: string; minMs: number; maxMs: number }
  | { kind: 'event_period'; label: string; event: string; pin?: number; minMs: number; maxMs: number }
  | {
      kind: 'response';
      label: string;
      trigger: string;
      triggerState?: string;
      triggerPin?: number;
      response: string;
      responseState?: string;
      responsePin?: number;
      minMs?: number;
      maxMs: number;
    };

export interface StaticRules {
  forbidDelay: boolean;
  forbidInfiniteLoop: boolean;
  requireMillis: boolean;
  requireEnumState?: boolean;
  requireAttachInterrupt?: boolean;
  requireSerialJson?: boolean;
  interruptPins?: number[];
  /** distinct pins used as inputs (pinMode INPUT*, analogRead, DHT.read) */
  minInputs?: number;
  /** distinct pins used as outputs (pinMode OUTPUT) */
  minOutputs?: number;
}

export interface ExpectedEvents {
  requiredEvents: ExpectedEventRule[];
  requiredTransitions: TransitionRule[];
  timing: TimingRule[];
  staticRules: StaticRules;
  weights: { static: number; trace: number };
  minDistinctStates?: number;
  debounceMs?: number;
  /** Minimum events / states for open-ended capstone grading */
  minDistinctEvents?: number;
}

export interface Lesson {
  id: string;
  module_id: string;
  title: string;
  kit_project_refs: string[];
  objectives: string[];
  uno_pinout_notes: string;
  concept_notes: string;
  blocking_reference_sketch: string;
  event_driven_sketch: string;
  starter_sketch: string;
  expected_events_json: ExpectedEvents;
  simulator_firmware: FirmwareId;
  solution_visible: boolean;
  order_index: number;
}

export type Severity = 'error' | 'warning' | 'info';
export interface AuditFinding {
  rule: string;
  severity: Severity;
  line: number;
  message: string;
  snippet: string;
}
export interface StaticAudit {
  score: number;
  findings: AuditFinding[];
  isrs: string[];
  volatileVars: string[];
  stats: {
    lines: number;
    delayCalls: number;
    millisCalls: number;
    attachInterrupts: number;
    enumStates: number;
    estimatedGlobalBufferBytes: number;
  };
}

export interface TraceCheck {
  id: string;
  label: string;
  passed: boolean;
  weight: number;
  detail: string;
}
export interface TraceIssue {
  kind:
    | 'SWITCH_BOUNCE'
    | 'LOOP_STARVATION'
    | 'NON_MONOTONIC_MS'
    | 'MALFORMED_FRAME'
    | 'SLOW_RESPONSE'
    | 'TIMING_DRIFT'
    | 'SIM_INPUT_DURING_DELAY'
    | 'SERIAL_LATENCY';
  message: string;
  ms: number;
}
export interface TraceReport {
  score: number;
  checks: TraceCheck[];
  issues: TraceIssue[];
  stats: {
    frames: number;
    durationMs: number;
    distinctEvents: string[];
    distinctStates: string[];
    transitions: string[];
  };
}

export interface Submission {
  id: string;
  lesson_id: string;
  /** member who submitted */
  student_id: string;
  /** group that owns the submission (null only for legacy individual submissions) */
  group_id: string | null;
  sketch_code: string;
  event_trace_json: EventFrame[];
  static_audit_json: StaticAudit;
  trace_report_json: TraceReport;
  validation_score: number;
  instructor_score: number | null;
  instructor_feedback: string | null;
  status: SubmissionStatus;
  submitted_at: string;
  graded_at: string | null;
}

export interface EventLog {
  id: string;
  student_id: string;
  lesson_id: string;
  source: EventSource;
  event_name: string;
  payload_json: EventFrame;
  occurred_at: string;
}

export type NewEventLog = Omit<EventLog, 'id'>;
/** Expected group member from the instructor's class list; linked to an account once the student signs up. */
export interface RosterEntry {
  id: string;
  group_id: string;
  last_name: string;
  given_names: string;
  note: string | null;
  student_id: string | null;
  /** editable; a student who signs up with this email is placed in the group (instructor-only) */
  email: string | null;
  /** order within the group as pasted */
  position: number;
  /** the group representative: the only member who can submit for the group */
  is_representative: boolean;
  created_at: string;
}

/** Optional per-member override of a group submission's grade (instructor only). */
export interface MemberScore {
  submission_id: string;
  student_id: string;
  score: number;
  note: string | null;
  updated_at: string;
}

/** A class activity graded per group (e.g. "Lab 3 output"). */
export interface Activity {
  id: string;
  title: string;
  max_score: number;
  /** Finish-order scoring: each rank after 1st loses this % of max_score… */
  rank_step_pct: number;
  /** …but never drops below this % of max_score. */
  rank_floor_pct: number;
  /** Students can answer this activity's trivia while true. */
  trivia_open: boolean;
  created_at: string;
}

/** Multiple-choice trivia question (instructor view, includes the answer key). */
export interface TriviaQuestion {
  id: string;
  activity_id: string;
  position: number;
  question: string;
  choices: string[];
  correct_index: number;
  points: number;
  created_at: string;
}

/** A group's answer to one trivia question (one try). points = bonus earned (0 if wrong). */
export interface TriviaAnswer {
  question_id: string;
  group_id: string;
  activity_id: string;
  choice: number;
  correct: boolean;
  points: number;
  answered_by: string | null;
  answered_at: string;
}

/** Student view of a question: no answer key until the group has answered. */
export interface MyTriviaQuestion {
  question_id: string;
  position: number;
  question: string;
  choices: string[];
  points: number;
  my_choice: number | null;
  correct: boolean | null;
  correct_index: number | null;
  is_open: boolean;
}

/** One score per group per activity; every member of the group receives it. */
export interface ActivityScore {
  activity_id: string;
  group_id: string;
  score: number;
  remarks: string | null;
  /** When the instructor clicked "Done" for this group (null = not finished yet). */
  finished_at: string | null;
  /** Finish order within the group's section (1 = first). */
  rank: number | null;
  /** true = score typed by hand (kept as is); false = score comes from the rank. */
  manual: boolean;
  updated_at: string;
}

export type NewSubmission = Omit<Submission, 'id' | 'instructor_score' | 'instructor_feedback' | 'graded_at'>;
