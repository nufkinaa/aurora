// Logic tests that need no React Native runtime: `react-native` is a small
// stub (__tests__/logic/rn-stub.js), so they run on plain node.
//   npx jest -c jest.logic.config.js
module.exports = {
  testEnvironment: 'node',
  // Some app modules keep a timer running (polling, retries); without this a
  // finished run could stay alive forever (hung runs were found 2026-10-18).
  forceExit: true,
  setupFiles: ['<rootDir>/__tests__/logic/setup.js'],
  testMatch: ['<rootDir>/__tests__/logic/**/*.test.(ts|tsx)'],
  transform: {'^.+\.(js|jsx|ts|tsx)$': 'babel-jest'},
  // (the real router is asked in root-nav.test.ts)
  transformIgnorePatterns: ['/node_modules/(?!(@react-navigation/routers|nanoid)/)'],
  moduleNameMapper: {
    '^react-native$': '<rootDir>/__tests__/logic/rn-stub.js',
    '^@react-navigation/native$': '<rootDir>/__tests__/logic/nav-stub.js',
    '^@react-native-async-storage/async-storage$': '<rootDir>/__tests__/logic/async-storage-stub.js',
    '\.(png|webp)$': '<rootDir>/__tests__/logic/asset-stub.js',
    // the native components' codegen specs (render.ts switches them; off in these tests)
    '/specs/Aurora[A-Za-z]+NativeComponent$':'<rootDir>/__tests__/logic/spec-stub.js',
  },
};
