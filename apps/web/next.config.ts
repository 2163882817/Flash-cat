import type { NextConfig } from 'next';

const config: NextConfig = {
  poweredByHeader: false,
  // Public media must re-check current DB visibility on every request.
  images: { unoptimized: true },
  // Keep metadata in the initial HTML for the no-JavaScript experiment.
  htmlLimitedBots: /.*/,
};
export default config;
