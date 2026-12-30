import {defineConfig} from 'vitest/config'
export default defineConfig({test:{include:['cloud/*.test.ts'],environment:'node',testTimeout:20000}})
