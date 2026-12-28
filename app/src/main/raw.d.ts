/** vite 的 ?raw：构建时把文件内容打进产物 */
declare module '*.md?raw' {
  const text: string;
  export default text;
}
