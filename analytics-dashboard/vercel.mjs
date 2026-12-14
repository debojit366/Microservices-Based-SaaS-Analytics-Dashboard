const backend = process.env.BACKEND_ORIGIN;
const origin = backend ? new URL(backend).origin : null;

export const config = {
  rewrites: [
    ...(origin ? [
      { source: '/api/auth/:path*', destination: `${origin}/api/auth/:path*` },
      { source: '/api/v1/reports', destination: `${origin}/api/v1/reports` },
    ] : []),
    { source: '/dashboard', destination: '/index.html' },
    { source: '/auth', destination: '/index.html' },
  ],
};
