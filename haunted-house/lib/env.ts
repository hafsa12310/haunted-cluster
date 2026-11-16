import { parseEngineUrl } from './engine-url.mjs';

// The only reader of NEXT_PUBLIC_ENGINE_URL. The literal property access lets Next inline it into the browser bundle.
export const ENGINE_URL: string = parseEngineUrl(process.env.NEXT_PUBLIC_ENGINE_URL);
