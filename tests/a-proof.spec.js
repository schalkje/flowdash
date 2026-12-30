import { test, expect } from '@playwright/test';

test('temporary proof: this test fails on purpose', () => {
  expect(1).toBe(2);
});
