import nextJest from 'next/jest.js';

// next/jest loads next.config.mjs, which validates the Engine URL; tests need a value (test-only, not a runtime fallback).
process.env.NEXT_PUBLIC_ENGINE_URL ??= 'http://localhost:4000';
const createJestConfig = nextJest({ dir: './' });

/** @type {import('jest').Config} */
const config = {
  testEnvironment: 'jest-environment-jsdom',
  moduleNameMapper: {
    '^@haunted-cluster/shared$': '<rootDir>/../shared/dist/index',
  },
  testPathIgnorePatterns: ['<rootDir>/node_modules/', '<rootDir>/.next/'],
};

export default createJestConfig(config);
