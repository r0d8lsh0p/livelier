module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/src', '<rootDir>/../shared'],
  testMatch: ['**/*.test.ts'],
  clearMocks: true,
  // nostr-tools requires @noble and @scure v2, which ship ES modules only.
  // Node 24 can require() them at runtime; Jest cannot, so ts-jest compiles
  // them to CommonJS like our own files.
  transform: {
    '^.+\\.[tj]s$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.jest.json' }],
  },
  transformIgnorePatterns: ['node_modules/(?!(?:nostr-tools|@noble|@scure)/)'],
};
