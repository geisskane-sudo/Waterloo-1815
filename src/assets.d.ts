// Images bundled into the script as data URIs (esbuild `dataurl` loader), so they also work in the
// single-file offline build.
declare module '*.webp' { const url: string; export default url; }
