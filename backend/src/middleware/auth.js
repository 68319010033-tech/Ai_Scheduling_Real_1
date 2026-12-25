import jwt from 'jsonwebtoken';
import { AppError } from '../lib/errors.js';

export function requireAuth(config) {
  return (req, _res, next) => {
    const cookieToken = req.cookies?.access_token;
    const authHeader = req.headers.authorization;
    let token = cookieToken;
    if (!token && typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
      token = authHeader.slice(7).trim();
    }
    if (!token) {
      return next(new AppError(401, 'UNAUTHORIZED', 'Authentication required'));
    }
    try {
      const payload = jwt.verify(token, config.jwtAccessSecret);
      req.user = {
        id: String(payload.sub),
        email: payload.email,
        name: payload.name,
      };
      return next();
    } catch {
      return next(new AppError(401, 'INVALID_TOKEN', 'Access token is invalid or expired'));
    }
  };
}
