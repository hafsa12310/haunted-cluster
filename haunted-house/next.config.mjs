import { parseEngineUrl } from './lib/engine-url.mjs';

// Loaded by both `next build` and `next start`: an invalid value throws here and nothing is served.
parseEngineUrl(process.env.NEXT_PUBLIC_ENGINE_URL);

/** @type {import('next').NextConfig} */
const nextConfig = {};

export default nextConfig;
