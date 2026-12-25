import crypto from 'node:crypto';

export function requestIdMiddleware(isTest = false) {
  return (req, res, next) => {
    const incoming = req.headers['x-request-id'];
    const reqId =
      typeof incoming === 'string' && incoming.trim().length > 0 && incoming.trim().length <= 128
        ? incoming.trim()
        : crypto.randomUUID();
    req.requestId = reqId;
    res.setHeader('X-Request-Id', reqId);

    const start = Date.now();
    res.on('finish', () => {
      if (!isTest) {
        const ms = Date.now() - start;
        console.log(
          JSON.stringify({
            ts: new Date().toISOString(),
            requestId: reqId,
            method: req.method,
            path: req.originalUrl,
            status: res.statusCode,
            durationMs: ms,
          }),
        );
      }
    });
    next();
  };
}
