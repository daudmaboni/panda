/// <reference types="vite/client" />
interface ImportMetaEnv { readonly VITE_DEMO?: string; readonly VITE_PILOT?: string }
/** Filled in at build time from config/brand.json and BRAND_NAME. */
declare const __BRAND__: { name: string; shortName: string; tagline: string; regionLabel: string };
