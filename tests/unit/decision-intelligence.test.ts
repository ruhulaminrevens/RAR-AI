import { describe, expect, it } from 'vitest';
import fixtures from '../fixtures/decision-v1.json';
import { evaluateDecision } from '../../shared/decision/intelligence';

describe('central decision contract v1', () => {
  for (const row of fixtures) {
    it(row.name, () => expect(evaluateDecision(row.input)).toEqual(row.expected));
  }
});
