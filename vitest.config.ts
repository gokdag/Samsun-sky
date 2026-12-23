import { defineConfig } from 'vitest/config';

// Unit tests of the flight model and maths, and checks of the shipped world data. Browser tests: playwright.config.ts
export default defineConfig({ test: { include: ['tests/{unit,geo}/**/*.test.ts'] } });
