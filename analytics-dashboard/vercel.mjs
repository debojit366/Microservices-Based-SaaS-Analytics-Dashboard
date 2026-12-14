const backend = process.env.BACKEND_ORIGIN || 'https://saas-analytics-backend-xvzk.onrender.com';
const origin = new URL(backend).origin;

export const config = {
  rewrites: [
    { source: '/api/auth/:path*', destination: `${origin}/api/auth/:path*` },
    { source: '/api/v1/reports', destination: `${origin}/api/v1/reports` },
    { source: '/dashboard', destination: '/index.html' },
    { source: '/auth', destination: '/index.html' },
  ],
};
