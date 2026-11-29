/** Stylesheets imported as text in tests: `import css from './x.css' with { loader: 'text' }`. */
declare module '*.css' {
  const text: string;
  export default text;
}
