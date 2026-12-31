// Exact, inert public directory document. No other route may use this policy.
export const BUILDHOP_PATH = "/launch/buildhop";
export const BUILDHOP_CSP = [
  "default-src 'none'",
  "script-src 'none'",
  "style-src 'unsafe-inline'",
  "img-src 'self'",
  "connect-src 'none'",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors https://buildhop.io",
].join("; ");
