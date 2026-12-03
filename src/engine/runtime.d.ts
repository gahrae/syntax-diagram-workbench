import type { Grammar } from '../grammar/model';

export interface TreeNode {
  rule?: string;
  token?: string;
  start: number;
  end: number;
  lexical?: boolean;
  children?: TreeNode[];
  /** With { trace: true }: diagram paths ("0.2") of the parts of the rule this match used. */
  used?: string[];
  /** With { trace: true }: the text spans [start, end) each used path matched, in order. */
  spans?: Record<string, [number, number][]>;
  /** With { trace: true }: where in the parent rule's diagram this node matched (the path of the reference or terminal). */
  at?: string;
}

export interface FailureSite {
  /** Rule the failed part belongs to. */
  rule: string;
  /** Diagram path of the part that was expected. */
  path: string;
}

export interface ValidationError {
  pos: number;
  line: number;
  column: number;
  expected: string[];
  /** Where in the diagrams the expected parts are. */
  sites?: FailureSite[];
  found: string;
  message: string;
}

export interface Ambiguity {
  rule: string;
  start: number;
  end: number;
  text: string;
}

export interface ValidationResult {
  ok: boolean;
  steps: number;
  tree?: TreeNode | null;
  error?: ValidationError;
  /** With { ambiguity: true }: the smallest part matched in more than one way, null if none, undefined if too costly to tell. */
  ambiguity?: Ambiguity | null;
}

export interface ValidateOptions {
  trace?: boolean;
  ambiguity?: boolean;
  ambiguitySteps?: number;
}

export interface Validator {
  validate(text: string, start?: string, opts?: ValidateOptions): ValidationResult;
  ruleNames: string[];
}

export function createValidator(grammar: Grammar, options?: { maxSteps?: number; tree?: boolean }): Validator;
