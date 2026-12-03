import { javascriptExample } from './javascript';
import { jsonExample } from './json';
import { wikipediaExample } from './wikipedia';
import type { Annotations } from '../grammar/annotations';

export interface TestCase {
  name: string;
  input: string;
  expect: 'pass' | 'fail';
  start?: string;
}

export interface Example {
  id: string;
  name: string;
  description: string;
  source: string;
  tests: TestCase[];
  /** Language notes kept beside the grammar (precedence, syntax-tree names). */
  notes?: Annotations;
}

export const EXAMPLES: Example[] = [javascriptExample, jsonExample, wikipediaExample];
