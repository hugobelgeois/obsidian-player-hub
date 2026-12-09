/** Text files bundled as strings (the phone part starters). */
declare module "*?raw" {
  const text: string;
  export default text;
}

/** A kit script (src/kit), bundled as the editable JavaScript the plugin ships (kit-transpile.mjs). */
declare module "*?script" {
  const code: string;
  export default code;
}
