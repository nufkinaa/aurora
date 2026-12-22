// React Native's own style processors (cardDecor.ts hands the native card exactly what a
// View would get). They ship without types.
declare module 'react-native/Libraries/StyleSheet/processBoxShadow' {
  export default function processBoxShadow(value: unknown): unknown;
}
declare module 'react-native/Libraries/StyleSheet/processBackgroundImage' {
  export default function processBackgroundImage(value: unknown): unknown;
}
